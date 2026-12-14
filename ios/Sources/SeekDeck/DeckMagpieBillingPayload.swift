import Foundation
import CoreFoundation

/// Do not return or persist raw gateway ledger data. The bridge is UI-only.
enum DeckMagpieBillingPayload {
    typealias JSON = [String: Any]
    // One bounded ledger read; offset reads are not a consistent snapshot.
    static let limit = 500
    static let fallbackLimit = 100
    static let maxOffset = 0
    static func integer(_ value: Any?, min: Int, max: Int) -> Int? {
        guard let n = numeric(value), n.rounded() == n,
              n >= Double(min), n <= Double(max) else { return nil }
        return Int(n)
    }
    static func numeric(_ value: Any?) -> Double? {
        guard let value = value as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(),
              value.doubleValue.isFinite else { return nil }
        return value.doubleValue
    }
    static func options(_ object: JSON) -> (String, Int)? {
        guard let p = object["period"] as? String, validPeriod(p),
              let o = object["offset"].map({ integer($0, min: 0, max: maxOffset) }) ?? 0,
              o % limit == 0 else { return nil }
        return (p, o)
    }
    static func unavailable(_ reason: String, quotas: [JSON] = []) -> JSON {
        ["status": "unavailable", "reason": reason, "rows": [JSON](), "quotas": reason == "transient" ? quotas : [], "hasMore": false]
    }
    // v0.1.5560 serves the same authenticated held-key ledger handler as v0.1.6343.
    // https://github.com/yetone/magpie/blob/v0.1.5560/internal/gateway/usage_api.go
    // https://github.com/yetone/magpie/blob/v0.1.6343/internal/gateway/usage_api.go
    // https://github.com/yetone/magpie/blob/v0.1.5988/internal/gateway/usage_api.go
    // /me authenticates a real named gateway key but does not return its ID. Use it
    // only to identify a reviewed build family, not to derive scope from its name.
    static func reviewedGateway(_ body: JSON) -> Bool {
        guard let version = body["version"] as? String,
              version.range(of: "^v?0[.]1[.][0-9]{4}$", options: .regularExpression) != nil,
              let build = Int(version.suffix(4)), (build == 5560 || (5988...6343).contains(build)),
              ownSummaryShape(body) else { return false }
        return true
    }
    private static func ownSummaryShape(_ body: JSON) -> Bool {
        boolean(body["readOnly"]) != nil && body["usage"] is JSON && body["limits"] is [Any]
    }
    static func scoped(_ body: JSON) -> Bool {
        // The upstream ledger forces CallerKey to its authenticated ID when held.
        // A name, issuer cap, read-only flag, or unclear legacy response is not proof.
        guard body["full"] == nil || boolean(body["full"]) == false,
              let scopes = body["heldTo"] as? [String], !scopes.isEmpty, scopes.count <= 3,
              Set(scopes).count == scopes.count,
              scopes.allSatisfy(["budget", "models", "accounts"].contains),
              let limited = boolean(body["limited"]) else { return false }
        return limited == scopes.contains("budget")
    }
    static func boolean(_ value: Any?) -> Bool? {
        guard let value = value as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { return nil }
        return value.boolValue
    }
    static func quotas(_ body: JSON, model: String?) -> [JSON] {
        // An issuer's limit can include other keys; never expose it here.
        var own = body
        own.removeValue(forKey: "issuerLimits")
        return Array((DeckBudgetPayload.magpieKeyLimit(own, modelID: model)?["quotas"] as? [JSON] ?? []).prefix(16))
    }


