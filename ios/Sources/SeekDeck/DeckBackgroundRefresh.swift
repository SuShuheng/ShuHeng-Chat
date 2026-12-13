import BackgroundTasks
import UIKit
import os

/// System-scheduled maintenance for the standalone app. Chat generation never
/// runs from this scheduler: it can only originate with an active user turn.
@MainActor final class DeckBackgroundRefresh {
    static let shared = DeckBackgroundRefresh()
    static let identifier = "top.sushuheng.seekdeck.refresh"
    private var registeredIdentifier: String?
    private var scheduled = false
    private var active: Run?

    func register() {
        guard registeredIdentifier == nil,
              let modes = Bundle.main.object(forInfoDictionaryKey:"UIBackgroundModes") as? [String],
              modes.contains("fetch"),
              let identifiers = Bundle.main.object(forInfoDictionaryKey:"BGTaskSchedulerPermittedIdentifiers") as? [String],
              let bundleID = Bundle.main.bundleIdentifier,
              !bundleID.isEmpty else { return }
        let rewritten = bundleID + ".refresh"
        guard let identifier = [rewritten,Self.identifier].first(where:identifiers.contains) else { return }
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier:identifier, using:.main) { incoming in
            MainActor.assumeIsolated {
                guard let refresh = incoming as? BGAppRefreshTask else {
                    incoming.setTaskCompleted(success:false); return
                }
                self.handle(refresh)
            }
        }
        if registered { registeredIdentifier = identifier }
    }

    func schedule() {
        guard let id = registeredIdentifier, !scheduled, UIApplication.shared.backgroundRefreshStatus == .available else { return }
        let request = BGAppRefreshTaskRequest(identifier:id)
        // An earliest date, not an execution guarantee or repeating timer.
        request.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
            scheduled = true
        } catch {
            DeckDiagnostics.shared.record(.app,.failed,code:(error as NSError).code,operation:.backgroundRefresh)
        }
    }

    private func handle(_ incoming: BGAppRefreshTask) {
        scheduled = false
        schedule()
        guard active == nil else { incoming.setTaskCompleted(success:false); return }
        let run = Run(task:incoming)
        active = run
        let expired = run.expired
        incoming.expirationHandler = { [weak self, weak run] in
            expired.withLock { $0 = true }
            Task { @MainActor in
                if let run { self?.finish(run,success:false) }
            }
        }
        DeckDiagnostics.shared.record(.app,.started,operation:.backgroundRefresh)
        run.work = Task { @MainActor [weak self, weak run] in
            let success = await DeckAppUpdates.shared.refreshPublicCatalog()
            if let run { self?.finish(run,success:success && !Task.isCancelled) }
        }
        run.deadline = Task { @MainActor [weak self, weak run] in
            do { try await Task.sleep(for:.seconds(20)) } catch { return }
            if let run { self?.finish(run,success:false) }
        }
    }

    private func finish(_ run: Run, success: Bool) {
        guard active === run else { return }
        active = nil
        let succeeded = success && !run.expired.withLock { $0 }
        run.work?.cancel()
        run.deadline?.cancel()
        run.task.expirationHandler = nil
        run.task.setTaskCompleted(success:succeeded)
        DeckDiagnostics.shared.record(.app,succeeded ? .completed : .failed,operation:.backgroundRefresh)
    }

    @MainActor private final class Run {
        let task: BGAppRefreshTask
        let expired = OSAllocatedUnfairLock(initialState:false)
        var work: Task<Void,Never>?
        var deadline: Task<Void,Never>?
        init(task: BGAppRefreshTask) { self.task = task }
    }
}
