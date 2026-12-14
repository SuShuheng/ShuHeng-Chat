import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

@main struct Tests {
    static func main() async throws {
        let name="diagnostics-test-"+UUID().uuidString
        let prefs=UserDefaults(suiteName:name)!
        let folder=FileManager.default.temporaryDirectory.appendingPathComponent(name)
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:false)
        defer {
            prefs.removePersistentDomain(forName:name)
            try? FileManager.default.removeItem(at:folder)
        }
        let log=DeckDiagnostics(defaults:prefs,directory:folder)
        log.record(.mineru,.parseFailed,status:403)
        precondition(!log.status().enabled && log.status().entries.isEmpty)
        precondition(try! FileManager.default.contentsOfDirectory(atPath:folder.path).isEmpty)
        log.setEnabled(true)
        log.record(.mineru,.submit,detail:.light,bytes:6_600_000)
        log.record(.mineru,.upload,detail:.uploadSignatureRejected,status:403,elapsedMs:912)
        log.record(.webview,.processTerminated,code:-1009)
        let entries=log.status().entries
        precondition(entries.count==4 && entries[1].event == .submit)
        precondition(entries[2].fields["status"] as? Int == 403)
        precondition(DeckDiagnostics.Detail(rawValue:"sk-private-token https://secret") == nil)
        let report=log.report(version:"0.1.8",build:"17",os:"27.2")!
        precondition(report.contains("mineru.upload detail=uploadSignatureRejected HTTP=403 elapsedMs=912"))
        precondition(report.contains("mineru.submit detail=light bytes=6600000"))
        precondition(report.contains("iOS/iPadOS 27.2"))
        precondition(!log.report(version:"sk-private-token",build:"https://private",os:"Cookie=private")!.contains("private"))
        log.setEnabled(false)
        log.record(.provider,.httpFailure,status:401)
        precondition(log.report(version:"0.1.8",build:"17",os:"27.2")==nil)
        let reopened=DeckDiagnostics(defaults:prefs,directory:folder)
        precondition(!reopened.status().enabled && reopened.status().entries.isEmpty)
        reopened.setEnabled(true)
        let persisted=reopened.status().entries
        precondition(persisted.count==5 && persisted[2].status==403 && !persisted.contains(where:{$0.status==401}))
        reopened.clear()
        precondition(reopened.status().enabled && reopened.status().entries.isEmpty)
        precondition(DeckDiagnostics(defaults:prefs,directory:folder).status().entries.isEmpty)
        let privateURL=URL(string:"https://example.invalid/SECRET_PATH?Signature=DO_NOT_LOG")!
        let ok=HTTPURLResponse(url:privateURL,statusCode:200,httpVersion:nil,headerFields:["Set-Cookie":"SECRET_COOKIE"])!
        let rejected=HTTPURLResponse(url:privateURL,statusCode:403,httpVersion:nil,headerFields:["X-Secret":"SECRET_HEADER"])!
        let wireLog=DeckDiagnostics(defaults:prefs,directory:folder)
        _=try await DeckDiagnostics.network(.chat,method:.POST,journal:wireLog) { (Data("SECRET_RESPONSE".utf8),ok) }
        _=try await DeckDiagnostics.network(.mineruStoragePut,method:.PUT,journal:wireLog) { (Data("SECRET_PDF".utf8),rejected) }
        do {
            let _: (Data,URLResponse)=try await DeckDiagnostics.network(.speechRecognition,method:.POST,journal:wireLog) {
                throw URLError(.timedOut,userInfo:["diagnostic":"SECRET_ERROR_TEXT"])
            }
            preconditionFailure("expected timeout")
        } catch { precondition((error as? URLError)?.code == .timedOut) }
        let wire=wireLog.status().entries
        precondition(wire.count==6)
        precondition(wire[0].span != nil && wire[0].span==wire[1].span && wire[0].span != wire[2].span)
        precondition(wire[1].event == .response && wire[1].status==200 && wire[1].method == .POST)
        precondition(wire[3].event == .httpFailure && wire[3].status==403 && wire[3].operation == .mineruStoragePut)
        precondition(wire[5].event == .transportFailure && wire[5].code==URLError.timedOut.rawValue)
        let wireReport=wireLog.report(version:"0.1.8",build:"17",os:"27.2")!
        precondition(wireReport.contains("op=mineruStoragePut method=PUT trace="))
        precondition(!wireReport.contains("SECRET") && !wireReport.contains("https://") && !wireReport.contains("DO_NOT_LOG"))
        let budgetFolder=folder.appending(path:"byte-budget")
        try FileManager.default.createDirectory(at:budgetFolder,withIntermediateDirectories:false)
        let budgetLog=DeckDiagnostics(defaults:prefs,directory:budgetFolder)
        for i in 0..<8_000 {
            budgetLog.record(.api,.streamStopped,detail:.replayJobByteLimit,status:200,code:i,bytes:8_345_678,
                elapsedMs:439_701,operation:.chat,method:.POST,span:1234,frames:3456,lastDataAgoMs:123)
        }
        let snapshot=budgetLog.status()
        precondition(snapshot.entries.count>300 && snapshot.entries.count<8_000)
        precondition(snapshot.entries[0].code!>0 && snapshot.entries.last?.code==7_999)
        precondition(snapshot.storedBytes <= 1_000_000 && snapshot.maxBytes==1_000_000)
        let file=budgetFolder.appending(path:"shuheng-diagnostics-v2.jsonl")
        let diskBytes=try Data(contentsOf:file).count
        precondition(diskBytes == snapshot.storedBytes)
        let reloaded=DeckDiagnostics(defaults:prefs,directory:budgetFolder)
        precondition(reloaded.status().entries==snapshot.entries)
        precondition(budgetLog.status(knownRevision:snapshot.revision).unchanged)
        precondition(budgetLog.status(knownRevision:snapshot.revision).entries.isEmpty)
        let exported=budgetLog.report(version:"0.2.0",build:"55",os:"27.2")!
        precondition(exported.utf8.count<=1_000_000 && exported.contains("code=7999"))
        let migration=folder.appending(path:"migration")
        try FileManager.default.createDirectory(at:migration,withIntermediateDirectories:false)
        let legacy=migration.appending(path:"shuheng-diagnostics-v1.json")
        let initial=Array(snapshot.entries.suffix(2))
        try JSONEncoder().encode(initial).write(to:legacy)
        let migrated=DeckDiagnostics(defaults:prefs,directory:migration)
        precondition(migrated.status().entries==initial && !FileManager.default.fileExists(atPath:legacy.path))
        let migratedFile=migration.appending(path:"shuheng-diagnostics-v2.jsonl")
        let handle=try FileHandle(forWritingTo:migratedFile)
        _=try handle.seekToEnd(); try handle.write(contentsOf:Data("{truncated".utf8)); try handle.close()
        let afterCrash=DeckDiagnostics(defaults:prefs,directory:migration)
        afterCrash.record(.feature,.replayFailed,detail:.replayMissing,operation:.chat)
        let afterRecover=DeckDiagnostics(defaults:prefs,directory:migration)
        precondition(afterRecover.status().entries.count==3 && afterRecover.status().entries.last?.detail == .replayMissing)
        afterCrash.clear()
        precondition(!FileManager.default.fileExists(atPath:migratedFile.path))
        print("PASS 1 MB byte retention, >300 events, reload/migration, torn-tail recovery, conditional bridge snapshots and bounded export")
        print("PASS typed API trace start, success, HTTP rejection and timeout with redacted URL, headers, payload and error")
        print("PASS diagnostics off by default, bounded persistence, sanitized report, no recording when off, and clear")
    }
}
