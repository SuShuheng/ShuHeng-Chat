import Foundation

/// In-flight chat is owned by the app process, not the WebKit document or
/// representable coordinator that happened to submit it. A new scene can replay
/// the same request without ever re-posting it.
@MainActor final class DeckDurableChat {
    static let shared = DeckDurableChat(journal: DeckChatContinuity())
    let journal: DeckChatContinuity
    private struct Job {
        let generation: UUID
        let task: Task<Void, Never>
    }
    private var jobs: [String: Job] = [:]
    var count: Int { jobs.count }

    init(journal: DeckChatContinuity) { self.journal = journal }

    private func key(_ id: String) -> String? { UUID(uuidString: id)?.uuidString }

    func start(id: String, title: String, subtitle: String, continued: Bool = true,
               execute: @escaping @MainActor (UUID) async -> Void) -> Bool {
        guard let k = key(id), jobs[k] == nil else { return false }
        let generation = UUID()
        guard journal.begin(id: id, title: title, subtitle: subtitle, continued:continued, onExpire: { [weak self] in
            self?.cancelTask(key: k, generation: generation)
        }) else { return false }

        let task = Task { @MainActor [weak self] in
            defer { self?.finish(key: k, generation: generation) }
            guard !Task.isCancelled else { return }
            await execute(generation)
        }
        jobs[k] = Job(generation: generation, task: task)
        return true
    }

    func isCurrent(id: String, generation: UUID) -> Bool {
        guard let k = key(id) else { return false }
        return jobs[k]?.generation == generation
    }

    private func finish(key: String, generation: UUID) {
        if jobs[key]?.generation == generation { jobs.removeValue(forKey: key) }
    }

    private func cancelTask(key: String, generation: UUID) {
        guard jobs[key]?.generation == generation else { return }
        jobs.removeValue(forKey: key)?.task.cancel()
    }

    func stop(id: String, message: String, diagnosticReason: DeckDiagnostics.Detail = .bridgeCancelled) {
        journal.stop(id: id, message: message, diagnosticReason:diagnosticReason)
        if let k = key(id), let generation = jobs[k]?.generation {
            cancelTask(key: k, generation: generation)
        }
    }

    func stopAll(message: String) {
        for id in Array(jobs.keys) { stop(id: id, message: message, diagnosticReason:.providerChanged) }
    }
}
