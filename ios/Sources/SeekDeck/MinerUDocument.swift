import CoreGraphics
import Foundation
import PDFKit

enum MinerUDocument {
    static let maxBytes = 10_000_000
    static let maxPages = 20
    static let maxSourceBytes = 200_000_000
    static let tokenID = "mineru.precise.token"
    enum Mode: String { case light, precise }
    static let extensions: Set<String> = ["pdf", "docx", "pptx", "xls", "xlsx"]
    static let preciseExtensions = extensions.union(["doc","ppt"])
    private static let uploadHosts: Set<String> = ["mineru.oss-cn-shanghai.aliyuncs.com"]
    private static let resultHosts: Set<String> = ["cdn-mineru.openxlab.org.cn", "mineru.oss-cn-shanghai.aliyuncs.com"]
    private static let preciseBase = URL(string: "https://mineru.net/api/v4")!
    private static let base = URL(string: "https://mineru.net/api/v1/agent/parse")!

    enum Failure: String, Error {
        case invalid, tooLarge, tooManyPages, unreadable, rateLimit, unavailable, timedOut, resultTooLarge, noText, cancelled
        case stagingFailed, submitFailed, uploadFailed, pollFailed, resultFailed, noConnection, processingFailed
        case locked, cannotCompress, tooManyParts, preciseTooLarge, precisePages, tokenRequired, tokenRejected, invalidResult
        init(code: Int?) {
            switch code {
            case -30001: self = .tooLarge
            case -30002, -30004, -60002: self = .invalid
            case -30003: self = .tooManyPages
            case -60005: self = .preciseTooLarge
            case -60006: self = .precisePages
            case -60003, -60004, -60015, -60016: self = .unreadable
            case -60009, -60018, 429: self = .rateLimit
            case -60008: self = .timedOut
            case -60010, -60020, -60021: self = .processingFailed
            case -60011: self = .uploadFailed
            default: self = .unavailable
            }
        }
    }

    // A backend may serialize a numeric code as a string. Decode only the fields
    // relevant to this phase; optional err_code metadata must not invalidate success.
    private static func number(_ value: Any?) -> Int? {
        (value as? Int) ?? (value as? String).flatMap(Int.init)
    }

    private static func phase<T>(_ failure: Failure, run: () async throws -> T) async throws -> T {
        do { return try await run() }
        catch {
            try Task.checkCancellation()
            if let error = error as? Failure, error != .unavailable { throw error }
            if let error = error as? MinerUUpload.Rejection { throw error }
            if let error = error as? URLError {
                DeckDiagnostics.shared.record(.mineru,.transportFailure,detail:.init(rawValue:failure.rawValue),code:error.code.rawValue)
                if error.code == .timedOut { throw Failure.timedOut }
                if [.notConnectedToInternet,.cannotFindHost,.cannotConnectToHost,.dnsLookupFailed,.networkConnectionLost,
                    .secureConnectionFailed,.serverCertificateUntrusted].contains(error.code) { throw Failure.noConnection }
            }
            throw failure
        }
    }

    // Safe for polls/result downloads only; do not create or upload a second task
    // if a request that mutates server state may have already succeeded.
    private static func readWithRetry<T>(_ run: () async throws -> T) async throws -> T {
        for attempt in 0...2 {
            do { return try await run() }
            catch {
                try Task.checkCancellation()
                let transient = (error as? Failure) == .unavailable ||
                    (error as? URLError).map { [.timedOut,.networkConnectionLost,.cannotConnectToHost].contains($0.code) } == true
                guard transient, attempt < 2 else { throw error }
                try await Task.sleep(for: .seconds(2 * (attempt+1)))
            }
        }
        throw Failure.unavailable
    }

    private static func url(_ value: String?, hosts: Set<String>) throws -> URL {
        guard let value, let url = URL(string: value), url.scheme == "https",
              url.user == nil, url.password == nil, url.port == nil, url.fragment == nil,
              let host = url.host, hosts.contains(host) else { throw Failure.unavailable }
        return url
    }

    private static func check(_ http: URLResponse) throws {
        guard let response = http as? HTTPURLResponse else { throw Failure.unavailable }
        if !(200..<300).contains(response.statusCode) { DeckDiagnostics.shared.record(.mineru,.httpFailure,status:response.statusCode) }
        if response.statusCode == 401 { throw Failure.tokenRejected }
        if response.statusCode == 429 { throw Failure.rateLimit }
        if response.statusCode == 413 { throw Failure.tooLarge }
        guard (200..<300).contains(response.statusCode) else { throw Failure.unavailable }
    }

    private static func read(_ request: URLRequest, network: URLSession, limit: Int, operation: DeckDiagnostics.Operation) async throws -> Data {
        let (bytes, response) = try await DeckDiagnostics.network(operation,method:request.httpMethod.flatMap(DeckDiagnostics.Method.init(rawValue:)) ?? .GET) { try await network.bytes(for:request) }
        try check(response)
        if response.expectedContentLength > Int64(limit) { throw Failure.resultTooLarge }
        var data = Data()
        for try await byte in bytes {
            guard data.count < limit else { throw Failure.resultTooLarge }
            data.append(byte)
        }
        return data
    }

