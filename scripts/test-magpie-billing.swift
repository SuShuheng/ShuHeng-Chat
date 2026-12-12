import Foundation

@main struct Test {
    static func main() throws {
        typealias B = DeckMagpieBillingPayload
        precondition(B.options(["period":"today"])?.1 == 0)
        for (version, ok) in [("v0.1.5988",true),("0.1.6343",true),("0.1.6344",false),("0.1.5987",false),("dev",false)] {
            precondition(B.reviewedGateway(["version":version,"readOnly":false,"usage":B.JSON(),"limits":[Any]()]) == ok)
        }
        for offset: Any in [true, 5, -25, 1000, "25", NSNull()] {
            precondition(B.options(["period":"today","offset":offset]) == nil)
        }
        precondition(B.scoped(["limited":true,"heldTo":["budget"]]))
        precondition(B.scoped(["limited":false,"heldTo":["models","accounts"]]))
        for bad: B.JSON in [["limited":false],["limited":false,"heldTo":["budget"]],
            ["full":true,"limited":true,"heldTo":["budget"]],["limited":false,"heldTo":["unknown"]],
            ["limited":1,"heldTo":["budget"]],["limited":true,"heldTo":["budget","budget"]]] {
            precondition(!B.scoped(bad))
        }
        let payload: B.JSON = ["limited":true,"heldTo":["budget"],
                               "limits":[["tokenLimit":100,"tokensLeft":80,"period":"day"]],
                               "issuerLimits":[["tokenLimit":900,"tokensLeft":120,"period":"day"]]]
        let quotas = B.quotas(payload, model:nil)
        precondition(quotas.count == 1 && quotas[0]["limit"] as? Double == 100)
        precondition(B.gatewayPeriod("7d") == "week" && B.gatewayPeriod("30d") == "month")
        var week: B.JSON = ["calls":9,"input":12,"output":3,"cache_read":5,"cache_write":0,
                            "unpriced":2,"cost":0.012,"secret":"NOT_ALLOWED"]
        var proof: B.JSON = ["version":"0.1.6343","readOnly":false,"usage":["week":week],"limits":[Any](),"name":"PRIVATE"]
        let summary = B.summary(proof, period:"7d", quotas:[])
        precondition(summary["status"] as? String == "available")
        precondition((summary["rows"] as? [B.JSON])?.isEmpty == true)
        let safeSummary = summary["summary"] as! B.JSON
        precondition(safeSummary["calls"] as? Int == 9 && safeSummary["costUsd"] as? Double == 0.012)
        precondition(safeSummary["cacheRead"] as? Int == 5 && safeSummary["secret"] == nil && summary["name"] == nil)
        proof["version"] = "0.1.6344"
        precondition(!B.reviewedGateway(proof))
        precondition(B.summary(proof, period:"7d", quotas:[])["status"] as? String == "available")
        week["unpriced"] = 9
        proof["usage"] = ["week":week]
        precondition((B.summary(proof, period:"7d", quotas:[])["summary"] as? B.JSON)?["costUsd"] == nil)
        precondition(B.summary(proof, period:"30d", quotas:[])["reason"] as? String == "unscoped")
        let row: B.JSON = ["t":"2026-12-11T09:53:35.123456Z","model":"codex/gpt-5.4",
                           "in":250,"out":36,"cache_read":70,"cache_write":0,"status":200,
                           "cost":0.012,"priced":true,"callerKeyId":"one","agent":"INTERNAL_AGENT",
                           "providerAccount":"MAIL","archive":"https://private","rid":"REQ","err":"SECRET"]
        var hidden = row
        hidden["priced"] = false
        hidden["cache_unknown"] = true
        hidden["status"] = 0
        hidden["in"] = true
        var invalid = row
        invalid["model"] = "https://private.example"
        let page: B.JSON = ["period":"today","offset":0,"total":3,"rows":[row,hidden,invalid],
                            "callerKeys":[["callerKeyId":"one","name":"PRIVATE"]]]
        precondition((B.unavailable("forbidden",quotas:quotas)["quotas"] as? [[String:Any]])?.isEmpty == true)
        precondition((B.unavailable("unscoped",quotas:quotas)["quotas"] as? [[String:Any]])?.isEmpty == true)
        var correctPeriod = page
        correctPeriod["period"] = "week"
        precondition(B.page(correctPeriod,period:"7d",offset:0,quotas:[])["status"] as? String == "available")
        precondition(B.page(correctPeriod,period:"30d",offset:0,quotas:[])["status"] as? String == "unavailable")
        let value = B.page(page, period:"today", offset:0, quotas:quotas)
        let rows = value["rows"] as! [B.JSON]
        precondition(rows.count == 2 && value["partial"] as? Bool == true)
        precondition(Set(rows[0].keys) == ["day","model","input","output","cacheRead","cacheWrite","costUsd","status"])
        precondition(Set(rows[1].keys) == ["day","model","output"])
        precondition(rows[0]["costUsd"] as? Double == 0.012)
        var conflict = row; conflict["callerKeyId"] = "other"
        precondition(B.page(["period":"today","offset":0,"total":2,"rows":[row,conflict]], period:"today", offset:0, quotas:quotas)["reason"] as? String == "unscoped")
        precondition(B.page(["period":"today","offset":2,"total":2,"rows":[]],period:"today",offset:25,quotas:quotas)["status"] as? String == "available")
        for (offset, more) in [(0,true),(975,false)] {
            let input: B.JSON = ["period":"today","offset":offset,"total":1025,"rows":Array(repeating:row,count:25)]
            let result = B.page(input,period:"today",offset:offset,quotas:quotas)
            precondition(result["hasMore"] as? Bool == more)
            precondition(result["nextOffset"] as? Int == (more ? offset + 25 : nil))
            precondition(result["partial"] as? Bool == !more)
        }
        print("PASS iOS Magpie billing payload: scope, issuer exclusion, redaction, ownership, cache/cost, pagination")
    }
}
