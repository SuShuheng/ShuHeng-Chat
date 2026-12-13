import Foundation
import UIKit

/// A user-initiated image task may continue under its parent turn's live lease.
/// iOS can suspend or terminate the process after its bounded allowance expires.
@MainActor final class DeckImageWork {
    static let shared = DeckImageWork()
    private var tasks: [String: Task<Void, Never>] = [:]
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
            if try journal.claimed(id) { return try journal.poll(id, active: tasks[id] != nil) }
            guard UIApplication.shared.applicationState == .active || parentWindow?.hasLease == true else {
                return ["state": "failed", "code": "image-not-active"]
            }
            guard !isRunning else { return ["state": "failed", "code": "image-busy"] }
            guard let connection, connection.kind == .magpie else {
                return ["state": "failed", "code": "image-not-configured"]
            }
            guard try journal.claim(id) else { return try journal.poll(id, active: tasks[id] != nil) }
            let window = DeckWorkWindow.begin(id: UUID().uuidString, title: title, subtitle: subtitle,
                keepsChatRequest: true, continued: parentWindow == nil) {}
            window.progress(completedUnits: 1, totalUnits: 3)
            // Native job lifetime is intentionally independent of the initiating WebView/DeckBridge.
            let task = Task { [self] in
                var success = false
                do {
                    try Task.checkCancellation()
                    let result = try await DeckMagpieImages.run(input, connection: connection, using: session)
                    try Task.checkCancellation()
                    window.progress(completedUnits: 2, totalUnits: 3) // accepted raster response
                    try journal.finish(id, result: result)
                    DeckDiagnostics.shared.record(.image,.finished)
                    success = true
                } catch {
                    // Explicit cancellation already recorded its uncertain outcome.
                    if !Task.isCancelled {
                        let code = (error as? DeckMagpieImages.Failure)?.code ?? "image-outcome-uncertain"
                        DeckDiagnostics.shared.record(.image,.failed,detail:.init(rawValue:code),code:(error as? URLError)?.code.rawValue)
                        try? journal.fail(id, code: code, uncertain: uncertainCodes.contains(code))
                    }
                }
                tasks.removeValue(forKey: id)
                window.finish(success: success)
            }
            tasks[id] = task
            return ["state": "pending"]
        } catch { return ["state": "unknown", "code": "image-outcome-uncertain"] }
    }

    func poll(id: String) -> [String: Any] {
        guard DeckImageJournal.validID(id) else { return ["state": "failed", "code": "image-invalid"] }
        do { return try journal().poll(id, active: tasks[id] != nil) }
        catch { return ["state": "unknown", "code": "image-outcome-uncertain"] }
    }

    @discardableResult
    func interrupt(id: String, code: String = "image-cancelled") -> [String: Any] {
        guard DeckImageJournal.validID(id), let task = tasks[id] else { return poll(id: id) }
        // This only stops our wait/upload. A remote server may already have done the generation.
        try? journal().fail(id, code: code, uncertain: true)
        task.cancel()
        return ["state": "unknown", "code": code]
    }

    func acknowledge(id: String) -> Bool {
        guard DeckImageJournal.validID(id) else { return false }
        do { return try journal().acknowledge(id, active: tasks[id] != nil) }
        catch { return false }
    }
}
