import Foundation

/// Only read credential-scoped, documented endpoints. App clients never see the gateway JSON or key.
enum DeckProviderBudget {
    typealias JSON = [String: Any]
    struct Result {
        let code: Int
        let content: Any
    }

    static func state(_ kind: String, _ status: String, reason: String? = nil) -> JSON {
        var value: JSON = ["kind": kind, "status": status]
        if let reason { value["reason"] = reason }
        return value
    }

    static func read(_ connection: ModelConnection, modelID: String?, using session: URLSession) async -> JSON {
        let kind = connection.kind == .official ? "deepseek" : "magpie"
        guard connection.kind == .official || connection.kind == .magpie else {
            return state("unsupported", "unsupported", reason: "not-supported")
        }
        guard let key = connection.key, !key.isEmpty else { return state(kind, "unavailable", reason: "no-key") }
        do {
            if connection.kind == .official {
                guard connection.id == "deepseek", connection.base == ModelConnection.official.base,
                      let url = URL(string: "https://api.deepseek.com/user/balance") else {
                    return state(kind, "unsupported", reason: "not-supported")
                }
                let response = try await fetch(url, key: key, timeout: 10, operation:.deepSeekBalance, using: session)
                switch response.code {
                case 200: return DeckBudgetPayload.deepSeek(response.content) ?? state(kind, "unavailable", reason: "unavailable")
                case 401, 403: return state(kind, "unavailable", reason: "forbidden")
                default: return state(kind, "unavailable", reason: "unavailable")
                }
            }
            guard let quotasURL = connection.endpoint("magpie/quotas"),
                  let limitURL = connection.endpoint("magpie/limit") else {
                return state(kind, "unavailable", reason: "unavailable")
            }
            let response = try await fetch(quotasURL, key: key, timeout: 16, operation:.magpieQuotas, using: session)
            if response.code == 200 {
                if let upstream = DeckBudgetPayload.magpie(response.content, modelID: modelID) { return upstream }
                // No matching card. A documented key-level allowance is still useful, but is never presented as the model provider's.
            } else if response.code == 403, errorCode(response.content) == "gateway_key_held" {
                // A held key can see its own allowance, not other accounts' quota cards.
            } else if response.code == 401 || response.code == 403 {
                return state(kind, "unavailable", reason: "forbidden")
            } else {
                return state(kind, "unavailable", reason: "unavailable")
            }
            let limit = try await fetch(limitURL, key: key, timeout: 8, operation:.magpieKeyLimit, using: session)
            if limit.code == 200, let result = DeckBudgetPayload.magpieKeyLimit(limit.content) { return result }
            return limit.code == 401 || limit.code == 403
                ? state(kind, "unavailable", reason: "forbidden")
                : state(kind, "unavailable", reason: limit.code == 200 ? "not-supported" : "unavailable")
        } catch { return state(kind, "unavailable", reason: "unavailable") }
    }

    private static func fetch(_ url: URL, key: String, timeout: TimeInterval, operation:DeckDiagnostics.Operation, using session: URLSession) async throws -> Result {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = "GET"
        request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("ShuHengChat", forHTTPHeaderField: "User-Agent")
        let (stream, response) = try await DeckDiagnostics.network(operation,method:.GET) { try await session.bytes(for:request) }
        // DeckBridge's shared URLSession refuses all redirects. Check exact URL as additional defense.
        guard let http = response as? HTTPURLResponse, http.url == url,
              [200, 401, 403].contains(http.statusCode) else {
            return Result(code: (response as? HTTPURLResponse)?.statusCode ?? 0, content: NSNull())
        }
        var bytes = Data()
        for try await byte in stream {
            guard bytes.count < (http.statusCode == 200 ? 750_000 : 16_384) else {
                throw URLError(.dataLengthExceedsMaximum)
            }
            bytes.append(byte)
        }
        let payload = (try? JSONSerialization.jsonObject(with: bytes)) ?? NSNull()
        return Result(code: http.statusCode, content: payload)
    }

    private static func errorCode(_ value: Any) -> String? {
        guard let data = value as? JSON else { return nil }
        return (data["code"] as? String) ?? ((data["error"] as? JSON)?["code"] as? String) ?? (data["error"] as? String)
    }
}
