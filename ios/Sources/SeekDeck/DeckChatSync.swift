import Foundation
import CryptoKit
import CommonCrypto
import Security

// Only the app's own sync directory and opaque object names are accepted.
private final class DavSessionDelegate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor enum DeckChatSync {
    private struct Endpoint {
        let root: URL
        let user: String
        var journal: Bool {root.lastPathComponent==DeckWebDAVPath.journalStore}
        var scope: String {
            "chat-dav|" + SHA256.hash(data: Data((root.absoluteString + "|" + user).utf8)).map { String(format:"%02x",$0) }.joined()
        }
    }
    private struct Failure: LocalizedError {
        let code: String
        init(_ code: String) { self.code = code }
        var errorDescription: String? { code }
    }
    private static let prefs = "chat-dav-endpoint-v1"
    private static let limit = 8 * 1024 * 1024
    private static let client: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 16
        config.timeoutIntervalForResource = 55
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        return URLSession(configuration: config, delegate: DavSessionDelegate(), delegateQueue: nil)
    }()
    private static func endpoint(_ raw: String, _ user: String, _ directory: String, journal:Bool=false) throws -> Endpoint {
        guard user.utf8.count <= 256,!user.contains(":"),
              !user.unicodeScalars.contains(where:CharacterSet.controlCharacters.contains) else {throw Failure("dav-invalid-address")}
        do {
            return Endpoint(root:try DeckWebDAVPath.root(base:raw,directory:directory,journal:journal),user:user)
        } catch DeckWebDAVPath.Invalid.directory {
            throw Failure("dav-invalid-directory")
        } catch {
            throw Failure("dav-invalid-address")
        }
    }
    private static func validName(_ name: String) -> Bool {
        name == "state.json" || name.range(of: #"^(obj|probe|evt|lib)-[a-f0-9]{32,64}$"#, options:.regularExpression) != nil
    }
    private static func strongTag(_ raw: String?) -> String? {
        guard let raw, (2...250).contains(raw.utf8.count), raw.first == "\"", raw.last == "\"",
              !raw.dropFirst().dropLast().contains("\""), !raw.contains(","),
              !raw.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        return raw
    }
    private static func request(_ e: Endpoint, _ password: String, _ method: String, _ name: String? = nil,
                                body: Data? = nil, header: String? = nil, tag: String? = nil) async throws -> (HTTPURLResponse,Data) {
        guard name == nil || validName(name!) else { throw Failure("dav-invalid-name") }
        let start = name.map { e.root.appendingPathComponent($0) } ?? e.root
        var target = start
        var visited: Set<URL> = [start]
        var anonymous = false
        var probeETag: String?
        let operation: DeckDiagnostics.Operation =
            name == "state.json" ? .chatSyncState :
            (name == nil || name?.hasPrefix("probe-") == true ? .chatSyncProbe :
             (method == "GET" ? .chatSyncRead : .chatSyncWrite))
        let trace = DeckDiagnostics.shared.begin(.api,operation,method:DeckDiagnostics.Method(rawValue:method))
        for hop in 0...4 {
            var req = URLRequest(url:target)
            req.httpMethod = method
            req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
            if !anonymous {
                if !e.user.isEmpty || !password.isEmpty {
                    req.setValue("Basic " + Data((e.user + ":" + password).utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
                }
                if let header, let tag { req.setValue(tag, forHTTPHeaderField: header) }
                if let body {
                    req.httpBody = body
                    req.setValue(method=="PROPFIND" ? "application/xml; charset=utf-8" : "application/octet-stream",forHTTPHeaderField:"Content-Type")
                }
            } else {
                // Suppress cookie/credential handling and reconstruct the request;
                // never copy Authorization or conditional headers to the CDN.
                req.httpShouldHandleCookies = false
            }
            let (stream, response): (URLSession.AsyncBytes, URLResponse)
            do { (stream,response) = try await client.bytes(for:req) }
            catch { trace?.note(.transportFailure,code:(error as NSError).code);throw error }
            guard let http = response as? HTTPURLResponse else { throw Failure("dav-unavailable") }
            let status=http.statusCode
            trace?.note(.response,status:status)
            if [301,302,303,307,308].contains(status) {
                guard hop<4,let location=http.value(forHTTPHeaderField:"Location"),
                      let (next,mode)=DeckWebDAVPath.redirect(from:target,location:location,status:status,
                          method:method,name:name,anonymous:anonymous),visited.insert(next).inserted
                else {trace?.note(.redirectBlocked,status:status);throw Failure("dav-redirect")}
                if !anonymous && mode == .anonymousDownload && name?.hasPrefix("probe-")==true {
                    // Used only to verify If-Match on the disposable probe;
                    // never accepts CDN tags as revision tags for state.json.
                    probeETag=strongTag(http.value(forHTTPHeaderField:"ETag"))
                }
                anonymous = anonymous || mode == .anonymousDownload
                trace?.note(.redirectAllowed,status:status)
                target=next
                continue
            }
            // A dangling signed download is not a missing DAV object.
            if anonymous && status != 200 {throw Failure("dav-redirect")}
            if status == 401 { throw Failure("dav-auth") }
            if status == 403 { throw Failure("dav-permission") }
            if status == 507 { throw Failure("dav-quota") }
            if !((method=="GET" && status==200) || (method=="PROPFIND" && status==207)) { return (http,Data()) }
            guard http.expectedContentLength <= limit else { throw Failure("dav-size") }
            var data = Data()
            for try await byte in stream {
                guard data.count < limit else { throw Failure("dav-size") }
                data.append(byte)
            }
            if !e.journal && anonymous && name?.hasPrefix("probe-")==true {
                guard let probeETag,let probe=HTTPURLResponse(url:start,statusCode:200,httpVersion:nil,headerFields:["ETag":probeETag])
                else {throw Failure("dav-conditional")}
                return (probe,data)
            }
            return (http,data)
        }
        throw Failure("dav-redirect")
    }
    // Only the isolated journal namespace is eligible for discovery. The
    // bridge does not expose this path until v2 enrollment and writes exist.
    private static func journalInspection(_ e:Endpoint,_ password:String) async throws -> (names:[String], nonEmpty:Bool)? {
        guard e.journal else {throw Failure("dav-format")}
        let xml=Data(#"<propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>"#.utf8)
        let (result,body)=try await request(e,password,"PROPFIND",body:xml,header:"Depth",tag:"1")
        if result.statusCode==404 {return nil}
        guard result.statusCode==207, let finalURL=result.url else {throw Failure("dav-not-webdav")}
        do {return try DeckWebDAVListing.inspect(body,at:finalURL)}
        catch {throw Failure("dav-format")}
    }
    private static func journalListing(_ e:Endpoint,_ password:String) async throws -> [String] {
        guard let listing=try await journalInspection(e,password) else {throw Failure("dav-journal-no-library")}
        return listing.names
    }
    private static func check(_ e: Endpoint, _ password:String) async throws {
        let (folder,_) = try await request(e,password,"MKCOL")
        if [404,409].contains(folder.statusCode) {throw Failure("dav-directory-not-found")}
        guard [200,201,204,405].contains(folder.statusCode) else { throw Failure("dav-folder") }
        let name = "probe-" + UUID().uuidString.replacingOccurrences(of:"-",with:"").lowercased()
        let sample = Data(UUID().uuidString.utf8)
        let rejectedPayload = Data(UUID().uuidString.utf8)
        var created = false
        do {
            let (write,_) = try await request(e,password,"PUT",name,body:sample,header:"If-None-Match",tag:"*")
            if write.statusCode == 405 || write.statusCode == 501 {throw Failure("dav-not-webdav")}
            if [404,409].contains(write.statusCode) {throw Failure("dav-directory-not-found")}
            guard [200,201,204].contains(write.statusCode) else { throw Failure("dav-write") }
            created = true
            let (read,bytes) = try await request(e,password,"GET",name)
            guard read.statusCode == 200, bytes == sample, let tag = strongTag(read.value(forHTTPHeaderField:"ETag"))
            else { throw Failure("dav-conditional") }
            let (existing,_) = try await request(e,password,"PUT",name,body:rejectedPayload,header:"If-None-Match",tag:"*")
            guard existing.statusCode==412 else {throw Failure("dav-conditional")}
            let (stale,_) = try await request(e,password,"PUT",name,body:rejectedPayload,header:"If-Match",tag:"\"stale-" + UUID().uuidString + "\"")
            guard stale.statusCode==412 else {throw Failure("dav-conditional")}
            let (untouched,untouchedBytes)=try await request(e,password,"GET",name)
            guard untouched.statusCode==200,untouchedBytes==sample else {throw Failure("dav-conditional")}
            let (good,_) = try await request(e,password,"PUT",name,body:rejectedPayload,header:"If-Match",tag:tag)
            guard [200,201,204].contains(good.statusCode) else {throw Failure("dav-conditional")}
            let (committed,committedBytes)=try await request(e,password,"GET",name)
            guard committed.statusCode==200,committedBytes==rejectedPayload else {throw Failure("dav-conditional")}
        } catch {
            if created { _ = try? await request(e,password,"DELETE",name) }
            throw error
        }
        _ = try? await request(e,password,"DELETE",name)
    }
    // Versioned header + 16-byte public salt on state.json only. Authenticated
    // as associated data, so a changed header cannot decrypt as another library.
    nonisolated private static let magic = Data("SHC-PWD1".utf8)
    private static let saltSize = 16
    private struct Material {
        let bytes: Data
        let salt: Data
        var key: SymmetricKey { SymmetricKey(data:bytes) }
        var header: Data { salt.isEmpty ? Data() : DeckChatSync.magic + salt }
    }
    private static func savedMaterial(_ e: Endpoint) -> Material? {
        if let value = Credentials.read(e.scope+"|password-material"),
           let bytes = Data(base64Encoded:value), bytes.count == saltSize+32 {
            return Material(bytes:Data(bytes.dropFirst(saltSize)),salt:Data(bytes.prefix(saltSize)))
        }
        // A development-format raw key remains readable, never used for a new library.
        if let value = Credentials.read(e.scope+"|key"), let bytes = Data(base64Encoded:value), bytes.count == 32 {
            return Material(bytes:bytes,salt:Data())
        }
        return nil
    }
    private static func current() throws -> (Endpoint,String,Material) {
        guard let saved = UserDefaults.standard.dictionary(forKey:prefs),
              let base = saved["base"] as? String, let user = saved["user"] as? String else { throw Failure("dav-not-configured") }
        let e = try endpoint(base,user,saved["directory"] as? String ?? "",journal:saved["journal"] as? Bool == true)
        guard let material = savedMaterial(e) else { throw Failure("dav-recovery-key") }
        return (e,Credentials.read(e.scope+"|pass") ?? "",material)
    }
    private static func randomSalt() throws -> Data {
        var salt=Data(count:saltSize)
        let result=salt.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault,saltSize,$0.baseAddress!) }
        guard result==errSecSuccess else {throw Failure("dav-transport")}
        return salt
    }
    nonisolated private static func derive(_ password: String, _ salt: Data) throws -> Material {
        let input = Array(password.utf8)
        var bytes = Data(count:32)
        let result = input.withUnsafeBytes { pass in
            salt.withUnsafeBytes { nonce in
                bytes.withUnsafeMutableBytes { derived in
                    CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2),pass.baseAddress?.assumingMemoryBound(to:CChar.self),input.count,
                        nonce.bindMemory(to:UInt8.self).baseAddress,salt.count,CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),600_000,
                        derived.bindMemory(to:UInt8.self).baseAddress,32)
                }
            }
        }
        guard result == kCCSuccess else {throw Failure("dav-transport")}
        return Material(bytes:bytes,salt:salt)
    }
    private static func saltInState(_ data: Data) throws -> Data {
        guard data.starts(with:magic) else {return Data()}
        guard data.count >= magic.count+saltSize+28 else {throw Failure("dav-format")}
        return Data(data[magic.count ..< magic.count+saltSize])
    }
    private static func aad(_ name:String,_ header:Data,journal:Bool=false) -> Data {
        Data(((journal ? DeckWebDAVPath.journalStore : DeckWebDAVPath.store)+":"+name).utf8)+header
    }
    private static func unpack(_ bytes: Data, _ material: Material, _ name: String, journal:Bool=false) throws -> Data {
        let envelope = name == "state.json" || name.hasPrefix("lib-")
        let header = envelope ? material.header : Data()
        if envelope {
            guard try saltInState(bytes) == material.salt else {throw Failure("dav-recovery-key")}
        }
        do {
            let box=try AES.GCM.SealedBox(combined:Data(bytes.dropFirst(header.count)))
            return try AES.GCM.open(box,using:material.key,authenticating:aad(name,header,journal:journal))
        } catch { throw Failure("dav-recovery-key") }
    }

    private static func checkJournalWrite(_ e:Endpoint,_ pass:String) async throws {
        let name="probe-"+UUID().uuidString.replacingOccurrences(of:"-",with:"").lowercased()
        let sample=try randomSalt()
        do {
            let (put,_)=try await request(e,pass,"PUT",name,body:sample,header:"If-None-Match",tag:"*")
            guard [200,201,204].contains(put.statusCode) else {throw Failure("dav-write")}
            let (get,bytes)=try await request(e,pass,"GET",name)
            guard get.statusCode==200,bytes==sample else {throw Failure("dav-read")}
        } catch {
            // Random test names are confined to this versioned library.
            _ = try? await request(e,pass,"DELETE",name)
            throw error
        }
        let (removed,_)=try await request(e,pass,"DELETE",name)
        guard [200,204,404].contains(removed.statusCode) else {throw Failure("dav-write")}
    }

    private static func bindJournal(_ e:Endpoint,_ pass:String,_ recovery:String,fallback:Material?=nil) async throws -> (String,Material,Bool) {
        let prior=UserDefaults.standard.string(forKey:e.scope+"|journal-library")
        var inspection=try await journalInspection(e,pass)
        if inspection==nil {
            guard prior==nil else {throw Failure("dav-journal-no-library")}
            try validateRecovery(recovery)
            let (folder,_)=try await request(e,pass,"MKCOL")
            guard [200,201,204,405].contains(folder.statusCode) else {
                if [404,409].contains(folder.statusCode){throw Failure("dav-directory-not-found")}
                throw Failure("dav-folder")
            }
            inspection=try await journalInspection(e,pass)
        }
        guard let inspection else {throw Failure("dav-journal-no-library")}
        let listed=inspection.names
        let libraries=listed.filter{$0.hasPrefix("lib-")}
        guard libraries.count<=1 else {throw Failure("dav-journal-multiple")}
        if let name=libraries.first {
            let (r,bytes)=try await request(e,pass,"GET",name)
            guard r.statusCode==200 else {throw Failure("dav-read")}
            let salt=try saltInState(bytes)
            guard salt.count==saltSize else {throw Failure("dav-format")}
            let material:Material
            if recovery.isEmpty {
                guard let stored=[savedMaterial(e),fallback].compactMap({$0}).first(where:{$0.salt==salt}) else {throw Failure("dav-recovery-key")}
                material=stored
            }else {
                material=try await Task.detached(priority:.userInitiated){try derive(recovery,salt)}.value
            }
            guard try unpack(bytes,material,name,journal:true)==Data(name.utf8) else {throw Failure("dav-format")}
            try await checkJournalWrite(e,pass)
            return (name,material,true)
        }
        guard prior==nil else {throw Failure("dav-journal-no-library")}
        guard !inspection.nonEmpty else {throw Failure("dav-journal-nonempty")}
        try validateRecovery(recovery)
        try await checkJournalWrite(e,pass)
        let salt=try randomSalt()
        let material=try await Task.detached(priority:.userInitiated){try derive(recovery,salt)}.value
        guard let final=try await journalInspection(e,pass),!final.nonEmpty else {
            throw Failure("dav-publish-unconfirmed")
        }
        let name="lib-"+UUID().uuidString.replacingOccurrences(of:"-",with:"").lowercased()
        let header=material.header
        let box=try AES.GCM.seal(Data(name.utf8),using:material.key,authenticating:aad(name,header,journal:true))
        guard let combined=box.combined else {throw Failure("dav-write")}
        let (put,_)=try await request(e,pass,"PUT",name,body:header+combined,header:"If-None-Match",tag:"*")
        guard [200,201,204,412].contains(put.statusCode) else {throw Failure("dav-write")}
        let (get,received)=try await request(e,pass,"GET",name)
        guard get.statusCode==200,received==header+combined else {throw Failure("dav-write")}
        let confirmed=try await journalListing(e,pass).filter{$0.hasPrefix("lib-")}
        guard confirmed==[name] else {
            if confirmed.count>1 {throw Failure("dav-journal-multiple")}
            throw Failure("dav-publish-unconfirmed")
        }
        return (name,material,false)
    }

    private static func validateRecovery(_ recovery:String) throws {
        guard recovery.count>=12,!recovery.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
              !recovery.unicodeScalars.contains(where:CharacterSet.controlCharacters.contains)
        else {throw Failure("dav-recovery-length")}
    }

    static func handle(_ op: String, _ obj: [String:Any]) async -> (Any?,String?) {
        do { return (try await perform(op,obj),nil) }
        catch let failure as Failure { return (nil,failure.code) }
        catch let error as URLError {
            if [.secureConnectionFailed,.serverCertificateHasBadDate,.serverCertificateUntrusted,.serverCertificateHasUnknownRoot,
                .serverCertificateNotYetValid,.clientCertificateRejected,.clientCertificateRequired].contains(error.code) {
                return (nil,"dav-tls")
            }
            return (nil,[.notConnectedToInternet,.networkConnectionLost,.timedOut,.cannotConnectToHost,.cannotFindHost].contains(error.code)
                    ? "dav-offline" : "dav-transport")
        }
        catch { return (nil,"dav-transport") }
    }

    private static func digest(_ plain:Data,_ material:Material,tag:Bool) -> String {
        let mac=HMAC<SHA256>.authenticationCode(for:Data((tag ? "journal-event:" : "object-id:").utf8)+plain,using:material.key)
        return (tag ? "" : "obj-")+mac.map{String(format:"%02x",$0)}.joined()
    }

    private static func perform(_ op: String, _ obj: [String:Any]) async throws -> Any {
        if op=="chatSyncConfig" || op=="chatSyncReveal" {
            var config=UserDefaults.standard.dictionary(forKey:prefs) ?? [:]
            let id=config["scope"] as? String
            let journal=config["journal"] as? Bool == true
            if op=="chatSyncReveal" {
                guard let id, journal, obj["scope"] as? String==id else {throw Failure("dav-not-configured")}
                switch obj["field"] as? String {
                case "password":return Credentials.read(id+"|pass") ?? ""
                case "recovery":return Credentials.read(id+"|recovery") ?? ""
                default:throw Failure("dav-format")
                }
            }
            if let id,journal {
                config["hasPassword"] = !(Credentials.read(id+"|pass") ?? "").isEmpty
                config["hasRecovery"] = !(Credentials.read(id+"|recovery") ?? "").isEmpty
            }
            return config
        }
        if op == "chatSyncConnect" {
            guard let base = obj["base"] as? String, let user = obj["user"] as? String,
                  let rawPass = obj["password"] as? String, rawPass.utf8.count <= 4096,
                  !rawPass.unicodeScalars.contains(where:CharacterSet.controlCharacters.contains),
                  let rawRecovery = obj["recovery"] as? String, rawRecovery.utf8.count <= 1024,
                  !rawRecovery.unicodeScalars.contains(where:CharacterSet.controlCharacters.contains)
            else { throw Failure("dav-invalid-address") }

            let directory=obj["directory"] as? String ?? ""
            let e = try endpoint(base,user,directory,journal:true)
            var source:Endpoint?
            if let priorScope=obj["replacingScope"] as? String {
                let (prior,_,_)=try current()
                guard prior.journal, prior.scope==priorScope, prior.user==e.user else {throw Failure("dav-not-configured")}
                let sameOrigin=prior.root.scheme==e.root.scheme && prior.root.host?.lowercased()==e.root.host?.lowercased() &&
                  (prior.root.port ?? 443)==(e.root.port ?? 443)
                if !sameOrigin, rawPass.isEmpty, (Credentials.read(prior.scope+"|pass") ?? "").isEmpty == false,
                   obj["reuseOnNewOrigin"] as? Bool != true {throw Failure("dav-confirm-new-host")}
                source=prior
            }
            let existingPass = Credentials.read(e.scope+"|pass")
            let reusedPass = source.flatMap{Credentials.read($0.scope+"|pass")}
            let pass = rawPass.isEmpty ? existingPass ?? reusedPass ?? "" : rawPass
            let preservedRecovery = source.flatMap{Credentials.read($0.scope+"|recovery")}
            let localRecovery = Credentials.read(e.scope+"|recovery")
            let presented = rawRecovery.isEmpty ? localRecovery ?? preservedRecovery ?? "" : rawRecovery
            let recovery = presented.precomposedStringWithCanonicalMapping
            let (name,material,remote)=try await bindJournal(e,pass,recovery,fallback:source.flatMap(savedMaterial))
            if let prior=UserDefaults.standard.string(forKey:e.scope+"|journal-library"),prior != name {
                throw Failure("dav-state-missing")
            }
            guard Credentials.save((material.salt+material.bytes).base64EncodedString(),id:e.scope+"|password-material"),
                  pass.isEmpty || Credentials.save(pass,id:e.scope+"|pass"),
                  presented.isEmpty || Credentials.save(presented,id:e.scope+"|recovery") else {throw Failure("dav-keychain")}
            UserDefaults.standard.set(name,forKey:e.scope+"|journal-library")
            let config:[String:Any]=["base":base,"directory":directory,"user":user,"scope":e.scope,"journal":true]
            UserDefaults.standard.set(config,forKey:prefs)
            return ["scope":e.scope,"remote":remote,"journal":true]
        }
        guard let scope = obj["scope"] as? String else { throw Failure("dav-not-configured") }
        let (e,password,material) = try current()
        guard scope == e.scope, e.journal else { throw Failure("dav-not-configured") }
        if op == "chatSyncJournalList" {
            guard e.journal,let library=UserDefaults.standard.string(forKey:e.scope+"|journal-library") else {throw Failure("dav-not-configured")}
            let list=try await journalListing(e,password)
            let libraries=list.filter{$0.hasPrefix("lib-")}
            guard libraries==[library] else {
                if libraries.count>1 {throw Failure("dav-journal-multiple")}
                throw Failure("dav-journal-no-library")
            }
            let (marker,bytes)=try await request(e,password,"GET",library)
            guard marker.statusCode==200 else {throw Failure("dav-read")}
            guard try unpack(bytes,material,library,journal:true)==Data(library.utf8) else {throw Failure("dav-format")}
            return list.filter{$0.hasPrefix("evt-")}
        }
        if op == "chatSyncObjectName" || op == "chatSyncJournalTag" {
            guard op != "chatSyncJournalTag" || e.journal else {throw Failure("dav-not-configured")}
            guard let raw = obj["body"] as? String, raw.utf8.count < limit * 4 / 3,
                  let plain = Data(base64Encoded:raw) else { throw Failure("dav-size") }
            // Keyed content addressing keeps document fingerprints private.
            return digest(plain,material,tag:op=="chatSyncJournalTag")
        }
        guard let name = obj["name"] as? String, validName(name), !name.hasPrefix("probe-") else { throw Failure("dav-invalid-name") }
        let expected = strongTag(obj["etag"] as? String)
        guard e.journal ? (name.hasPrefix("evt-") || name.hasPrefix("obj-")) :
            (name=="state.json" || name.hasPrefix("obj-")) else {throw Failure("dav-invalid-name")}
        guard op == "chatSyncGet" || op == "chatSyncPut" else {throw Failure("dav-format")}
        if e.journal,obj["etag"] != nil {throw Failure("dav-format")}
        if op == "chatSyncGet" {
            let (read,bytes) = try await request(e,password,"GET",name,header:expected == nil ? nil : "If-None-Match",tag:expected)
            let code = read.statusCode
            if code == 404 && name == "state.json" && UserDefaults.standard.string(forKey:e.scope+"|initialized")=="yes" {
                throw Failure("dav-state-missing")
            }
            if code == 404 || code == 304 { return ["code":code] }
            guard code == 200 else { throw Failure("dav-read") }
            let etag = strongTag(read.value(forHTTPHeaderField:"ETag"))
            if name == "state.json", etag == nil { throw Failure("dav-conditional") }
            let plain:Data
            do {plain=try unpack(bytes,material,name,journal:e.journal)}
            catch let failure as Failure where e.journal && name.hasPrefix("evt-") && failure.code=="dav-recovery-key" {
                return ["code":code,"eventCorrupt":true]
            }
            return ["code":code,"etag":etag ?? "","body":plain.base64EncodedString()]
        }
        let header = name == "state.json" ? material.header : Data()
        guard let raw = obj["body"] as? String, raw.utf8.count < limit * 4 / 3,
              let plain = Data(base64Encoded:raw) else { throw Failure("dav-size") }
        if e.journal {
            let tag=name.hasPrefix("evt-")
            guard !tag || plain.count<=12*1024,
                  name==(tag ? "evt-" : "")+digest(plain,material,tag:tag) else {throw Failure("dav-format")}
            let (prior,bytes)=try await request(e,password,"GET",name)
            if prior.statusCode==200 {
                guard try unpack(bytes,material,name,journal:true)==plain else {throw Failure("dav-format")}
                return ["code":204]
            }
            guard prior.statusCode==404 else {throw Failure("dav-read")}
        }
        guard let sealed=try AES.GCM.seal(plain,using:material.key,authenticating:aad(name,header,journal:e.journal)).combined
        else {throw Failure("dav-size")}
        if name == "state.json", obj["etag"] != nil && expected == nil { throw Failure("dav-conditional") }
        let (write,_) = try await request(e,password,"PUT",name,body:header+sealed,
                                          header:expected == nil ? "If-None-Match" : "If-Match",tag:expected ?? "*")
        let code = write.statusCode
        guard [200,201,204,412].contains(code) else { throw Failure("dav-write") }
        if e.journal {
            let (verify,bytes)=try await request(e,password,"GET",name)
            guard verify.statusCode==200,try unpack(bytes,material,name,journal:true)==plain else {throw Failure("dav-publish-unconfirmed")}
        }
        if name == "state.json", code != 412 { UserDefaults.standard.set("yes",forKey:e.scope+"|initialized") }
        return ["code":code,"etag":strongTag(write.value(forHTTPHeaderField:"ETag")) ?? ""]
    }
}
