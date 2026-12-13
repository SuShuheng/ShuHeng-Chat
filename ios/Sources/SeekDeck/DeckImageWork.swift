import Foundation
import UIKit

/// A user-initiated image task may continue under its parent turn's live lease.
/// iOS can suspend or terminate the process after its bounded allowance expires.
@MainActor final class DeckImageWork {
    static let shared = DeckImageWork()
    private var tasks: [String: Task<Void, Never>] = [:]
    private var acceptedWhileRunning: [String:DeckMagpieImageMCP.Remote] = [:]
    private var volatileStops = Set<String>()
    private var retryNotBefore: [String:Date] = [:]
    private var savedJournal: DeckImageJournal?
    private let uncertainCodes: Set<String> = ["image-outcome-uncertain", "image-timeout", "image-network",
        "image-result-unavailable", "image-cancelled", "image-background-expired"]

    var isRunning: Bool { !tasks.isEmpty }

    private func journal() throws -> DeckImageJournal {
        if let savedJournal { return savedJournal }
        let j = try DeckImageJournal.defaultJournal()
        savedJournal = j
        return j
    }

    func start(id: String, input: [String: Any], connection: ModelConnection?,
               session: URLSession, title: String, subtitle: String,
               parentWindow: DeckWorkWindow? = nil) -> [String: Any] {
        guard DeckImageJournal.validID(id) else { return ["state": "failed", "code": "image-invalid"] }
        do {
            let journal = try journal()
            if volatileStops.contains(id) { return ["state":"unknown","code":"image-cancel-not-saved"] }
            if try journal.claimed(id) { return try journal.poll(id, active: tasks[id] != nil) }
            guard UIApplication.shared.applicationState == .active || parentWindow?.hasLease == true else {
                return ["state": "failed", "code": "image-not-active"]
            }
            guard !isRunning else { return ["state": "failed", "code": "image-busy"] }
            guard let connection, connection.kind == .magpie else {
                return ["state": "failed", "code": "image-not-configured"]
            }
            guard try journal.claim(id) else { return try journal.poll(id, active: tasks[id] != nil) }
            launch(id:id, journal:journal, title:title, subtitle:subtitle, continued:parentWindow == nil) {
                if input["backgroundRecovery"] as? Bool == true, let gateway = DeckMagpieImageMCP.Gateway(connection),
                   let (arguments,count) = try DeckMagpieImages.mcpArguments(input, connection:connection),
                   (try? await DeckMagpieImageMCP.list(gateway, session:session)) == true {
                    // Fallback is permitted only before attempting paid submission.
                    try Task.checkCancellation()
                    switch try await DeckMagpieImageMCP.submit(gateway, arguments:arguments, count:count, session:session) {
                    case .complete(let result): return result
                    case .pending(let remoteID):
                        try Task.checkCancellation()
                        let remote = DeckMagpieImageMCP.Remote(id:remoteID, binding:gateway.binding, count:count,
                            expires:Date().addingTimeInterval(3600))
                        self.acceptedWhileRunning[id] = remote
                        return try await Self.waitForRemote(remote, gateway:gateway, session:session) {
                            self.persistAccepted(id,remote:remote,journal:journal)
                        }
                    }
                }
                try Task.checkCancellation()
                return try await DeckMagpieImages.run(input, connection:connection, using:session)
            }
            return ["state": "pending"]
        } catch { return ["state": "unknown", "code": "image-outcome-uncertain"] }
    }

    private func launch(id:String, journal:DeckImageJournal, title:String? = nil, subtitle:String? = nil, continued:Bool = false,
                        operation:@escaping @MainActor () async throws -> [String:Any]) {
        let window = title.flatMap { title in subtitle.map {
            DeckWorkWindow.begin(id:UUID().uuidString, title:title, subtitle:$0, keepsChatRequest:true, continued:continued) {}
        }}
        window?.progress(completedUnits:1,totalUnits:3)
        tasks[id] = Task { [self] in
            var success = false
            defer {
                tasks.removeValue(forKey:id)
                window?.finish(success:success)
            }
            do {
                try Task.checkCancellation()
                let result = try await operation()
                try Task.checkCancellation()
                window?.progress(completedUnits:2,totalUnits:3)
                try journal.finish(id,result:result)
                retryNotBefore.removeValue(forKey:id)
                acceptedWhileRunning.removeValue(forKey:id)
                DeckDiagnostics.shared.record(.image,.finished)
                success = true
            } catch {
                if !Task.isCancelled {
                    let code = (error as? DeckMagpieImages.Failure)?.code ?? "image-outcome-uncertain"
                    DeckDiagnostics.shared.record(.image,.failed,detail:.init(rawValue:code),code:(error as? URLError)?.code.rawValue)
                    // Once accepted, a temporary permission or local storage
                    // problem cannot erase the only receipt for paid work.
                    if let remote = remoteReceipt(id,journal:journal), remote.expires > .now,
                       code == "image-auth" || error is CocoaError {
                        retryNotBefore[id] = Date().addingTimeInterval(30)
                    } else {
                        retryNotBefore.removeValue(forKey:id)
                        acceptedWhileRunning.removeValue(forKey:id)
                        try? journal.fail(id,code:code,uncertain:uncertainCodes.contains(code))
                    }
                }
            }
        }
    }