    static func validPeriod(_ value: String) -> Bool {
        if ["today", "7d", "30d", "all"].contains(value) { return true }
        guard value.utf8.count == 22,
              value.range(of: #"^[0-9]{4}-[0-9]{2}-[0-9]{2}[.][.][0-9]{4}-[0-9]{2}-[0-9]{2}$"#, options: .regularExpression) != nil else { return false }
        let days = value.components(separatedBy: "..")
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.calendar = Calendar(identifier: .gregorian)
        format.timeZone = TimeZone(secondsFromGMT: 0)
        format.dateFormat = "yyyy-MM-dd"
        format.isLenient = false
        return days[0] <= days[1] && days.allSatisfy { day in
            guard day >= "2000-01-01", let date = format.date(from: day) else { return false }
            return format.string(from: date) == day
        }
    }

    private static func alias(_ period: String) -> String {
        period == "7d" ? "week" : period == "30d" ? "month" : period
    }
    // v0.1.5560 silently maps unknown selectors to 30d. Choose an alias
    // only when the authenticated /me explicitly advertises that shape.
    static func gatewayPeriod(_ period: String, identity: JSON = [:]) -> String {
        if period == "today" || ["0.1.5560","v0.1.5560"].contains(identity["version"] as? String ?? "") { return period }
        guard let usage = identity["usage"] as? JSON else { return period }
        if summaryWindow(usage, period) != nil { return period }
        return summaryWindow(usage, alias(period)) != nil ? alias(period) : period
    }
    private static func summaryWindow(_ usage: JSON, _ name: String) -> (JSON, Int)? {
        guard let value = usage[name] as? JSON, let calls = integer(value["calls"], min: 0, max: 1_000_000_000) else { return nil }
        return (value, calls)
    }
    // /v1/magpie/me scopes usage by the authenticated caller key, even when
    // that key can access a wider request ledger. Never synthesize dated rows.
    // Unrestricted callers would receive the server's ledger. /me returns
    // only fixed windows and no caller ID: never request a cross-key ledger.
    // A key without a budget may still be scoped by models or accounts.
    static func fullCallerCandidate(_ limit: JSON) -> Bool {
        boolean(limit["limited"]) == false && boolean(limit["full"]) == true &&
            Set(limit.keys).isSubset(of: ["limited", "full", "key"])
    }

    static func fallback(_ body: JSON, limit: JSON, period: String, quotas: [JSON]) -> JSON {
        let own = summary(body, period: period, quotas: quotas)
        guard period == "all", reviewedGateway(body),
              boolean(limit["limited"]) == false, limit["heldTo"] == nil,
              limit["full"] == nil || boolean(limit["full"]) != nil,
              (body["limits"] as? [Any])?.isEmpty == true,
              let usage = body["usage"] as? JSON
        else { return own }
        // /magpie/limit fullCaller: an unrestricted key has no other holds,
        // including inherited caps or expiration. Only assert this for the
        // authenticated /me + the reviewed, explicit full caller wire shape.
        let full = fullCallerCandidate(limit) && boolean(body["readOnly"]) == false && quotas.isEmpty
        // A complete own-key aggregate is not a request ledger. For full
        // callers the product shows VIP instead, but never on a malformed reply.
        if usage[period] != nil {
            return full && own["status"] as? String == "available" ? unavailable("unrestricted") : own
        }
        guard ["today", "7d", "30d"].allSatisfy({ summaryWindow(usage, $0) != nil || summaryWindow(usage, alias($0)) != nil }) else { return own }
        return unavailable(full ? "unrestricted" : "no-ledger")
    }

    static func summary(_ body: JSON, period: String, quotas: [JSON]) -> JSON {
        guard ownSummaryShape(body), let usage = body["usage"] as? JSON,
              let (window, calls) = summaryWindow(usage, period) ?? summaryWindow(usage, alias(period)) else {
            return unavailable("unscoped")
        }
        var result: JSON = ["calls": calls]
        for (src, dst) in [("input","input"),("output","output"),("cache_read","cacheRead"),("cache_write","cacheWrite")] {
            if let value = integer(window[src], min: 0, max: 2_000_000_000_000_000) { result[dst] = value }
        }
        if let unpriced = integer(window["unpriced"], min: 0, max: calls) {
            result["unpriced"] = unpriced
            if (unpriced < calls || calls == 0), let cost = numeric(window["cost"]), (0...1_000_000_000).contains(cost) {
                result["costUsd"] = cost
            }
        }
        return ["status":"available","rows":[JSON](),"quotas":quotas,"hasMore":false,"summary":result]
    }

    static func page(_ body: JSON, period: String, offset: Int, quotas: [JSON], wirePeriod: String? = nil, requestedLimit: Int = limit) -> JSON {
        let expected = wirePeriod ?? period
        guard expected == period || expected == alias(period),
              body["period"] as? String == expected,
              let total = integer(body["total"], min: 0, max: 1_000_000_000),
              offset == 0, integer(body["offset"], min: 0, max: maxOffset) == 0 else {
            return unavailable("unavailable", quotas: quotas)
        }
        let raw: [Any]
        if body["rows"] is NSNull, total <= offset { raw = [] }
        else if let list = body["rows"] as? [Any] { raw = list }
        else { return unavailable("unavailable", quotas: quotas) }
        guard raw.count == min(requestedLimit, total) else {
            return unavailable("unavailable", quotas: quotas)
        }
        // Official held responses prune callerKeys too. A multi-key scope is never surfaced.
        var owner: String?
        if let keys = body["callerKeys"] as? [JSON] {
            guard keys.count <= 1 else { return unavailable("unscoped", quotas: quotas) }
            if let group = keys.first {
                guard let id = ownerID(group["callerKeyId"]) else { return unavailable("unscoped", quotas: quotas) }
                owner = id
            }
        } else if let field = body["callerKeys"], !(field is NSNull) {
            return unavailable("unscoped", quotas: quotas)
        }
        var rows: [JSON] = []
        for item in raw {
            guard let object = item as? JSON, let id = ownerID(object["callerKeyId"]),
                  owner == nil || id == owner else { return unavailable("unscoped", quotas: quotas) }
            owner = id
            if let row = row(object) { rows.append(row) }
        }
        return ["status": "available", "rows": rows, "quotas": quotas, "hasMore": raw.count < total,
                "total": total, "partial": rows.count < total]
    }
    private static func ownerID(_ value: Any?) -> String? {
        guard let id = value as? String, id != "none",
              id.range(of: "^[A-Za-z0-9_-]{1,100}$", options: .regularExpression) != nil else { return nil }
        return id
    }
    private static func row(_ raw: JSON) -> JSON? {
        guard let model = raw["model"] as? String, model.utf8.count <= 128,
              model.range(of: "^[A-Za-z0-9][A-Za-z0-9_.:+-]*(/[A-Za-z0-9][A-Za-z0-9_.:+-]*)*$", options: .regularExpression) != nil,
              !model.contains(".."), !model.contains("://"),
              let time = raw["t"] as? String, time.utf8.count <= 40, time.count >= 20,
              time.range(of: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,9})?(Z|[+-][0-9]{2}:[0-9]{2})$", options: .regularExpression) != nil
        else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = time.contains(".") ? [.withInternetDateTime, .withFractionalSeconds] : [.withInternetDateTime]
        guard parser.date(from: time) != nil else { return nil }
        var result: JSON = ["day": String(time.prefix(10)), "model": model]
        for (key, field) in [("in", "input"), ("out", "output"), ("cache_read", "cacheRead"), ("cache_write", "cacheWrite")] {
            if field.hasPrefix("cache"), boolean(raw["cache_unknown"]) == true { continue }
            if let count = integer(raw[key], min: 0, max: 1_000_000_000_000) { result[field] = count }
        }
        // Magpie's own price estimator sets cost=0 even when unpriced.
        if boolean(raw["priced"]) == true, let cost = numeric(raw["cost"]), (0...1_000_000_000).contains(cost) { result["costUsd"] = cost }
        if let status = integer(raw["status"], min: 100, max: 599) { result["status"] = status }
        return result
    }
}
