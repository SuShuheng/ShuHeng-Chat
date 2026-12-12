import Foundation
@main enum BudgetTests {
    static func parse(_ text: String) throws -> Any { try JSONSerialization.jsonObject(with: Data(text.utf8)) }
    static func main() throws {
        let wallet = try parse("""
        {"is_available":true,"balance_infos":[
         {"currency":"CNY","total_balance":"6.45","granted_balance":"1.25","topped_up_balance":"5.20"},
         {"currency":"USD","total_balance":"0.00","granted_balance":false},
         {"currency":"bad","total_balance":"123"},{"currency":"CNY","total_balance":"222"}],"user":"private@example.com"}
        """)
        let walletResult = DeckBudgetPayload.deepSeek(wallet)!
        let balances = walletResult["balances"] as! [[String:Any]]
        assert(balances.count == 2 && balances[0]["total"] as? Double == 6.45 && balances[0]["granted"] as? Double == 1.25)
        assert(balances[1]["total"] as? Double == 0 && balances[1]["granted"] == nil && walletResult["user"] == nil)
        let cards = try parse("""
        {"object":"list","data":[
        {"provider":"codex","kind":"subscription","user":"old@example.com","lastServedAt":"2026-11-01T00:00:00Z","windows":[{"name":"5 hours","remaining":10}]},
        {"provider":"codex","kind":"subscription","user":"recent@example.com","lastServedAt":"2026-11-05T11:00:00Z",
        "asOf":"2026-11-05T12:00:00Z","windows":[{"name":"5 hours","remaining":75,"resetsAt":"2099-11-05T23:00:00.111Z"},{"name":"7 days","used":12},{"name":"Month","unlimited":true}]},
        {"provider":"deepseek","kind":"balance","balance":"¥6.45 · USD 1,200.00 left","balanceSplit":[{"label":"Granted","text":"CNY 1.25"},{"label":"Topped up","text":"$1,200.00"}]},
        {"provider":"opencode-go","kind":"plan","windows":[{"name":"Month","used":1},{"name":"7 days","used":5},{"name":"5 hours","used":31}]}
        ]}
        """)
        let codex = DeckBudgetPayload.magpie(cards, modelID:"codex/gpt-test")!
        let windows = codex["quotas"] as! [[String:Any]]
        assert(windows.count == 2 && windows[0]["label"] as? String == "5h" && windows[0]["usedPercent"] as? Double == 25)
        assert(windows[0]["resetAt"] as? Double != nil && windows[1]["label"] as? String == "7d" && codex["stale"] as? Bool == true)
        assert(!String(describing: codex).contains("@"))
        assert(DeckBudgetPayload.magpie(cards, modelID:"unknown/test") == nil)
        assert(DeckBudgetPayload.magpie(cards, modelID:nil) == nil)
        let deepSeek = DeckBudgetPayload.magpie(cards, modelID:"deepseek-ai/deepseek-flash")!
        let relayBalances = deepSeek["balances"] as! [[String:Any]]
        assert(relayBalances[0]["granted"] as? Double == 1.25 && relayBalances[1]["toppedUp"] as? Double == 1200)
        let go = DeckBudgetPayload.magpie(cards, modelID:"opencode-go/deepseek-v4-pro")!
        assert((go["quotas"] as! [[String:Any]]).count == 3)
        let keyLimit = try parse("""
        {"limited":true,"key":"must-not-expose","limits":[
          {"period":"hours","hours":5,"reset":"2099-11-05T23:00:00Z","tokenLimit":50000,"tokensLeft":31000,"costLimit":5,"costLeft":3.75},
          {"period":"week","tokenLimit":500000,"tokensLeft":400000},
          {"period":"account","accountWindow":"5 hours","costLimit":10,"reset":"0001-01-01T00:00:00Z","resetUnknown":true}]}
        """)
        let limited = DeckBudgetPayload.magpieKeyLimit(keyLimit)!
        assert(limited["scope"] as? String == "gateway-key" && limited["key"] == nil)
        let limits = limited["quotas"] as! [[String:Any]]
        assert(limits.count == 4 && limits[0]["unit"] as? String == "tokens" && limits[0]["usedPercent"] as? Double == 38)
        assert(limits[1]["unit"] as? String == "USD" && limits[1]["usedPercent"] as? Double == 25)
        assert(limits[2]["label"] as? String == "week" && limits[3]["resetAt"] == nil && limits[3]["usedPercent"] == nil)
        assert(DeckBudgetPayload.magpieKeyLimit(["limited":false]) == nil)
        assert(DeckBudgetPayload.deepSeek(["balance_infos":[["currency":"USD","total_balance":true]]]) == nil)
        let scoped = try parse("""
        {"limited":true,"limits":[{"period":"day","costLimit":1,"costLeft":0.5,"models":["openai/*"]},
        {"period":"days","days":4,"tokenLimit":1000,"tokensLeft":500,"models":["anthropic/test"]}]}
        """) as! [String: Any]
        assert(!DeckBudgetPayload.canShowUpstream(scoped, modelID:"openai/test"))
        assert(DeckBudgetPayload.canShowUpstream(scoped, modelID:"deepseek/test"))
        assert(!DeckBudgetPayload.canShowUpstream(scoped, modelID:"group/fallback"))
        assert(DeckBudgetPayload.magpieKeyLimit(scoped, modelID:"group/fallback") == nil)
        let modelLimit = DeckBudgetPayload.magpieKeyLimit(scoped, modelID:"anthropic/test")!["quotas"] as! [[String:Any]]
        assert(modelLimit.count == 1 && modelLimit[0]["label"] as? String == "days" && modelLimit[0]["windowDays"] as? Double == 4)
        assert(DeckBudgetPayload.canShowUpstream(["limited":false], modelID:"openai/test"))
        assert(!DeckBudgetPayload.canShowUpstream(["limited":0], modelID:"openai/test"))
        let issued = try parse("""
        {"limited":false,"issuerLimits":[{"period":"month","costLimit":30,"costLeft":29.83}]}
        """) as! [String:Any]
        assert(!DeckBudgetPayload.canShowUpstream(issued, modelID:"codex/test"))
        assert((DeckBudgetPayload.magpieKeyLimit(issued,modelID:"codex/test")?["quotas"] as? [[String:Any]])?.count == 1)
        assert(!DeckBudgetPayload.canShowUpstream(["limited":false,"held":0], modelID:"openai/test"))
        for invalidScope: Any in [["openai/*\\n"],["openai/*",""],NSNull()] {
            let invalid: [String:Any] = ["limited":true,"limits":[["period":"day","costLimit":5,"models":invalidScope]]]
            assert(DeckBudgetPayload.magpieKeyLimit(invalid, modelID:"openai/test") == nil)
            assert(!DeckBudgetPayload.canShowUpstream(invalid, modelID:"openai/test"))
        }
        let row: [String:Any] = ["period":"day","costLimit":9,"costLeft":2,"models":["openai/*"]]
        for size in [21,256,257] {
            let many: [String:Any] = ["limited":true,"limits":Array(repeating:row,count:size)]
            assert(DeckBudgetPayload.canShowUpstream(many,modelID:"deepseek/test") == (size <= 256))
            assert((DeckBudgetPayload.magpieKeyLimit(many,modelID:"openai/test") != nil) == (size <= 256))
        }
        print("PASS DeepSeek balances & Magpie provider/key quota payloads, including private-field omission and no fabricated usage")
    }
}
