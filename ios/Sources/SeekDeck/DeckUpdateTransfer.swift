import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct DeckUpdateProgress: Sendable {
    let bytes: Int64
    let total: Int64
    let bytesPerSecond: Int64?
}

struct DeckUpdateRateSampler {
    private var lastAt: TimeInterval?
    private var lastBytes: Int64 = 0

    mutating func observe(bytes: Int64, total: Int64, at: TimeInterval) -> DeckUpdateProgress? {
        guard bytes >= lastBytes, bytes > 0, total > 0, bytes <= total else { return nil }
        guard let prior = lastAt else {
            lastAt = at
            lastBytes = bytes
            return DeckUpdateProgress(bytes: bytes, total: total, bytesPerSecond: nil)
        }
        let interval = at - prior
        guard bytes > lastBytes, interval >= 0.35 || bytes == total else { return nil }
        let speed = interval >= 0.05 ? Double(bytes - lastBytes) / interval : nil
        lastAt = at
        lastBytes = bytes
        return DeckUpdateProgress(bytes: bytes, total: total, bytesPerSecond: speed.map { Int64($0.rounded()) })
    }
}

/// The download callback's file is system-owned and only valid in the callback.
enum DeckUpdateTransfer {
    static func catalog() async throws -> Data {
        let file = try await fetch(DeckUpdateCatalog.feed, byteLimit: DeckUpdateCatalog.maxFeedBytes, exact: false)
        defer { try? FileManager.default.removeItem(at: file) }
        return try Data(contentsOf: file)
    }

    static func package(_ release: DeckUpdateRelease, progress: (@Sendable (DeckUpdateProgress) -> Void)? = nil) async throws -> URL {
        guard DeckUpdateCatalog.validInitialIPA(release.downloadURL),
              (4...DeckUpdateCatalog.maxIPABytes).contains(release.size) else { throw DeckUpdateError.download }
        return try await fetch(release.downloadURL, byteLimit: release.size, exact: true, progress: progress)
    }

    static func verify(_ file: URL, release: DeckUpdateRelease, digest: (URL) throws -> String) throws {
        let trace=DeckDiagnostics.shared.begin(.feature,.updateVerify)
        var verified=false
        defer { trace?.note(verified ? .completed : .failed) }
        let info = try file.resourceValues(forKeys: [.fileSizeKey])
        guard info.fileSize == release.size else { throw DeckUpdateError.integrity }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        guard try handle.read(upToCount: 4) == Data([0x50, 0x4b, 0x03, 0x04]),
              try digest(file).lowercased() == release.sha256.lowercased() else {
            throw DeckUpdateError.integrity
        }
        verified=true
    }

    private static func fetch(_ url: URL, byteLimit: Int, exact: Bool, progress: (@Sendable (DeckUpdateProgress) -> Void)? = nil) async throws -> URL {
        let c = URLSessionConfiguration.ephemeral
        c.httpShouldSetCookies = false
        c.httpCookieStorage = nil
        c.urlCredentialStorage = nil
        c.urlCache = nil
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.timeoutIntervalForRequest = 20
        c.timeoutIntervalForResource = exact ? 180 : 40

        // Each download has its own serial delegate queue. The delegate moves
        // the file before returning from didFinishDownloadingTo; it reports
        // success only when didCompleteWithError confirms the transfer.
        let trace=DeckDiagnostics.shared.begin(.api,exact ? .updateDownload : .updateCatalog,method:.GET)
        return try await withCheckedThrowingContinuation { continuation in
            let delegate = DeckUpdateDownload(url: url, byteLimit: byteLimit, exact: exact, completion: continuation,trace:trace,progress:progress)
            let queue = OperationQueue()
            queue.maxConcurrentOperationCount = 1
            let session = URLSession(configuration: c, delegate: delegate, delegateQueue: queue)
            session.downloadTask(with: url).resume()
        }
    }

    static func redirect(from initial: URL, to target: URL, isPackage: Bool) -> URLRequest? {
        guard isPackage, DeckUpdateCatalog.validInitialIPA(initial),
              DeckUpdateCatalog.validAssetRedirect(target) else { return nil }
        return URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData)
    }
}

/// Configuration is immutable. Mutable callback state is confined to the
/// serial queue created in fetch; it is never read by the caller.
private final class DeckUpdateDownload: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    let url: URL
    let byteLimit: Int
    let exact: Bool
    let completion: CheckedContinuation<URL, Error>
    var result: Result<URL, Error> = .failure(DeckUpdateError.download)
    var exceedsLimit = false
    let trace: DeckDiagnostics.Trace?
    let progress: (@Sendable (DeckUpdateProgress) -> Void)?
    var sampler = DeckUpdateRateSampler()

    init(url: URL, byteLimit: Int, exact: Bool, completion: CheckedContinuation<URL, Error>, trace:DeckDiagnostics.Trace?, progress: (@Sendable (DeckUpdateProgress) -> Void)?) {
        self.url = url
        self.byteLimit = byteLimit
        self.exact = exact
        self.completion = completion
        self.trace=trace
        self.progress=progress
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        let next: URLRequest? = response.url == url ? request.url.flatMap {
            DeckUpdateTransfer.redirect(from: url, to: $0, isPackage: exact)
        } : nil
        trace?.note(next == nil ? .redirectBlocked : .redirectAllowed,status:response.statusCode)
        completionHandler(next)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        if totalBytesWritten > Int64(byteLimit) || totalBytesExpectedToWrite > Int64(byteLimit) {
            exceedsLimit = true
            downloadTask.cancel()
            return
        }
        if let progress, let sample = sampler.observe(bytes:totalBytesWritten, total:Int64(byteLimit),
                                                        at:ProcessInfo.processInfo.systemUptime) {
            progress(sample)
        }
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard !exceedsLimit, let response = downloadTask.response as? HTTPURLResponse,
              response.statusCode == 200, let final = response.url,
              final == url || (exact && DeckUpdateCatalog.validAssetRedirect(final)) else { return }
        do {
            let size = try location.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard size > 0, size <= byteLimit, !exact || size == byteLimit else {
                result = .failure(exact ? DeckUpdateError.integrity : DeckUpdateError.catalog)
                return
            }
            let out = FileManager.default.temporaryDirectory.appendingPathComponent("shuheng-update-\(UUID().uuidString).part")
            try FileManager.default.moveItem(at: location, to: out)
            result = .success(out)
        } catch { result = .failure(error) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { session.finishTasksAndInvalidate() }
        let status=(task.response as? HTTPURLResponse)?.statusCode
        if let error {
            trace?.note(.transportFailure,status:status,code:(error as? URLError)?.code.rawValue)
            if case .success(let file) = result { try? FileManager.default.removeItem(at: file) }
            completion.resume(throwing: exceedsLimit && exact ? DeckUpdateError.integrity : error)
        } else {
            switch result {
            case .success: trace?.note(.response,status:status,bytes:Int(clamping:task.countOfBytesReceived))
            case .failure: trace?.note(status.map{!(200..<300).contains($0)} == true ? .httpFailure : .failed,status:status)
            }
            completion.resume(with: result)
        }
    }
}
