import Foundation
import CoreFoundation

/// Normalize and minimize quota responses before crossing into WebKit.
enum DeckBudgetPayload {
    typealias JSON = [String: Any]

    private static func number(_ value: Any?) -> Double? {
        let parsed: Double?
        if let string = value as? String, string.count < 40 {
            parsed = Double(string.trimmingCharacters(in: .whitespacesAndNewlines))
        } else if let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() {
            parsed = n.doubleValue
        } else { parsed = nil }
        guard let parsed, parsed.isFinite, abs(parsed) <= 1_000_000_000_000_000 else { return nil }
        return parsed
    }

    private static func amount(_ value: Any?) -> Double? { number(value) }
    private static func unsigned(_ value: Any?) -> Double? {
        number(value).flatMap { $0 >= 0 ? $0 : nil }
    }
    private static func percent(_ value: Double) -> Double { min(100, max(0, value)) }
    private static func now() -> Double { Date().timeIntervalSince1970 * 1000 }
    private static func timestamp(_ value: Any?) -> Double? {
        guard let string = value as? String, string.count <= 48 else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let fractional = parser.date(from: string)
        parser.formatOptions = [.withInternetDateTime]
        guard let date = fractional ?? parser.date(from: string), date.timeIntervalSince1970 > 0 else { return nil }
        return date.timeIntervalSince1970 * 1000
    }

