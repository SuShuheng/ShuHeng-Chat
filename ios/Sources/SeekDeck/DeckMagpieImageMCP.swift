import Foundation
import CryptoKit

/// Allows a user-owned Magpie to finish an unmasked image request while iOS sleeps.
enum DeckMagpieImageMCP {
    typealias JSON = [String: Any]
    typealias Failure = DeckMagpieImages.Failure
    struct Remote: Codable {
        let id: String
        let binding: String
        let count: Int
        let expires: Date
    }
    struct Gateway {
        let endpoint: URL
        let key: String
        var binding: String {
            // Do not write the key, gateway address, or a bearer image link to disk.
            SHA256.hash(data: Data((endpoint.absoluteString + "\u{0}" + key).utf8))
                .map { String(format: "%02x", $0) }.joined()
        }
        init?(_ connection: ModelConnection) {
            guard connection.kind == .magpie, let key = connection.key, !key.isEmpty,
                  let image = connection.endpoint("images/generations"),
                  var parts = URLComponents(url: image, resolvingAgainstBaseURL: false),
                  parts.scheme?.lowercased() == "https", parts.host != nil, parts.user == nil, parts.password == nil,
                  parts.percentEncodedPath.hasSuffix("/v1/images/generations") else { return nil }
            parts.percentEncodedPath.removeLast("/v1/images/generations".count)
            parts.percentEncodedPath += "/mcp/magpie/image"
            parts.query = nil
            parts.fragment = nil
            guard let endpoint = parts.url else { return nil }
            self.endpoint = endpoint
            self.key = key
        }
        func request(_ url: URL, accept: String) -> URLRequest {
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 32)
            request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
            request.setValue(accept, forHTTPHeaderField: "Accept")
            request.setValue("ShuHengChat", forHTTPHeaderField: "User-Agent")
            return request
        }
        func permittedFile(_ raw:String) -> URL? { DeckMagpieImageWire.file(raw, endpoint:endpoint) }
    }

    enum Outcome { case pending(String), complete(JSON) }

    static func validRemoteID(_ id: String) -> Bool {
        DeckMagpieImageWire.validID(id)
    }

    static func list(_ g: Gateway, session: URLSession) async throws -> Bool {
        let result = try await rpc(g, method: "tools/list", params: [:], maximum: 1_048_576, operation: .imageCatalog, session: session)
        let names = (result["tools"] as? [JSON])?.compactMap { $0["name"] as? String } ?? []
        return names.contains("generate_image") && names.contains("generation_result")
    }
    static func submit(_ g: Gateway, arguments: JSON, count: Int, session: URLSession) async throws -> Outcome {
        let op: DeckDiagnostics.Operation = arguments["reference_images"] == nil ? .imageGenerate : .imageEdit
        let result = try await rpc(g, method: "tools/call", params: ["name": "generate_image", "arguments": arguments],
                                   maximum: 40 * 1024 * 1024, operation: op, session: session)
        return try await outcome(result, g: g, count: count, session: session)
    }
    static func retrieve(_ g: Gateway, remote: Remote, session: URLSession) async throws -> Outcome {
        guard g.binding == remote.binding, remote.expires > .now, validRemoteID(remote.id) else {
            throw Failure("image-result-unavailable")
        }
        let result = try await rpc(g, method: "tools/call", params: ["name": "generation_result", "arguments": ["id": remote.id]],
                                   maximum: 40 * 1024 * 1024, operation: .imageJob, session: session)
        return try await outcome(result, g: g, count: remote.count, session: session)
    }

    private static func rpc(_ g: Gateway, method: String, params: JSON, maximum: Int,
                            operation: DeckDiagnostics.Operation, session: URLSession) async throws -> JSON {
        var request = g.request(g.endpoint, accept: "application/json, text/event-stream")
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("2025-06-18", forHTTPHeaderField: "MCP-Protocol-Version")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "jsonrpc": "2.0", "id": 1, "method": method, "params": params,
        ] as JSON)
        let (status, bytes) = try await DeckMagpieImages.exchange(request, limit: maximum, operation: operation, using: session)
        if status == 401 || status == 403 { throw Failure("image-auth") }
        guard status == 200 else { throw Failure("image-outcome-uncertain") }
        guard let result = DeckMagpieImageWire.parse(bytes) else { throw Failure("image-outcome-uncertain") }
        return result
    }
    private static func outcome(_ result: JSON, g: Gateway, count: Int, session: URLSession) async throws -> Outcome {
        guard DeckMagpieImageWire.acceptsSuccess(result) else { throw Failure("image-result-unavailable") }
        let meta = result["_meta"] as? JSON
        if let id = meta?["usemagpie.ai/pending"] as? String {
            guard validRemoteID(id) else { throw Failure("image-outcome-uncertain") }
            return .pending(id)
        }
        let inline = ((result["content"] as? [JSON]) ?? []).filter { $0["type"] as? String == "image" }.prefix(count)
        let files = (meta?["usemagpie.ai/files"] as? [JSON])?.prefix(count)
        var results: [JSON] = []
        var nextInline = inline.startIndex
        if let files, !files.isEmpty {
            for file in files {
                try Task.checkCancellation()
                if file["inline"] as? Bool == true, nextInline < inline.endIndex {
                    let row = inline[nextInline]
                    nextInline += 1
                    if let encoded = row["data"] as? String, DeckMagpieImages.validImageResult(encoded) {
                        results.append(["b64_json": encoded])
                        continue
                    }
                }
                if let raw = file["url"] as? String, let url = g.permittedFile(raw) {
                    var request = g.request(url, accept: "image/png,image/jpeg,image/webp")
                    request.httpMethod = "GET"
                    let (status, bytes) = try await DeckMagpieImages.exchange(request, limit: 18 * 1024 * 1024,
                        operation: .imageJob, using: session)
                    if DeckMagpieImageWire.retryableFileStatus(status) {
                        throw Failure("image-network")
                    }
                    if status == 200, !bytes.isEmpty { results.append(["b64_json": bytes.base64EncodedString()]) }
                    else { throw Failure("image-result-unavailable") }
                }
            }
        } else {
            results = inline.compactMap { row in (row["data"] as? String).map { ["b64_json":$0] } }
        }
        return .complete(try DeckMagpieImages.decodeReply(["data": results], count: count))
    }
}
