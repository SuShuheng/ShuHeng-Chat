import BackgroundTasks
import Foundation
import UIKit

/// A bounded operating-system work lease for an explicitly user-started task.
/// Keeps an existing in-process request alive; it never schedules new network I/O.
@MainActor final class DeckWorkWindow {
    private static let suffix = ".shuhengwork."
    // The OS has no unregister API. Keep registrations bounded per process.
    private static var registrations = 0
    private static let registrationCeiling = 256
    private var lease: UIBackgroundTaskIdentifier = .invalid
    private var leaseGeneration: UUID?
    private let keepsChatRequest: Bool
    private var activationObservers: [any NSObjectProtocol] = []
    private var renewedWhileActive = false
    private var leaseLost: (@MainActor @Sendable () -> Void)?
    private var expiration: (@MainActor @Sendable () -> Void)?
    private var finished = false
    private var identifier: String?
    private var task: BGTask?
    var hasLease: Bool { !finished && (lease != .invalid || task != nil) }
    private var units: (completed: Int64, total: Int64)?

    isolated deinit { finish(success:false) }

    private init(keepsChatRequest: Bool, onExpire: @escaping @MainActor @Sendable () -> Void) {
        self.keepsChatRequest = keepsChatRequest
        expiration = onExpire
    }

    static func begin(id: String, title: String, subtitle: String,
                      keepsChatRequest: Bool = false, continued: Bool = true,
                      onLeaseLost: (@MainActor @Sendable () -> Void)? = nil,
                      onExpire: @escaping @MainActor @Sendable () -> Void) -> DeckWorkWindow {
        let window = DeckWorkWindow(keepsChatRequest:keepsChatRequest,onExpire:onExpire)
        window.leaseLost = onLeaseLost
        if keepsChatRequest { window.observeActivation() }
        window.startUIKit()
        if #available(iOS 26, *), continued, UUID(uuidString:id) != nil {
            window.startContinued(title:title,subtitle:subtitle)
        }
        return window
    }

    private func observeActivation() {
        guard activationObservers.isEmpty else { return }
        for name in [UIApplication.didBecomeActiveNotification, UIScene.didActivateNotification] {
            let observer = NotificationCenter.default.addObserver(forName:name,object:nil,queue:.main) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, !self.finished, UIApplication.shared.applicationState == .active else { return }
                    self.renewedWhileActive = false
                    self.startUIKit()
                }
            }
            activationObservers.append(observer)
        }
    }

    private func startUIKit() {
        guard !finished, lease == .invalid, task == nil else { return }
        let generation = UUID()
        leaseGeneration = generation
        lease = UIApplication.shared.beginBackgroundTask(withName:"ShuHengChat.ResumableWork") { [weak self] in
            // UIKit invokes this handler on the main thread. End the lease and
            // notify the owner before returning to the system.
            MainActor.assumeIsolated {
                // An already-ended UIKit lease cannot expire a newly
                // accepted continued-processing task. Ignore stale callbacks.
                guard let self, self.lease != .invalid, self.leaseGeneration == generation else { return }
                self.expire()
            }
        }
    }

    private func endUIKit() {
        let token = lease
        lease = .invalid
        leaseGeneration = nil
        if token != .invalid { UIApplication.shared.endBackgroundTask(token) }
    }

    @available(iOS 26, *)
    private func startContinued(title: String, subtitle: String) {
        guard UIApplication.shared.applicationState == .active,
              Self.registrations < Self.registrationCeiling,
              let bundle = Bundle.main.bundleIdentifier,
              !bundle.isEmpty,
              let permitted = Bundle.main.object(forInfoDictionaryKey:"BGTaskSchedulerPermittedIdentifiers") as? [String]
        else { return }
        let prefix = bundle + Self.suffix
        // A side-loaded signature may rewrite the actual bundle ID; do not
        // register unless the installed Info.plist names that exact wildcard.
        guard permitted.contains(prefix + "*") else { return }
        let name = prefix + UUID().uuidString
        guard BGTaskScheduler.shared.register(forTaskWithIdentifier:name, using:.main, launchHandler:{ [weak self] incoming in
            MainActor.assumeIsolated {
                guard let self else {
                    incoming.setTaskCompleted(success:false)
                    return
                }
                self.didStart(incoming)
            }
        }) else { return }
        identifier = name
        Self.registrations += 1
        let request = BGContinuedProcessingTaskRequest(identifier:name,title:title,subtitle:subtitle)
        request.strategy = .fail
        if #available(iOS 27, *) {
            // Prefer the full-error async API on iOS 27, retain the short
            // UIKit lease while the system decides whether to accept.
            Task { [weak self] in
                guard self?.identifier == name, self?.finished == false else { return }
                do {
                    try await BGTaskScheduler.shared.submitTaskRequest(request)
                    if self?.identifier != name { BGTaskScheduler.shared.cancel(taskRequestWithIdentifier:name) }
                } catch {
                    if self?.identifier == name { self?.identifier = nil }
                }
            }
        } else {
            do { try BGTaskScheduler.shared.submit(request) }
            catch { identifier = nil }
        }
    }

    @available(iOS 26, *)
    private func didStart(_ incoming: BGTask) {
        guard !finished, task == nil, identifier == incoming.identifier, let current = incoming as? BGContinuedProcessingTask else {
            incoming.setTaskCompleted(success:false)
            return
        }
        task = current
        let acceptedIdentifier = incoming.identifier
        current.expirationHandler = { [weak self] in
            Task { @MainActor in
                guard let self, self.identifier == acceptedIdentifier, self.task != nil else { return }
                self.expire()
            }
        }
        applyProgress(current)
        endUIKit()
    }

    @available(iOS 26, *)
    private func applyProgress(_ current: BGContinuedProcessingTask) {
        guard let units else { return }
        current.progress.totalUnitCount = units.total
        current.progress.completedUnitCount = units.completed
    }

    func progress(completedUnits: Int64, totalUnits: Int64) {
        guard !finished, totalUnits > 0, (0...totalUnits).contains(completedUnits) else { return }
        if let prior = units, prior.total == totalUnits && prior.completed >= completedUnits { return }
        units = (completedUnits,totalUnits)
        if #available(iOS 26, *), let current = task as? BGContinuedProcessingTask { applyProgress(current) }
    }

    private func expire() {
        guard !finished else { return }
        if keepsChatRequest {
            // Stop using the system allowance immediately. Suspension or
            // process termination is now up to iOS; don't proactively close
            // the chat socket, and don't resubmit the prompt on return.
            let background = UIApplication.shared.applicationState == .background
            DeckDiagnostics.shared.record(.app,.finished,detail:background ? .backgroundLeaseExpired : .foregroundLeaseEnded,operation:.chat)
            releaseLease(success:false)
            leaseLost?()
            if !finished, UIApplication.shared.applicationState == .active, !renewedWhileActive {
                renewedWhileActive = true
                startUIKit()
            }
            return
        }
        let callback = expiration
        finish(success:false)
        callback?()
    }

    func finish(success: Bool) {
        guard !finished else { return }
        finished = true
        expiration = nil
        leaseLost = nil
        for observer in activationObservers { NotificationCenter.default.removeObserver(observer) }
        activationObservers.removeAll()
        releaseLease(success:success)
    }

    private func releaseLease(success: Bool) {
        endUIKit()
        if #available(iOS 26, *), let current = task as? BGContinuedProcessingTask {
            if success, let units {
                current.progress.totalUnitCount = units.total
                current.progress.completedUnitCount = units.total
            }
            current.expirationHandler = nil
            current.setTaskCompleted(success:success)
        } else if let identifier {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier:identifier)
        }
        task = nil
        identifier = nil
    }
}
