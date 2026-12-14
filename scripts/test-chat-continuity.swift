import Foundation
@MainActor final class DeckWorkWindow {
    static var expiry: (@MainActor @Sendable () -> Void)?
    static func begin(id: String, title: String, subtitle: String,
                      keepsChatRequest:Bool = false, continued:Bool = true,
                      onLeaseLost: (@MainActor @Sendable () -> Void)? = nil,
                      onExpire: @escaping @MainActor @Sendable ()->Void) -> DeckWorkWindow {
        precondition(keepsChatRequest)
        expiry = onExpire
        return DeckWorkWindow()
    }
    func finish(success:Bool) {}
    func progress(completedUnits:Int64,totalUnits:Int64) {}
}
@main struct Tests {
    @MainActor static func main() async throws {
        let dir = URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true).appending(path:"terminal-replay",directoryHint:.isDirectory)
        let b = DeckChatContinuity(storageDirectory:dir)
        let id=UUID().uuidString
        precondition(b.begin(id:id){})
        b.record(["type":"response","status":200,"contentType":"text/event-stream","secret":"never-store-this"],for:id)
        for _ in 0..<70 { b.record(["type":"data","data":"YQo="],for:id) }
        b.record(["type":"end"],for:id)
        let archive = dir.appending(path:id+".json")
        let enc = try String(contentsOf:archive,encoding:.utf8)
        precondition(enc.contains("YQo=") && !enc.contains("never-store-this"))
        let second = DeckChatContinuity(storageDirectory:dir)
        precondition(!second.begin(id:id){})
        let part=second.poll(id:id,cursor:0)
        precondition(part["state"] as? String=="pending" && part["cursor"] as? Int==64)
        let final=second.poll(id:id,cursor:64)
        precondition(final["state"] as? String=="done" && final["cursor"] as? Int==72)
        second.ack(id:id)
        precondition(!FileManager.default.fileExists(atPath:archive.path))
        let errorId=UUID().uuidString
        precondition(b.begin(id:errorId){})
        b.record(["type":"response","status":400,"contentType":"application/json"],for:errorId)
        b.record(["type":"data","data":"PRIVATE-ECHO"],for:errorId)
        b.record(["type":"end"],for:errorId)
        let errorFile=dir.appending(path:errorId+".json")
        precondition(!(try! String(contentsOf:errorFile,encoding:.utf8)).contains("PRIVATE-ECHO"))
        try FileManager.default.setAttributes([.modificationDate:Date(timeIntervalSinceNow:-900)],ofItemAtPath:errorFile.path)
        let third=DeckChatContinuity(storageDirectory:dir)
        precondition(third.poll(id:errorId,cursor:0)["state"] as? String=="missing")
        let active=UUID().uuidString
        precondition(b.begin(id:active){})
        b.record(["type":"response","status":200],for:active)
        precondition(third.poll(id:active,cursor:0)["state"] as? String=="missing")
        var cancelled = 0
        let expiring = UUID().uuidString
        precondition(b.begin(id:expiring){ cancelled += 1 })
        precondition(!b.begin(id:expiring.lowercased()){ fatalError() })
        b.ack(id:expiring) // ACK cannot discard an active job.
        DeckWorkWindow.expiry?()
        DeckWorkWindow.expiry?()
        precondition(cancelled == 1)
        let afterExpiry = b.poll(id:expiring,cursor:0)
        precondition(afterExpiry["state"] as? String == "done")
        precondition((afterExpiry["events"] as! [[String:Any]]).last?["message"] as? String == "chat-background-interrupted")
        precondition(third.poll(id:expiring,cursor:0)["state"] as? String == "missing")
        let oversized = UUID().uuidString
        precondition(b.begin(id:oversized){ cancelled += 1 })
        b.record(["type":"response","status":200],for:oversized)
        b.record(["type":"data","data":String(repeating:"X",count:200_000)],for:oversized)
        precondition(cancelled == 2 && b.poll(id:oversized,cursor:0)["state"] as? String == "done")
        let suite = "stream-cancel-diagnostics-" + UUID().uuidString
        let defaults = UserDefaults(suiteName:suite)!
        defer {defaults.removePersistentDomain(forName:suite)}
        let diagnostics = DeckDiagnostics(defaults:defaults,directory:nil)
        diagnostics.setEnabled(true)
        let trace = diagnostics.begin(.api,.chat,method:.POST)!
        let tall = UUID().uuidString
        precondition(b.begin(id:tall){ cancelled += 1 })
        b.setDiagnosticTrace(trace,id:tall)
        b.record(["type":"response","status":200],for:tall)
        let chunk = String(repeating:"private-body-not-for-log",count:4800)
        for _ in 0..<90 { b.record(["type":"data","data":chunk],for:tall) }
        precondition(cancelled == 3)
        let stops=diagnostics.status().entries.filter {$0.event == .streamStopped}
        precondition(stops.count == 1 && stops[0].span == trace.id && stops[0].detail == .replayJobByteLimit)
        precondition((stops[0].bytes ?? 0) > 7 * 1024 * 1024 && (stops[0].frames ?? 0) > 40)
        trace.note(.cancelled,code:-999,bytes:42,frames:2,lastDataAgoMs:100)
        let report = diagnostics.report(version:"0.2.0",build:"55",os:"27.2")!
        precondition(report.contains("detail=replayJobByteLimit") && report.contains("frames=2 lastDataAgoMs=100"))
        precondition(!report.contains("private-body-not-for-log") && !report.contains(tall))
        b.ack(id:tall)
        print("PASS correlated replay limit and transport cancellation counters are redacted")
        print("PASS terminal replay: recover across instance restart, exclude raw errors, cursor offsets, ACK delete, TTL, no active disk snapshot")