    static func deepSeek(_ payload: Any) -> JSON? {
        guard let body = payload as? JSON, let rows = body["balance_infos"] as? [JSON] else { return nil }
        var currencySeen = Set<String>()
        let balances: [JSON] = rows.prefix(20).compactMap { row in
            guard let currency = row["currency"] as? String,
                  currency.range(of: #"^[A-Z]{3}$"#, options: .regularExpression) != nil,
                  !currencySeen.contains(currency) else { return nil }
            var entry: JSON = ["currency": currency]
            for (source, target) in [("total_balance", "total"), ("granted_balance", "granted"), ("topped_up_balance", "toppedUp")] {
                if let value = amount(row[source]) { entry[target] = value }
            }
            guard entry.count > 1 else { return nil }
            currencySeen.insert(currency)
            return entry
        }
        guard !balances.isEmpty else { return nil }
        return ["kind": "deepseek", "status": "available", "scope": "provider",
                "checkedAt": now(), "balances": balances]
    }

    private static func balanceString(_ value: Any?) -> JSON? {
        guard let text = value as? String, text.count <= 80 else { return nil }
        let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let scanner = Scanner(string: input)
        scanner.charactersToBeSkipped = .whitespaces
        guard let prefix = ["CNY", "USD", "RMB", "¥", "￥", "$"].first(where: { scanner.scanString($0) != nil }) else { return nil }
        let rest = String(input[scanner.currentIndex...]).trimmingCharacters(in: .whitespaces)
        let amountText = rest.lowercased().hasSuffix(" left") ? String(rest.dropLast(5)) : rest
        guard amountText.range(of: #"^-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?$"#, options: .regularExpression) != nil,
              let total = amount(amountText.replacingOccurrences(of: ",", with: "")) else { return nil }
        let currency = ["USD", "$"].contains(prefix) ? "USD" : "CNY"
        return ["currency": currency, "total": total]
    }

    private static func quotaLabel(_ value: String) -> String? {
        let compact = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().replacingOccurrences(of: " ", with: "")
        if ["5h", "5hour", "5hours"].contains(compact) { return "5h" }
        if ["7d", "7day", "7days", "week", "weekly"].contains(compact) { return "7d" }
        if ["month", "monthly", "30d", "30days"].contains(compact) { return "month" }
        if ["lifetime", "total", "alltime"].contains(compact) { return "lifetime" }
        if ["day", "daily", "24h", "24hours"].contains(compact) { return "period" }
        return nil
    }

    static func magpie(_ payload: Any, modelID: String?) -> JSON? {
        guard let id = modelID,
              id.contains("/"), let first = id.split(separator: "/").first else { return nil }
        let provider = first.lowercased()
        let codes = ["deepseek", "deepseek-ai"].contains(provider) ? ["deepseek", "deepseek-ai"] : [provider]
        let list = payload as? [JSON] ?? (payload as? JSON)?["data"] as? [JSON] ?? []
        let card = list.prefix(500).filter { entry in
            guard let tag = (entry["provider"] as? String)?.lowercased(), codes.contains(tag) else { return false }
            let type = entry["kind"] as? String
            switch provider {
            case "deepseek", "deepseek-ai": return type == "balance"
            case "codex": return type == "subscription"
            case "opencode-go": return type == "plan"
            default: return ["subscription", "plan", "balance"].contains(type ?? "")
            }
        }.max(by: { (timestamp($0["lastServedAt"]) ?? 0) < (timestamp($1["lastServedAt"]) ?? 0) })
        guard let card, card["error"] == nil || card["error"] is NSNull || (card["error"] as? String) == "" else { return nil }

        var seenCurrency = Set<String>()
        var balances: [JSON] = (card["balance"] as? String ?? "").split(separator: "·").prefix(8).compactMap { chunk in
            guard let entry = balanceString(String(chunk)), let currency = entry["currency"] as? String,
                  seenCurrency.insert(currency).inserted else { return nil }
            return entry
        }
        for part in (card["balanceSplit"] as? [JSON] ?? []).prefix(16) {
            guard part["error"] == nil || part["error"] is NSNull || (part["error"] as? String) == "",
                  let label = part["label"] as? String,
                  let amount = balanceString(part["text"]),
                  let idx = balances.firstIndex(where: { ($0["currency"] as? String) == (amount["currency"] as? String) }) else { continue }
            if label == "Granted" { balances[idx]["granted"] = amount["total"] }
            if label == "Topped up" { balances[idx]["toppedUp"] = amount["total"] }
        }

        let quotas: [JSON] = (card["windows"] as? [JSON] ?? []).prefix(16).compactMap { window in
            guard let name = window["name"] as? String, let label = quotaLabel(name),
                  (window["unlimited"] as? Bool) != true, (window["text"] as? String ?? "").isEmpty,
                  let value = number(window["used"]) ?? number(window["remaining"]).map({ 100 - $0 })
            else { return nil }
            var item: JSON = ["label": label, "usedPercent": percent(value)]
            if label == "period" { item["windowHours"] = 24 }
            if let reset = timestamp(window["resetsAt"]) { item["resetAt"] = reset }
            return item
        }
        guard !balances.isEmpty || !quotas.isEmpty else { return nil }
        var data: JSON = ["kind": "magpie", "status": "available", "scope": "provider",
                          "checkedAt": now(), "balances": balances, "quotas": quotas]
        if let checked = timestamp(card["asOf"]) ?? timestamp(card["readAt"]) { data["reportedAt"] = checked }
        if timestamp(card["asOf"]) != nil || (card["readDeferred"] as? Bool) == true { data["stale"] = true }
        return data
    }

    static func magpieKeyLimit(_ payload: Any) -> JSON? {
        guard let body = payload as? JSON, body["limited"] as? Bool == true else { return nil }
        let list = body["limits"] as? [JSON] ?? []
        let limits = list.isEmpty ? (body["limit"] as? JSON).map { [$0] } ?? [] : list
        let quotas: [JSON] = limits.prefix(20).flatMap { limit -> [JSON] in
            let period = (limit["period"] as? String)?.lowercased() ?? ""
            let hours = unsigned(limit["hours"]) ?? unsigned(limit["days"]).map { $0 * 24 }
            let label: String
            if period == "account" { label = quotaLabel(limit["accountWindow"] as? String ?? "") ?? "account" }
            else if ["week", "weekly"].contains(period) || hours == 168 { label = "7d" }
            else if hours == 5 { label = "5h" }
            else if ["month", "monthly"].contains(period) { label = "month" }
            else if ["lifetime", "total", "alltime"].contains(period) { label = "lifetime" }
            else { label = "period" }
            var common: JSON = ["label": label]
            if (limit["resetUnknown"] as? Bool) != true, let reset = timestamp(limit["reset"]) { common["resetAt"] = reset }
            if let hours, hours > 0, hours <= 87600 { common["windowHours"] = hours }
            return [("tokenLimit", "tokensLeft", "tokens"), ("costLimit", "costLeft", "USD")].compactMap { cap, left, unit in
                guard let max = unsigned(limit[cap]), max > 0 else { return nil }
                var item = common
                item["unit"] = unit
                item["limit"] = max
                if let remaining = number(limit[left]) {
                    item["remaining"] = remaining
                    item["usedPercent"] = percent(100 - remaining / max * 100)
                }
                return item
            }
        }
        guard !quotas.isEmpty else { return nil }
        return ["kind": "magpie", "status": "available", "scope": "gateway-key", "checkedAt": now(), "quotas": quotas]
    }
}
