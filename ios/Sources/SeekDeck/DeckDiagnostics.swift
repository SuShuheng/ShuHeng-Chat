import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Local, opt-in diagnostic journal. Only typed event labels and bounded numbers
/// are persisted: this API has no field for raw errors, paths, URLs, or payloads.
final class DeckDiagnostics: @unchecked Sendable {
    enum Area: String, Codable { case app, api, feature, mineru, provider, attachments, webview, image }
    enum Event: String, Codable {
        case started, response, redirectAllowed, redirectBlocked, completed, recoveredWork, enabled, submit, upload, poll, download, parsed, parseFailed, stageFailed
        case httpFailure, transportFailure, rejectedRequest, finished, failed, cancelled
        case pageFailed, processTerminated, recovered, scriptError, unhandledRejection
    }
    enum Operation: String, Codable {
        case chat, turnTitle, deepSeekSearch, magpieSearch, speechRecognition, speechReadAloud, fileUpload, fileDelete, providerRequest
        case modelCatalog, modelProbe, imageCatalog, imageGenerate, imageEdit, joinEnroll
        case budgetRead, deepSeekBalance, magpieQuotas, magpieKeyLimit, magpieBillingRead, pricingOfficial, pricingOpenRouter
        case mineruLightSubmit, mineruLightPoll, mineruLightResult, mineruPreciseSubmit, mineruPrecisePoll, mineruPreciseResult, mineruStoragePut
        case updateCatalog, updateDownload, updateVerify, updateHandoff, updateCheck
        case chatSyncConnect, chatSyncState, chatSyncRead, chatSyncWrite, chatSyncProbe
        case location, saveConnection, configRead, configSave, tokenStatus, tokenSave, interfaceTheme, language, joinBrowser
        case localFilePrepare, documentPrepare, documentCancel, imageJob, imageCancel, imageSave, imageExport, imagePromptShare
        case chatStop, chatResume, chatNew, chatOpen, chatBranch, chatRename, chatDelete, chatPin, chatEdit, chatRetry, chatContinue
        case historyImport, historyExport, historyClear, searchSettings, imageSettings, documentSettings, modelSettings
        case codeRenderSettings, codePreviewOpen, codeFileShare, codeImageCopy
        case settingsOpen, appForeground, appBackground, appInactive, backgroundRefresh, iosTurn, attachmentAdd, attachmentRemove, attachmentRetry
    }
    enum Method: String, Codable { case GET, POST, PUT, DELETE, PATCH, HEAD, MKCOL }
    enum Detail: String, Codable {
        case light, precise, invalid, tooLarge, tooManyPages, unreadable, rateLimit, unavailable, timedOut, resultTooLarge
        case noText, cancelled, stagingFailed, submitFailed, uploadFailed, pollFailed, resultFailed, noConnection, processingFailed
        case locked, pageRange, cannotCompress, tooManyParts, preciseTooLarge, precisePages, tokenRequired, tokenRejected, invalidResult
        case uploadSignatureRejected, uploadExpired, uploadRedirect, uploadForbidden, uploadServerError, uploadNotConfirmed, uploadEndpoint, uploadHTTP
        case foregroundLeaseEnded, backgroundLeaseExpired
        case image, imageOCR, pdf, pdfUnreadable, pdfLocked, pdfSplit, pdfNoText, pdfTextLimit, pdfRange, pdfTimeout
        case imageBusy = "image-busy", imageInvalid = "image-invalid", imageQuota = "image-quota"
        case imageUnknown = "image-outcome-uncertain", imageGateway = "image-gateway", imageTimeout = "image-timeout"
        case imageInvalidSource = "image-invalid-source", imageInvalidMask = "image-invalid-mask"
    }
    struct Entry: Codable, Equatable {
        let time: Int64
        let area: Area
        let event: Event
        let detail: Detail?
        let status: Int?
        let code: Int?
        let bytes: Int?
        let elapsedMs: Int?
        let operation: Operation?
        let method: Method?
        let span: Int?
        var fields: [String:Any] {
            var value: [String:Any] = ["time":time, "area":area.rawValue, "event":event.rawValue]
            if let detail { value["detail"]=detail.rawValue }
            if let status { value["status"]=status }
            if let code { value["code"]=code }
            if let bytes { value["bytes"]=bytes }
            if let elapsedMs { value["elapsedMs"]=elapsedMs }
            if let operation { value["operation"]=operation.rawValue }
            if let method { value["method"]=method.rawValue }
            if let span { value["span"]=span }
            return value
        }
    }

    static let shared = DeckDiagnostics()
    private let lock = NSLock()
    private let defaults: UserDefaults
    private let file: URL?
    private let enabledKey = "shc.diagnostics.enabled"
    private let capacity: Int
    private var items: [Entry] = []
    private var nextSpan = Int.random(in:1...900_000_000)

    init(defaults: UserDefaults = .standard,
         directory: URL? = FileManager.default.urls(for:.cachesDirectory,in:.userDomainMask).first,
         capacity: Int = 300) {
        self.defaults = defaults
        self.capacity = min(300,max(1,capacity))
        file = directory?.appendingPathComponent("shuheng-diagnostics-v1.json")
        if let file, let size = (try? file.resourceValues(forKeys:[.fileSizeKey]))?.fileSize, size <= 256_000,
           let data = try? Data(contentsOf:file), let decoded = try? JSONDecoder().decode([Entry].self,from:data) {
            items = Array(decoded.suffix(self.capacity))
        }
    }

    func setEnabled(_ value: Bool) {
        lock.withLock {
            let changed = defaults.bool(forKey:enabledKey) != value
            defaults.set(value,forKey:enabledKey)
            if changed && value { append(.app,.enabled,detail:nil,status:nil,code:nil,bytes:nil,elapsedMs:nil) }
        }
    }

