import Foundation
#if canImport(Network) && canImport(Security)
import Network
import Security
import Darwin
#endif

/// Anonymous, text-only page reader. Call only from a capability-checked bridge.
/// Not a general proxy: no cookies, credentials, redirects, scripts or WebView network.
enum PublicReader {
    static let maxBody = 400_000
    static let maxHeader = 16_384

    static func target(_ url: String) -> (host: String, path: String)? {
        guard url.utf8.count <= 2048,
              url.range(of: #"\Ahttps://[A-Za-z0-9.-]{3,253}(/[A-Za-z0-9._~/-]*)?\z"#,
                        options: .regularExpression) != nil else { return nil }
        let resource = url.dropFirst(8)
        let host = resource.prefix(while: { $0 != "/" }).lowercased()
        let suffix = resource.dropFirst(host.count)
        let path = suffix.isEmpty ? "/" : String(suffix)
        let labels = host.components(separatedBy: ".")
        guard labels.count >= 2, let last = labels.last,
              last.range(of: #"\A[a-z]{2,63}\z"#, options: .regularExpression) != nil,
              !["local","localhost","internal","localdomain","intranet","home","lan","arpa","onion",
                "invalid","test","example"].contains(last),
              labels.allSatisfy({ (1...63).contains($0.count) && !$0.hasPrefix("-") &&
                  !$0.hasSuffix("-") && !$0.hasPrefix("xn--") }),
              !path.contains("//"), !path.contains("/.") else { return nil }
        return (host, path)
    }

    static func routable(_ octets: [UInt8]) -> Bool {
        guard octets.count == 4 else { return false }
        let a = octets[0], b = octets[1], c = octets[2]
        switch a {
        case 0, 10, 127, 224...255: return false
        case 100: return !(64...127).contains(b)
        case 169: return b != 254
        case 172: return !(16...31).contains(b)
        case 192: return b != 0 && b != 168 && !(b == 88 && c == 99)
        case 198: return b != 18 && b != 19 && !(b == 51 && c == 100)
        case 203: return b != 0 || c != 113
        case 168: return octets != [168,63,129,16]
        default: return true
        }
    }

    static func decode(_ bytes: Data) -> String? {
        guard let split = bytes.range(of: Data([13,10,13,10])),
              split.lowerBound < maxHeader, bytes.count - split.upperBound <= maxBody,
              bytes.count > split.upperBound else { return nil }
        let raw = bytes.prefix(split.lowerBound)
        guard raw.allSatisfy({ $0 > 0 && $0 <= 126 }), let headers = String(data: raw, encoding: .ascii) else { return nil }
        let lines = headers.components(separatedBy: "\r\n")
        guard let status = lines.first,
              status.range(of: #"\AHTTP/1\.[01] 200( [ -~]*)?\z"#, options: .regularExpression) != nil else { return nil }
        var html: Bool?
        var length = false
        for line in lines.dropFirst() {
            guard !line.contains("\r"), !line.contains("\n"), let colon = line.firstIndex(of: ":") else { return nil }
            let key = line[..<colon].lowercased()
            guard key.range(of: #"\A[a-z0-9_-]+\z"#, options: .regularExpression) != nil else { return nil }
            let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces).lowercased()
            switch key {
            case "content-type":
                guard html == nil, value.range(of: #"\Atext/(html|plain)(;\s*charset=(utf-8|us-ascii|"utf-8"))?\z"#,
                                               options: .regularExpression) != nil else { return nil }
                html = value.hasPrefix("text/html")
            case "content-length":
                guard !length, value == String(bytes.count - split.upperBound) else { return nil }
                length = true
            case "content-encoding": guard value == "identity" else { return nil }
            case "content-disposition", "transfer-encoding", "location", "refresh": return nil
            default: break
            }
        }
        guard let html, let body = String(data: bytes.suffix(from: split.upperBound), encoding: .utf8),
              !body.utf8.contains(0) else { return nil }
        let output = (html ? plainText(body) : body).trimmingCharacters(in: .whitespacesAndNewlines)
        return output.isEmpty ? nil : output
    }

    // A reading projection, never a sanitizer for innerHTML. Only send as text.
    private static func plainText(_ body: String) -> String {
        let bytes = Array(body.utf8)
        var hidden: String?
        var text = [UInt8]()
        var i = 0
        while i < bytes.count {
            if bytes[i] != 60 {
                if hidden == nil { text.append(bytes[i]) }
                i += 1; continue
            }
            if bytes[i...].starts(with: [60,33,45,45]) {
                i += 4
                while i < bytes.count && !bytes[i...].starts(with: [45,45,62]) { i += 1 }
                i += 3; continue
            }
            guard let end = bytes[(i + 1)...].firstIndex(of: 62) else { break }
            let token = bytes[(i + 1)..<end].prefix { c in
                c == 47 || (48...57).contains(c) || (65...90).contains(c) || (97...122).contains(c)
            }
            let tag = String(decoding: token, as: UTF8.self).lowercased()
            if let current = hidden {
                if tag == "/" + current { hidden = nil }
            } else if ["head","script","style","template","noscript"].contains(tag) {
                hidden = tag
            } else { text.append(32) }
            i = end + 1
        }
        return String(decoding: text, as: UTF8.self)
            .replacingOccurrences(of: "&nbsp;", with: " ").replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'").replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&amp;", with: "&")
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
    }

    #if canImport(Network) && canImport(Security)
    static func read(_ url: String) async -> String? {
        guard let target = target(url), !Task.isCancelled else { return nil }
        let exchange = Exchange()
        return await withTaskCancellationHandler(operation: {
            await withCheckedContinuation { result in
                exchange.start(host: target.host, path: target.path, result: result)
            }
        }, onCancel: { exchange.cancel() })
    }

    private static func resolve(_ host: String) -> IPv4Address? {
        var hints = addrinfo()
        hints.ai_family = AF_INET
        hints.ai_socktype = SOCK_STREAM
        var info: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host + ".", nil, &hints, &info) == 0, let first = info else { return nil }
        defer { freeaddrinfo(first) }
        var address: IPv4Address?
        var next = info
        while let node = next?.pointee {
            guard node.ai_family == AF_INET, let value = node.ai_addr,
                  node.ai_addrlen >= MemoryLayout<sockaddr_in>.size else { return nil }
            let networkAddress = UnsafeRawPointer(value).assumingMemoryBound(to: sockaddr_in.self).pointee.sin_addr
            let data = withUnsafeBytes(of: networkAddress) { Data($0) }
            guard routable(Array(data)) else { return nil }
            if address == nil { address = IPv4Address(data) }
            next = node.ai_next
        }
        return address
    }

    private final class Exchange: @unchecked Sendable {
        // Only this serial queue owns the continuation, connection and mutable state.
        private let queue = DispatchQueue(label: "top.sushuheng.public-reader")
        private static let resolver = DispatchQueue(label: "top.sushuheng.public-reader.dns")
        private var result: CheckedContinuation<String?, Never>?
        private var cancelled = false
        private var connection: NWConnection?
        private var buffer = Data()
        private let deadline: DispatchTime = .now() + .seconds(8)

        func start(host: String, path: String, result: CheckedContinuation<String?, Never>) {
            queue.async { [self] in
                self.result = result
                guard !cancelled else { finish(nil); return }
                queue.asyncAfter(deadline: deadline) { [self] in finish(nil) }
                Self.resolver.async { [self] in
                    guard DispatchTime.now() < deadline else { return }
                    let address = resolve(host)
                    queue.async { [self] in
                        guard self.result != nil, let address, DispatchTime.now() < deadline else { finish(nil); return }
                        connect(address, host: host, path: path)
                    }
                }
            }
        }
        func cancel() { queue.async { [self] in cancelled = true; finish(nil) } }
        private func finish(_ output: String?) {
            guard let result else { return }
            self.result = nil
            connection?.cancel()
            connection = nil
            buffer = Data()
            result.resume(returning: DispatchTime.now() < deadline && !cancelled ? output : nil)
        }
        private func connect(_ address: IPv4Address, host: String, path: String) {
            let tls = NWProtocolTLS.Options()
            let options = tls.securityProtocolOptions
            sec_protocol_options_set_tls_server_name(options, host)
            sec_protocol_options_set_min_tls_protocol_version(options, .TLSv12)
            sec_protocol_options_set_verify_block(options, { _, trust, done in
                let certificate = sec_trust_copy_ref(trust).takeRetainedValue()
                let policy = SecPolicyCreateSSL(true, host as CFString)
                guard SecTrustSetPolicies(certificate, policy) == errSecSuccess,
                      SecTrustSetNetworkFetchAllowed(certificate, false) == errSecSuccess else {
                    done(false); return
                }
                done(SecTrustEvaluateWithError(certificate, nil))
            }, DispatchQueue.global(qos: .utility))
            let params = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
            params.preferNoProxies = true
            let client = NWConnection(host: .ipv4(address), port: .https, using: params)
            connection = client
            client.stateUpdateHandler = { [weak self] state in
                guard let self, let connection = self.connection else { return }
                switch state {
                case .ready:
                    connection.stateUpdateHandler = nil
                    let request = "GET \(path) HTTP/1.0\r\nHost: \(host)\r\nAccept: text/html, text/plain\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n"
                    connection.send(content: Data(request.utf8), completion: .contentProcessed { [weak self] error in
                        if error == nil { self?.receive() } else { self?.finish(nil) }
                    })
                case .failed, .cancelled: self.finish(nil)
                default: break
                }
            }
            client.start(queue: queue)
        }
        private func receive() {
            connection?.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, eof, error in
                guard let self, self.result != nil else { return }
                guard error == nil, self.buffer.count + (data?.count ?? 0) <= maxHeader + maxBody else {
                    self.finish(nil); return
                }
                if let data { self.buffer.append(data) }
                if eof { self.finish(decode(self.buffer)) }
                else { self.receive() }
            }
        }
    }
    #endif
}