        // The request's live reader keeps catching up while raw SSE exceeds
        // the original per-job (and global) byte budgets several times.
        let rolling=DeckChatContinuity(storageDirectory:dir)
        let windowID=UUID().uuidString
        var healthyCancelled=false
        precondition(rolling.begin(id:windowID){healthyCancelled=true})
        rolling.setDiagnosticTrace(diagnostics.begin(.api,.chat,method:.POST),id:windowID)
        rolling.record(["type":"response","status":200,"contentType":"text/event-stream"],for:windowID)
        let headers=rolling.poll(id:windowID,cursor:0)
        precondition(headers["cursor"] as? Int==1)
        precondition((headers["events"] as! [[String:Any]]).first?["status"] as? Int==200)
        // Never trust a cursor beyond anything already delivered.
        precondition(rolling.poll(id:windowID,cursor:2)["state"] as? String=="missing")
        let payload=String(repeating:"A",count:100_000)
        var cursor=1
        for index in 0..<260 {
            let chunk=String(index)+":"+payload
            rolling.record(["type":"data","data":chunk],for:windowID)
            let received=rolling.poll(id:windowID,cursor:cursor)
            let rows=received["events"] as! [[String:Any]]
            precondition(received["state"] as? String=="pending" && rows.count==1 && rows[0]["data"] as? String==chunk)
            cursor+=1
            precondition(received["cursor"] as? Int==cursor)
            if index==180 {
                let cold=rolling.poll(id:windowID,cursor:0)
                precondition(cold["state"] as? String=="gap" && cold["cursor"] as? Int==0)
                precondition((cold["events"] as! [[String:Any]]).isEmpty)
                precondition(!rolling.ack(id:windowID))
            }
        }
        precondition(!healthyCancelled && diagnostics.status().entries.filter {$0.event == .replayCompacted}.count>=3)
        rolling.record(["type":"end"],for:windowID)
        let done=rolling.poll(id:windowID,cursor:cursor)
        precondition(done["state"] as? String=="done" && done["cursor"] as? Int==cursor+1)
        let diskReplay=DeckChatContinuity(storageDirectory:dir)
        precondition(diskReplay.poll(id:windowID,cursor:0)["state"] as? String=="gap")
        let diskDone=diskReplay.poll(id:windowID,cursor:cursor)
        precondition((diskDone["events"] as! [[String:Any]]).first?["type"] as? String=="end")
        precondition(diskDone["cursor"] as? Int==cursor+1)
        precondition(diskReplay.ack(id:windowID))
        print("PASS 26 MB consumed without cancellation, stale-reader gap, absolute cursors and terminal replay")

        // A transient document goes away while a process-owned I/O task awaits.
        // A reattached document polls the very same journal and cannot duplicate it.
        let transport = DeckDurableChat(journal: b)
        let running = UUID().uuidString
        var releaseTransport: CheckedContinuation<Void, Never>?
        precondition(transport.start(id: running, title: "Chat", subtitle: "Generating") { gen in
            precondition(transport.isCurrent(id: running, generation: gen))
            b.record(["type":"response","status":200], for: running)
            await withCheckedContinuation { releaseTransport = $0 }
            precondition(transport.isCurrent(id: running, generation: gen))
            b.record(["type":"data","data":"Yg=="], for: running)
            b.record(["type":"end"], for: running)
        })
        while releaseTransport == nil { await Task.yield() }
        precondition(transport.count == 1)
        precondition(!transport.start(id: running.lowercased(), title: "Chat", subtitle: "Duplicate") { _ in fatalError() })
        precondition((transport.journal.poll(id:running,cursor:0)["events"] as! [[String:Any]]).count == 1)
        releaseTransport?.resume()
        while transport.count != 0 { await Task.yield() }
        let reattached = transport.journal.poll(id:running,cursor:1)
        precondition(reattached["state"] as? String == "done")
        precondition((reattached["events"] as! [[String:Any]]).map { $0["type"] as! String } == ["data","end"])

        // Explicit stop runs in a new caller, but cancels the same transport.
        let stopId = UUID().uuidString
        var sawCancellation = false
        var begun = false
        precondition(transport.start(id: stopId, title: "Chat", subtitle: "Generating") { _ in
            begun = true
            do { try await Task.sleep(for: .seconds(30)) } catch { sawCancellation = Task.isCancelled }
        })
        while !begun { await Task.yield() }
        transport.stop(id: stopId, message: "Manual stop.")
        while !sawCancellation { await Task.yield() }
        precondition(transport.count == 0)
        precondition((transport.journal.poll(id:stopId,cursor:0)["events"] as! [[String:Any]]).last?["message"] as? String == "Manual stop.")
        print("PASS process-owned transport survives document handoff, rejects duplicate submission, replays, and honors explicit stop")
    }
}