    func status() -> (enabled: Bool, entries: [Entry]) {
        lock.withLock {
            let enabled = defaults.bool(forKey:enabledKey)
            return (enabled, enabled ? items : [])
        }
    }

    func clear() {
        lock.withLock {
            items.removeAll()
            if let file { try? FileManager.default.removeItem(at:file) }
        }
    }

    func record(_ area: Area, _ event: Event, detail: Detail? = nil, status: Int? = nil,
                code: Int? = nil, bytes: Int? = nil, elapsedMs: Int? = nil,
                operation: Operation? = nil, method: Method? = nil, span: Int? = nil) {
        lock.withLock {
            guard defaults.bool(forKey:enabledKey) else { return }
            append(area,event,detail:detail,status:status,code:code,bytes:bytes,elapsedMs:elapsedMs,operation:operation,method:method,span:span)
        }
    }

    private func append(_ area: Area, _ event: Event, detail: Detail?, status: Int?, code: Int?, bytes: Int?, elapsedMs: Int?, operation: Operation? = nil, method: Method? = nil, span: Int? = nil) {
        func bounded(_ value: Int?, _ allowed: ClosedRange<Int>) -> Int? { value.flatMap { allowed.contains($0) ? $0 : nil } }
        items.append(Entry(time:Int64(Date().timeIntervalSince1970 * 1000),area:area,event:event,detail:detail,
                           status:bounded(status,100...599),code:bounded(code,-100_000...100_000),
                           bytes:bounded(bytes,0...200_000_000),elapsedMs:bounded(elapsedMs,0...86_400_000),
                           operation:operation,method:method,span:bounded(span,1...1_000_000_000)))
        if items.count > capacity { items.removeFirst(items.count-capacity) }
        if let file, let data=try? JSONEncoder().encode(items) {
#if os(iOS)
            try? data.write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
#else
            try? data.write(to:file,options:.atomic)
#endif
        }
    }

    struct Trace: Sendable {
        let journal: DeckDiagnostics
        let id: Int
        let area: Area
        let operation: Operation
        let method: Method?
        let started: UInt64

        func note(_ event: Event, status: Int? = nil, code: Int? = nil, bytes: Int? = nil) {
            let elapsed = (DispatchTime.now().uptimeNanoseconds &- started)/1_000_000
            journal.record(area,event,status:status,code:code,bytes:bytes,
                elapsedMs:Int(min(elapsed,86_400_000)),operation:operation,method:method,span:id)
        }
    }

    func begin(_ area: Area, _ operation: Operation, method: Method? = nil) -> Trace? {
        lock.withLock {
            guard defaults.bool(forKey:enabledKey) else { return nil }
            nextSpan = nextSpan >= 1_000_000_000 ? 1 : nextSpan + 1
            let trace=Trace(journal:self,id:nextSpan,area:area,operation:operation,method:method,started:DispatchTime.now().uptimeNanoseconds)
            append(area,.started,detail:nil,status:nil,code:nil,bytes:nil,elapsedMs:nil,operation:operation,method:method,span:trace.id)
            return trace
        }
    }

    /// Only the typed operation, verb and numerical status reach the journal.
    /// Responses and errors are returned unchanged; no bodies/headers are copied.
    static func network<T>(_ operation: Operation, method: Method?, journal:DeckDiagnostics = .shared, onTrace: ((Trace?) -> Void)? = nil, call: () async throws -> (T, URLResponse)) async throws -> (T, URLResponse) {
        let trace=journal.begin(.api,operation,method:method)
        onTrace?(trace)
        do {
            let result=try await call()
            if let response=result.1 as? HTTPURLResponse {
                trace?.note((200..<300).contains(response.statusCode) ? .response : .httpFailure,status:response.statusCode)
            } else {
                trace?.note(.failed)
            }
            return result
        } catch {
            let code=(error as? URLError)?.code.rawValue
            trace?.note(error is CancellationError || code == URLError.cancelled.rawValue ? .cancelled : .transportFailure,code:code)
            throw error
        }
    }

    func report(version: String, build: String, os: String) -> String? {
        let snapshot=status()
        guard snapshot.enabled, !snapshot.entries.isEmpty else { return nil }
        // Only numeric bundle/OS metadata supplied by the trusted native caller.
        func safeVersion(_ raw: String) -> String {
            guard (1...32).contains(raw.utf8.count), raw.utf8.allSatisfy({$0==46 || (48...57).contains($0)}) else {return "unknown"}
            return raw
        }
        let stamp=ISO8601DateFormatter()
        stamp.formatOptions=[.withInternetDateTime,.withFractionalSeconds]
        let entries=snapshot.entries.map { entry in
            var line = "\(stamp.string(from:Date(timeIntervalSince1970:Double(entry.time)/1000))) \(entry.area.rawValue).\(entry.event.rawValue)"
            if let detail=entry.detail { line += " detail=\(detail.rawValue)" }
            if let status=entry.status { line += " HTTP=\(status)" }
            if let code=entry.code { line += " code=\(code)" }
            if let bytes=entry.bytes { line += " bytes=\(bytes)" }
            if let elapsed=entry.elapsedMs { line += " elapsedMs=\(elapsed)" }
            if let operation=entry.operation { line += " op=\(operation.rawValue)" }
            if let method=entry.method { line += " method=\(method.rawValue)" }
            if let span=entry.span { line += " trace=\(span)" }
            return line
        }
        return (["ShuHeng Chat diagnostic log",
                 "App \(safeVersion(version)) (build \(safeVersion(build))); iOS/iPadOS \(safeVersion(os))",
                 "Local structured events. No credentials, URLs, document content or chat text.", ""]+entries).joined(separator:"\n")+"\n"
    }
}
