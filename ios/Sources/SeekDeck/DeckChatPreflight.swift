import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A new POST is permitted only with affirmative non-submission evidence.
/// This policy only wraps acquisition of response headers, never stream parsing.
enum DeckChatPreflight {
    private static let delays: [Duration] = [.milliseconds(550), .milliseconds(1400)]

    static func candidate(_ error: Error) -> Bool {
        guard let error = error as? URLError else { return false }
        switch error.code {
        case .notConnectedToInternet, .dnsLookupFailed, .cannotFindHost, .cannotConnectToHost:
            return true
        default:
            return false
        }
    }

    static func canDrainInterruptedTail(durable: Bool, status: Int?, sse: Bool, current: Bool,
                                        cancelled: Bool, bytes: Int) -> Bool {
        guard let status else { return false }
        return durable && (200..<300).contains(status) && sse && current && !cancelled && bytes > 0
    }

    struct Failure: Error {
        let original: Error
        let provenUnsent: Bool
    }

    @MainActor static func open<T>(
        isCurrent: () -> Bool,
        pause: (Duration) async throws -> Void = { try await Task.sleep(for:$0) },
        onRetry: (Error) -> Void,
        attempt: () async throws -> T
    ) async throws -> T {
        for retry in 0...delays.count {
            try Task.checkCancellation()
            guard isCurrent() else { throw CancellationError() }
            do { return try await attempt() }
            catch let failure as Failure {
                guard retry < delays.count, failure.provenUnsent, candidate(failure.original) else { throw failure.original }
                try Task.checkCancellation()
                guard isCurrent() else { throw CancellationError() }
                onRetry(failure.original)
                try await pause(delays[retry])
            }
        }
        preconditionFailure("Unreachable retry loop")
    }
}

#if os(iOS)
/// Only a boolean is retained; no URLs, headers, bodies or metrics are logged.
final class DeckChatPreflightMetrics: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var unsent: Bool?

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
        let transactions = metrics.transactionMetrics
        let noRequest = metrics.redirectCount == 0 && task.countOfBytesSent == 0 &&
            !transactions.isEmpty && transactions.allSatisfy {
                $0.requestStartDate == nil && $0.requestEndDate == nil &&
                $0.responseStartDate == nil && $0.response == nil &&
                $0.countOfRequestHeaderBytesSent == 0 && $0.countOfRequestBodyBytesSent == 0 &&
                $0.countOfResponseHeaderBytesReceived == 0 && $0.countOfResponseBodyBytesReceived == 0
            }
        lock.withLock { unsent = noRequest }
    }

    func provenUnsent() async throws -> Bool {
        // The error may reach the continuation before native metrics. Missing
        // evidence, including empty metrics, fails closed after this brief wait.
        for _ in 0..<6 {
            if let result=lock.withLock({ unsent }) { return result }
            try await Task.sleep(for:.milliseconds(25))
        }
        return lock.withLock { unsent == true }
    }
}
#endif
