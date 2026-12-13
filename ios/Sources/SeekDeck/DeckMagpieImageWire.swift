import Foundation

enum DeckMagpieImageWire {
    typealias JSON = [String:Any]
    static func acceptsSuccess(_ result:JSON) -> Bool {
        result["isError"] == nil || result["isError"] as? Bool == false
    }
    static func retryableFileStatus(_ status:Int) -> Bool {
        status == 408 || status == 425 || status == 429 || (500..<600).contains(status)
    }
    static func validID(_ id:String) -> Bool {
        id.utf8.count == 28 && id.range(of:#"^img_[a-f0-9]{24}$"#,options:.regularExpression) != nil
    }
    static func file(_ raw:String, endpoint:URL) -> URL? {
        guard raw.utf8.count < 4000,
              let url = URL(string:raw,relativeTo:endpoint)?.absoluteURL,
              let p = URLComponents(url:url,resolvingAgainstBaseURL:false),
              let e = URLComponents(url:endpoint,resolvingAgainstBaseURL:false),
              p.scheme?.lowercased() == "https", p.host?.lowercased() == e.host?.lowercased(),
              (p.port ?? 443) == (e.port ?? 443), p.user == nil, p.password == nil, p.fragment == nil else { return nil }
        let prefix = e.percentEncodedPath + "/files/"
        guard p.percentEncodedPath.hasPrefix(prefix) else { return nil }
        let tail = String(p.percentEncodedPath.dropFirst(prefix.count))
        guard tail.range(of:#"^[a-f0-9]{32}\.(png|jpe?g|webp)$"#,options:.regularExpression) != nil else { return nil }
        return url
    }

    static func parse(_ bytes: Data) -> JSON? {
        func result(_ data: Data) -> JSON? {
            guard let payload = (try? JSONSerialization.jsonObject(with: data)) as? JSON,
                  payload["jsonrpc"] as? String == "2.0", payload["id"] as? Int == 1 else { return nil }
            return payload["result"] as? JSON
        }
        if let direct = result(bytes) { return direct }
        guard let text = String(data: bytes, encoding: .utf8) else { return nil }
        for event in text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n\n") {
            let fields = event.split(separator: "\n").compactMap { line -> String? in
                guard line.hasPrefix("data:") else { return nil }
                let field = line.dropFirst(5)
                return String(field.first == " " ? field.dropFirst() : field)
            }
            if !fields.isEmpty, let parsed = result(Data(fields.joined(separator: "\n").utf8)) { return parsed }
        }
        return nil
    }

 }
