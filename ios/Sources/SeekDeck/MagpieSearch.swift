import Foundation

enum MagpieSearch {
    static func request(connection: ModelConnection, body: Data) -> URLRequest? {
        guard connection.kind == .magpie, var base = connection.baseURL,
              body.count <= 48_000,
              let input = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
              let question = input["question"] as? String, question.utf8.count <= 32_000,
              !question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        for suffix in ["chat/completions", "messages", "responses"] where base.path.hasSuffix("/" + suffix) {
            for _ in suffix.split(separator: "/") { base.deleteLastPathComponent() }
            break
        }
        if base.lastPathComponent == "v1" { base.deleteLastPathComponent() }
        // The documented standalone search MCP endpoint is bound to the same
        // selected gateway origin, not a user result / arbitrary bridge URL.
        let url = base.appending(path: "mcp/magpie/web-search")
        let payload: [String: Any] = [
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": ["name": "web_search", "arguments": ["query": question, "count": 8]],
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return nil }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 60
        request.httpBody = data
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("2025-06-18", forHTTPHeaderField: "MCP-Protocol-Version")
        if let key = connection.key { request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization") }
        return request
    }
}