    private static func payload(_ request: URLRequest, network: URLSession, operation: DeckDiagnostics.Operation) async throws -> [String:Any] {
        let response = try await read(request, network: network, limit: 65_536,operation:operation)
        guard let decoded = try JSONSerialization.jsonObject(with: response) as? [String:Any] else { throw Failure.invalidResult }
        guard number(decoded["code"]) == 0 else {
            let code=number(decoded["code"])
            DeckDiagnostics.shared.record(.mineru,.parseFailed,code:code)
            throw Failure(code:code)
        }
        guard let data = decoded["data"] as? [String:Any] else { throw Failure.invalidResult }
        return data
    }

    static func workspace() throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("shc-mineru-"+UUID().uuidString, isDirectory:true)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false,attributes:[.protectionKey:FileProtectionType.completeUntilFirstUserAuthentication])
        return dir
    }

    static func run(_ source: URL, directory: URL, ext: String, mode: Mode, token: String?,
                    network: URLSession) async throws -> String {
        let size = try source.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
        guard (mode == .light ? extensions : preciseExtensions).contains(ext), size>0 else { throw Failure.invalid }
        guard size<=maxSourceBytes else { throw Failure.preciseTooLarge }
        DeckDiagnostics.shared.record(.mineru,.submit,detail:mode == .light ? .light : .precise,bytes:size)
        if ext != "pdf" {
            let handle = try FileHandle(forReadingFrom:source)
            defer {try? handle.close()}
            let signature=try handle.read(upToCount:8) ?? Data()
            let legacy=["doc","ppt","xls"].contains(ext)
            let zip = signature.starts(with:[0x50,0x4b,0x03,0x04])
            let compound = signature.starts(with:[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1])
            guard legacy ? compound : zip else { throw Failure.unreadable }
        }
        if mode == .precise {
            guard let token, !token.isEmpty else { throw Failure.tokenRequired }
            if ext == "pdf" {
                let count = try MinerUPDFPreparation.count(PDFDocument(url:source))
                guard count <= 200 else { throw Failure.precisePages }
            }
            return try await precise(source, ext:ext, token:token, network:network)
        }
        if ext != "pdf" {
            guard size<=maxBytes else {throw Failure.tooLarge}
            return try await light(source,ext:ext,network:network)
        }
        let parts = try MinerUPDFPreparation.light(source,bytes:size,directory:directory)
        var results: [String] = []
        var chars=0
        for part in parts {
            try Task.checkCancellation()
            let value = try label(await light(part.url,ext:ext,network:network),
                                  pages:parts.count>1 ? part.pages : nil)
            chars += value.utf16.count
            guard chars <= 119_900 else { throw Failure.resultTooLarge }
            results.append(value)
        }
        return results.joined(separator:"\n\n")
    }

    private static func label(_ value:String,pages:ClosedRange<Int>?) throws -> String {
        guard let pages else {return value}
        return "## Original PDF pages \(pages.lowerBound)–\(pages.upperBound)\n\n"+value
    }

    private static func upload(_ url: URL, source: URL, lightweight: Bool, network: URLSession) async throws {
        try Task.checkCancellation()
        try await phase(.uploadFailed) {
            let start=Date()
            let (body,response) = try await MinerUUpload.send(url,source:source,lightweight:lightweight,network:network)
            guard let response = response as? HTTPURLResponse else { throw Failure.uploadFailed }
            let elapsed=max(0,Int(Date().timeIntervalSince(start)*1000))
            let rejection=(200..<300).contains(response.statusCode) ? nil : MinerUUpload.rejection(status:response.statusCode,body:body)
            DeckDiagnostics.shared.record(.mineru,.upload,detail:rejection.flatMap{.init(rawValue:$0.rawValue)},
                status:response.statusCode,elapsedMs:elapsed)
            switch response.statusCode {
            case 200..<300: return
            case 413: throw Failure.tooLarge
            case 429: throw Failure.rateLimit
            default: throw rejection ?? .uploadHTTP
            }
        }
    }

    private static func light(_ source: URL, ext: String, network: URLSession) async throws -> String {
        try Task.checkCancellation()
        var submit = URLRequest(url: base.appendingPathComponent("file"), timeoutInterval: 20)
        submit.httpMethod = "POST"
        submit.setValue("application/json", forHTTPHeaderField: "Content-Type")
        submit.httpBody = try JSONSerialization.data(withJSONObject: [
            "file_name": "\(UUID().uuidString.lowercased()).\(ext)", "language": "ch", "is_ocr": true
        ])
        let started = try await phase(.submitFailed) { try await payload(submit, network: network,operation:.mineruLightSubmit) }
        guard let id = started["task_id"] as? String, MinerUReference.isValid(id) else { throw Failure.submitFailed }
        guard let uploadURL = try? url(started["file_url"] as? String, hosts: uploadHosts) else {
            throw MinerUUpload.Rejection.uploadEndpoint
        }
        try await upload(uploadURL, source:source, lightweight:true, network:network)
        DeckDiagnostics.shared.record(.mineru,.poll,detail:.light)
        let timer = ContinuousClock()
        let uploadAckDeadline = timer.now + .seconds(60)
        let deadline = timer.now + .seconds(240)
        while timer.now < deadline {
            try await Task.sleep(for: .seconds(3))
            let status = try await phase(.pollFailed) {
                try await readWithRetry {
                    try await payload(URLRequest(url: base.appendingPathComponent(id), timeoutInterval: 18), network: network,operation:.mineruLightPoll)
                }
            }
            switch (status["state"] as? String)?.lowercased() {
            case "done":
                guard let target = try? url(status["markdown_url"] as? String, hosts: resultHosts) else { throw Failure.resultFailed }
                DeckDiagnostics.shared.record(.mineru,.download,detail:.light)
                let raw = try await phase(.resultFailed) {
                    try await readWithRetry {
                        try await read(URLRequest(url: target, timeoutInterval: 30), network: network, limit: 480_000,operation:.mineruLightResult)
                    }
                }
                guard let md = String(data: raw, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !md.isEmpty else { throw Failure.noText }
                return md
            case "failed":
                let code=number(status["err_code"])
                DeckDiagnostics.shared.record(.mineru,.parseFailed,detail:.light,code:code)
                let reason = Failure(code:code)
                throw reason == .unavailable ? Failure.processingFailed : reason
            case "waiting-file":
                if timer.now >= uploadAckDeadline { throw MinerUUpload.Rejection.uploadNotConfirmed }
            case "uploading", "pending", "running", "converting": continue
            default: throw Failure.pollFailed
            }
        }
        throw Failure.timedOut
    }

    private static func precise(_ source:URL,ext:String,token:String,network:URLSession) async throws -> String {
        func api(_ relative:String, json:[String:Any]? = nil) async throws -> [String:Any] {
            try Task.checkCancellation()
            var request=URLRequest(url:preciseBase.appendingPathComponent(relative),timeoutInterval:25)
            request.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")
            if let json {
                request.httpMethod="POST"
                request.setValue("application/json",forHTTPHeaderField:"Content-Type")
                request.httpBody=try JSONSerialization.data(withJSONObject:json)
            }
            let raw=try await read(request,network:network,limit:256_000,operation:json == nil ? .mineruPrecisePoll : .mineruPreciseSubmit)
            guard let result=try JSONSerialization.jsonObject(with:raw) as? [String:Any] else {throw Failure.invalidResult}
            if let code=result["code"] as? String, ["A0202","A0211"].contains(code) {throw Failure.tokenRejected}
            guard number(result["code"]) == 0 else {
                let code=number(result["code"])
                DeckDiagnostics.shared.record(.mineru,.parseFailed,detail:.precise,code:code)
                throw Failure(code:code)
            }
            guard let data=result["data"] as? [String:Any] else {throw Failure.invalidResult}
            return data
        }
        let fileID=UUID().uuidString.lowercased()
        let entry:[String:Any]=["name":fileID+"."+ext,"data_id":fileID]
        let start=try await phase(.submitFailed) { try await api("file-urls/batch",json:["files":[entry],"model_version":"vlm","language":"ch"]) }
        guard let id=start["batch_id"] as? String, MinerUReference.isValid(id),
              let uploads=start["file_urls"] as? [String], uploads.count==1 else {throw Failure.invalidResult}
        guard let uploadURL = try? url(uploads[0],hosts:uploadHosts) else { throw MinerUUpload.Rejection.uploadEndpoint }
        try await upload(uploadURL, source:source, lightweight:false, network:network)
        DeckDiagnostics.shared.record(.mineru,.poll,detail:.precise)
        let clock=ContinuousClock()
        let deadline=clock.now + .seconds(300)
        while clock.now<deadline {
            try await Task.sleep(for:.seconds(4))
            let batch=try await phase(.pollFailed) { try await readWithRetry { try await api("extract-results/batch/"+id) } }
            guard let rows=batch["extract_result"] as? [[String:Any]] else {throw Failure.invalidResult}
            guard let current=rows.first(where:{$0["data_id"] as? String == fileID || $0["file_name"] as? String == fileID+"."+ext}) else {continue}
            switch current["state"] as? String {
            case "done":
                guard let result=try? url(current["full_zip_url"] as? String,hosts:resultHosts) else { throw Failure.resultFailed }
                DeckDiagnostics.shared.record(.mineru,.download,detail:.precise)
                let zip=try await phase(.resultFailed) {
                    try await readWithRetry {
                        try await read(URLRequest(url:result,timeoutInterval:45),network:network,limit:30_000_000,operation:.mineruPreciseResult)
                    }
                }
                return try MinerUArchive.markdown(zip)
            case "failed":
                let code=number(current["err_code"])
                DeckDiagnostics.shared.record(.mineru,.parseFailed,detail:.precise,code:code)
                let reason = Failure(code:code)
                throw reason == .unavailable ? Failure.processingFailed : reason
            case "waiting-file", "pending", "running", "converting", "uploading": continue
            default: throw Failure.invalidResult
            }
        }
        throw Failure.timedOut
    }

}