    private func persistAccepted(_ id:String, remote:DeckMagpieImageMCP.Remote, journal:DeckImageJournal) {
        guard journal.receipt(id)?.remoteID == nil else { return }
        try? journal.rememberRemote(id,remoteID:remote.id,binding:remote.binding,count:remote.count,expires:remote.expires)
    }

    private func remoteReceipt(_ id:String, journal:DeckImageJournal) -> DeckMagpieImageMCP.Remote? {
        guard let saved = journal.receipt(id), saved.phase == .pending else { return nil }
        if let value = acceptedWhileRunning[id] { return value }
        guard let remoteID = saved.remoteID, let binding = saved.remoteBinding, let count = saved.remoteCount,
              let expires = saved.remoteExpires else { return nil }
        return .init(id:remoteID,binding:binding,count:count,expires:expires)
    }

    private static func waitForRemote(_ remote:DeckMagpieImageMCP.Remote, gateway:DeckMagpieImageMCP.Gateway,
                                      session:URLSession, persist:() -> Void = {}) async throws -> [String:Any] {
        let retry: Set<String> = ["image-network","image-timeout","image-outcome-uncertain"]
        var failures = 0
        while remote.expires > .now {
            try Task.checkCancellation()
            persist()
            // The server is responsible for keeping the work alive. Avoid polling
            // from a sleeping app; on foreground the exact same job is queried.
            guard UIApplication.shared.applicationState == .active else {
                try await Task.sleep(for:.seconds(2))
                continue
            }
            do {
                switch try await DeckMagpieImageMCP.retrieve(gateway, remote:remote, session:session) {
                case .complete(let result): return result
                case .pending(let id):
                    guard id == remote.id else { throw DeckMagpieImages.Failure("image-result-unavailable") }
                    failures = 0
                }
            } catch let error as DeckMagpieImages.Failure where retry.contains(error.code) {
                failures = min(failures+1,4)
            }
            try Task.checkCancellation()
            try await Task.sleep(for:.seconds(failures == 0 ? 2 : 2 << failures))
        }
        throw DeckMagpieImages.Failure("image-result-unavailable")
    }

    func poll(id:String, connection:ModelConnection? = nil, session:URLSession? = nil) -> [String:Any] {
        guard DeckImageJournal.validID(id) else { return ["state": "failed", "code": "image-invalid"] }
        do {
            let j = try journal()
            if volatileStops.contains(id) { return ["state":"unknown","code":"image-cancel-not-saved"] }
            let local = try j.poll(id,active:tasks[id] != nil)
            if local["state"] as? String == "unknown", let remote = remoteReceipt(id,journal:j),
               remote.expires > .now, DeckMagpieImageMCP.validRemoteID(remote.id),
               (1...4).contains(remote.count), let connection, let gateway = DeckMagpieImageMCP.Gateway(connection),
               gateway.binding == remote.binding, let session {
                if UIApplication.shared.applicationState == .active,
                   retryNotBefore[id].map({$0 <= .now}) ?? true {
                    launch(id:id,journal:j) {
                        try await Self.waitForRemote(remote,gateway:gateway,session:session) {
                            self.persistAccepted(id,remote:remote,journal:j)
                        }
                    }
                }
                return ["state":"pending"]
            }
            return local
        } catch { return ["state": "unknown", "code": "image-outcome-uncertain"] }
    }

    @discardableResult
    func interrupt(id: String, code: String = "image-cancelled") -> [String: Any] {
        guard DeckImageJournal.validID(id), let j = try? journal(),
              tasks[id] != nil || remoteReceipt(id,journal:j) != nil
            else { return poll(id:id) }
        if let result = try? j.poll(id,active:false), result["state"] as? String == "complete" { return result }
        // Stop in memory before touching the disk so a failed write cannot let
        // a pending capability probe proceed to a paid POST after the stop.
        tasks[id]?.cancel()
        retryNotBefore.removeValue(forKey:id)
        acceptedWhileRunning.removeValue(forKey:id)
        do {
            try j.fail(id,code:code,uncertain:true)
        } catch {
            volatileStops.insert(id)
            return ["state":"unknown","code":"image-cancel-not-saved"]
        }
        return ["state": "unknown", "code": code]
    }

    func acknowledge(id: String) -> Bool {
        guard DeckImageJournal.validID(id) else { return false }
        do { return try journal().acknowledge(id, active: tasks[id] != nil) }
        catch { return false }
    }
}
