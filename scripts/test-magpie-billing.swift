import Foundation

@main struct Test {
    static func main() throws {
        typealias B = DeckMagpieBillingPayload
        precondition(B.options(["period":"today"])?.1 == 0)
        for period in ["all","2024-02-29..2024-02-29","2026-10-01..2026-11-30"] {
            precondition(B.options(["period":period])?.0 == period)
            let empty: B.JSON = ["period":period,"offset":0,"total":0,"rows":[B.JSON]()]
            precondition(B.page(empty,period:period,offset:0,quotas:[])["status"] as? String == "available")
            precondition(B.page(empty,period:"30d",offset:0,quotas:[])["status"] as? String != "available")
        }
        for period in ["2026-02-29..2026-03-01","2026-11-30..2026-10-01","2026-11-01..2026-11-30&callerKey=other"] {
            precondition(B.options(["period":period]) == nil)
        }
        for (version, ok) in [("0.1.5559",false),("0.1.5560",true),("v0.1.5560",true),("v0.1.5561",false),("v0.1.5988",true),("0.1.6343",true),("0.1.6344",false),("0.1.5987",false),("dev",false)] {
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
        let legacy: B.JSON = ["version":"v0.1.5560", "usage":["week":B.JSON(),"month":B.JSON()]]
        let named: B.JSON = ["version":"v0.1.6343","usage":["week":["calls":0],"month":["calls":0]]]
        precondition(B.gatewayPeriod("7d",identity:legacy) == "7d" && B.gatewayPeriod("30d",identity:legacy) == "30d")
        precondition(B.gatewayPeriod("7d",identity:named) == "week" && B.gatewayPeriod("30d",identity:named) == "month")
        precondition(B.gatewayPeriod("7d",identity:["usage":["7d":["calls":0],"week":["calls":1]]]) == "7d")
        precondition(B.gatewayPeriod("7d",identity:["usage":["7d":B.JSON(),"week":["calls":1]]]) == "week")
        precondition(B.gatewayPeriod("today",identity:legacy) == "today")
        var week: B.JSON = ["calls":9,"input":12,"output":3,"cache_read":5,"cache_write":0,
                            "unpriced":2,"cost":0.012,"secret":"NOT_ALLOWED"]
        var proof: B.JSON = ["version":"0.1.6343","readOnly":false,"usage":["week":week],"limits":[Any](),"name":"PRIVATE"]
        let summary = B.summary(proof, period:"7d", quotas:[])
        precondition(summary["status"] as? String == "available")
        precondition((summary["rows"] as? [B.JSON])?.isEmpty == true)
        let safeSummary = summary["summary"] as! B.JSON
        precondition(safeSummary["calls"] as? Int == 9 && safeSummary["costUsd"] as? Double == 0.012)
        precondition(safeSummary["cacheRead"] as? Int == 5 && safeSummary["secret"] == nil && summary["name"] == nil)
        let zero: B.JSON = ["calls":0,"input":0,"output":0,"unpriced":0,"cost":0]
        let numericProof: B.JSON = ["version":"v0.1.5560","readOnly":false,"usage":["7d":week,"30d":zero,"month":week],"limits":[Any]()]
        let noCap: B.JSON = ["limited":false,"full":true]
        let allWindows: B.JSON = ["version":"v0.1.5560","readOnly":false,
                                    "usage":["today":zero,"7d":week,"30d":zero],"limits":[Any]()]
        precondition(B.fallback(allWindows,limit:noCap,period:"all",quotas:[])["reason"] as? String == "unrestricted")
        for other in [["limited":false], ["limited":false,"full":false], ["limited":false,"full":true,"expires":"future"],
                      ["limited":false,"full":true,"issuerLimits":[["cap":10]]]] as [B.JSON] {
            precondition(B.fallback(allWindows,limit:other,period:"all",quotas:[])["reason"] as? String == "no-ledger")
        }
        var readOnly = allWindows
        readOnly["readOnly"] = true
        precondition(B.fallback(readOnly,limit:noCap,period:"all",quotas:[])["reason"] as? String == "no-ledger")
        precondition(B.fallback(allWindows,limit:noCap,period:"7d",quotas:[])["status"] as? String == "available")
        var summaryAll = allWindows
        summaryAll["usage"] = ["today":zero,"7d":week,"30d":zero,"all":week]
        precondition(B.fallback(summaryAll,limit:noCap,period:"all",quotas:[])["reason"] as? String == "unrestricted")
        precondition(B.fallback(summaryAll,limit:["limited":false],period:"all",quotas:[])["status"] as? String == "available")
        var malformedAll = allWindows
        malformedAll["usage"] = ["today":zero,"7d":week,"30d":zero,"all":["calls":-1]]
        precondition(B.fallback(malformedAll,limit:noCap,period:"all",quotas:[])["reason"] as? String == "unscoped")
        precondition(B.fallback(summaryAll,limit:noCap,period:"2026-12-07..2026-12-12",quotas:[])["reason"] as? String == "unscoped")
        precondition(B.fallback(numericProof,limit:noCap,period:"all",quotas:[])["reason"] as? String == "unscoped")
        precondition(B.fallback(allWindows,limit:["limited":false,"heldTo":["models"]],period:"all",quotas:[])["reason"] as? String == "unscoped")
        precondition((B.summary(numericProof,period:"7d",quotas:[])["summary"] as? B.JSON)?["calls"] as? Int == 9)
        precondition((B.summary(numericProof,period:"30d",quotas:[])["summary"] as? B.JSON)?["calls"] as? Int == 0)
        var malformedPreferred = proof
        malformedPreferred["usage"] = ["7d":B.JSON(),"week":week]
        precondition((B.summary(malformedPreferred,period:"7d",quotas:[])["summary"] as? B.JSON)?["calls"] as? Int == 9)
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
        precondition(B.page(correctPeriod,period:"7d",offset:0,quotas:[],wirePeriod:"week")["status"] as? String == "available")
        precondition(B.page(correctPeriod,period:"30d",offset:0,quotas:[])["status"] as? String == "unavailable")
        for period in ["7d","30d"] {
            let empty: B.JSON = ["period":period,"offset":0,"total":0,"rows":[B.JSON](),"callerKeys":[B.JSON]()]
            precondition(B.page(empty,period:period,offset:0,quotas:[])["status"] as? String == "available")
        }
        correctPeriod["period"] = "30d"
        precondition(B.page(correctPeriod,period:"7d",offset:0,quotas:[],wirePeriod:"7d")["status"] as? String == "unavailable")
        precondition(B.page(correctPeriod,period:"30d",offset:0,quotas:[],wirePeriod:"30d")["status"] as? String == "available")
        let missingRows: B.JSON = ["period":"7d","offset":0,"total":0]
        precondition(B.page(missingRows,period:"7d",offset:0,quotas:[])["status"] as? String == "unavailable")
        var nullRows=missingRows; nullRows["rows"]=NSNull()
        precondition(B.page(nullRows,period:"7d",offset:0,quotas:[])["status"] as? String == "available")
        let value = B.page(page, period:"today", offset:0, quotas:quotas)
        let rows = value["rows"] as! [B.JSON]
        precondition(rows.count == 2 && value["partial"] as? Bool == true)
        precondition(Set(rows[0].keys) == ["day","model","input","output","cacheRead","cacheWrite","costUsd","status"])
        precondition(Set(rows[1].keys) == ["day","model","output"])
        precondition(rows[0]["costUsd"] as? Double == 0.012)
        var conflict = row; conflict["callerKeyId"] = "other"
        precondition(B.page(["period":"today","offset":0,"total":2,"rows":[row,conflict]], period:"today", offset:0, quotas:quotas)["reason"] as? String == "unscoped")
        precondition(B.page(["period":"today","offset":2,"total":2,"rows":[]],period:"today",offset:25,quotas:[])["status"] as? String == "unavailable")
        for (requested,count) in [(500,500),(100,100)] {
            let input: B.JSON = ["period":"today","offset":0,"total":1025,"rows":Array(repeating:row,count:count)]
            let result = B.page(input,period:"today",offset:0,quotas:[],requestedLimit:requested)
            precondition(result["hasMore"] as? Bool == true && result["nextOffset"] == nil)
            precondition(result["partial"] as? Bool == true)
        }
        // Exact /limit proof is required before the composer requests /me.
        assert(DeckMagpieBillingPayload.fullCallerCandidate(["limited":false,"full":true,"key":"credential-name"]))
        assert(!DeckMagpieBillingPayload.fullCallerCandidate(["limited":false]))
        assert(!DeckMagpieBillingPayload.fullCallerCandidate(["limited":0,"full":1]))
        assert(!DeckMagpieBillingPayload.fullCallerCandidate(["limited":true,"full":true]))
        assert(!DeckMagpieBillingPayload.fullCallerCandidate(["limited":false,"full":true,"heldTo":["models"]]))
        assert(!DeckMagpieBillingPayload.fullCallerCandidate(["limited":false,"full":true,"issuerLimits":[]]))
        assert(!DeckMagpieBillingPayload.fullCallerCandidate(["limited":false,"full":true,"expiresAt":"2027-01-01"]))
        print("PASS iOS Magpie billing payload: scope, issuer exclusion, redaction, ownership, cache/cost, bounded snapshots")
    }
}
