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
            let limit = try await fetch(limitURL, key: key, timeout: 8, operation: .magpieKeyLimit, using: session)
            if limit.code == 200, let body = limit.content as? JSON {
                if let result = DeckBudgetPayload.magpieKeyLimit(body, modelID: modelID) { return result }
                // The same credential-scoped proof used by billing. Never
                // infer infinity from a missing quota or query a global ledger.
                typealias Billing = DeckMagpieBillingPayload
                if Billing.fullCallerCandidate(body) {
                    guard let ownURL = connection.endpoint("magpie/me") else {
                        return state(kind, "unavailable", reason: "unavailable")
                    }
                    let own = try await fetch(ownURL, key: key, timeout: 8, operation: .magpieKeyLimit, using: session)
                    guard own.code == 200, let proof = own.content as? JSON,
                          Billing.fallback(proof, limit: body, period: "all", quotas: [])["reason"] as? String == "unrestricted"
                    else { return state(kind, "unavailable", reason: billingReason(own.code)) }
                    return ["kind": kind, "status": "available", "scope": "gateway-key", "unlimited": true,
                            "checkedAt": Date().timeIntervalSince1970 * 1000]
                }
                guard DeckBudgetPayload.canShowUpstream(body, modelID: modelID) else {
                    return state(kind, "unavailable", reason: "unavailable")
                }
            } else {
                return state(kind, "unavailable", reason: [401, 403].contains(limit.code) ? "forbidden" : [500, 502, 503, 504].contains(limit.code) ? "transient" : "unavailable")
            }
            guard let response = try? await fetch(quotasURL, key: key, timeout: 10, operation: .magpieQuotas, using: session) else {
                return state(kind, "unavailable", reason: "unavailable")
            }
            if response.code == 200, let upstream = DeckBudgetPayload.magpie(response.content, modelID: modelID) { return upstream }
            return state(kind, "unavailable", reason: [401, 403].contains(response.code) ? "forbidden" : "unavailable")
        } catch let error as URLError where [.timedOut, .notConnectedToInternet, .networkConnectionLost, .cannotConnectToHost, .cannotFindHost].contains(error.code) {
            return state(kind, "unavailable", reason: "transient")
        } catch { return state(kind, "unavailable", reason: "unavailable") }
    }

    static func magpieBilling(_ connection: ModelConnection, key: String, period: String, offset: Int,
                              model: String?, using session: URLSession) async -> JSON {
        typealias Billing = DeckMagpieBillingPayload
        guard connection.kind == .magpie, connection.id == "magpie", !key.isEmpty,
              let limitURL = connection.endpoint("magpie/limit") else {
            return Billing.unavailable("no-key")
        }
        var quotas: [JSON] = []
        do {
            let lease = try await fetch(limitURL, key: key, timeout: 8, operation: .magpieKeyLimit, using: session)
            guard lease.code == 200, let limit = lease.content as? JSON else { return Billing.unavailable(billingReason(lease.code)) }
            quotas = Billing.quotas(limit, model: model)
            guard let endpoint = connection.endpoint("magpie/usage/requests"),
                  let identityURL = connection.endpoint("magpie/me"),
                  let page = URLComponents(url: endpoint, resolvingAgainstBaseURL: false) else {
                return Billing.unavailable("unavailable", quotas: quotas)
            }
            let proof = try await fetch(identityURL, key: key, timeout: 8, operation: .magpieBillingRead, using: session)
            guard proof.code == 200, let identity = proof.content as? JSON else {
                return Billing.unavailable(proof.code == 200 || proof.code == 404 ? "unscoped" : billingReason(proof.code), quotas: quotas)
            }
            if !Billing.scoped(limit) || !Billing.reviewedGateway(identity) {
                return offset == 0 ? Billing.fallback(identity, limit: limit, period: period, quotas: quotas) : Billing.unavailable("unscoped")
            }
            let wirePeriod = Billing.gatewayPeriod(period, identity: identity)
            func readLedger(_ count: Int) async throws -> Result {
                var query = page
                query.queryItems = [URLQueryItem(name: "period", value: wirePeriod), URLQueryItem(name: "offset", value: "0"),
                                    URLQueryItem(name: "limit", value: String(count))]
                guard let url = query.url else { throw URLError(.badURL) }
                return try await fetch(url, key: key, timeout: 12, operation: .magpieBillingRead, using: session, responseLimit: 4_000_000)
            }
            var count = Billing.limit
            let read: Result
            do { read = try await readLedger(count) }
            catch let error as URLError where error.code == .dataLengthExceedsMaximum {
                // Retry a smaller first page, not a continuation of the oversized response.
                count = Billing.fallbackLimit
                read = try await readLedger(count)
            }
            guard read.code == 200, let body = read.content as? JSON else { return Billing.unavailable(billingReason(read.code), quotas: quotas) }
            // In addition to the server-side hold, verify that policy did not
            // change while this request was in flight. Never show an unheld page.
            let checked = try await fetch(limitURL, key: key, timeout: 8, operation: .magpieKeyLimit, using: session)
            guard checked.code == 200, let checkedLimit = checked.content as? JSON, Billing.scoped(checkedLimit) else {
                return Billing.unavailable("unscoped", quotas: quotas)
            }
            return Billing.page(body, period: period, offset: offset, quotas: Billing.quotas(checkedLimit, model: model), wirePeriod: wirePeriod, requestedLimit: count)
        } catch let error as URLError where [.timedOut, .notConnectedToInternet, .networkConnectionLost, .cannotConnectToHost, .cannotFindHost].contains(error.code) {
            return Billing.unavailable("transient", quotas: quotas)
        } catch { return Billing.unavailable("unavailable", quotas: quotas) }
    }

    private static func billingReason(_ code: Int) -> String {
        if [401, 403].contains(code) { return "forbidden" }
        if [429, 500, 502, 503, 504].contains(code) { return "transient" }
        return "unavailable"
    }

    private static func fetch(_ url: URL, key: String, timeout: TimeInterval, operation:DeckDiagnostics.Operation, using session: URLSession, responseLimit: Int = 750_000) async throws -> Result {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = "GET"
        request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("ShuHengChat", forHTTPHeaderField: "User-Agent")
        let (stream, response) = try await DeckDiagnostics.network(operation,method:.GET) { try await session.bytes(for:request) }
        // DeckBridge's shared URLSession refuses all redirects. Check exact URL as additional defense.
        guard let http = response as? HTTPURLResponse, http.url == url else {
            return Result(code: 0, content: NSNull())
        }
        // Never treat an oversized error body as an oversized ledger page.
        guard http.statusCode == 200 else {
            return Result(code: http.statusCode, content: NSNull())
        }
        var bytes = Data()
        for try await byte in stream {
            guard bytes.count < responseLimit else {
                throw URLError(.dataLengthExceedsMaximum)
            }
            bytes.append(byte)
        }
        let payload = (try? JSONSerialization.jsonObject(with: bytes)) ?? NSNull()
        return Result(code: http.statusCode, content: payload)
    }

}
