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
        case streamFirstBytes, streamStopped, replayPaused, replayResumed, replayFailed, replayCompacted, reconnectAttempt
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
        case replayOversizedChunk, replayEventLimit, replayJobByteLimit, replayTotalByteLimit
        case bridgeCancelled, providerChanged, workWindowExpired
        case replayMissing, replayInvalidCursor, replayBridgeFailed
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
        let frames: Int?
        let lastDataAgoMs: Int?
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
            if let frames { value["frames"]=frames }
            if let lastDataAgoMs { value["lastDataAgoMs"]=lastDataAgoMs }
            return value
        }
    }

    static let shared = DeckDiagnostics()
    private let lock = NSLock()
    private let defaults: UserDefaults
    private let file: URL?
    private let enabledKey = "shc.diagnostics.enabled"
    static let defaultMaxBytes = 1_000_000
    private let maxBytes: Int
    private var items: [Entry] = []
    private var encoded: [Data] = []
    private var storedBytes = 0
    private var needsRewrite = false
    private var revision = Int.random(in:1...900_000_000)
    private var nextSpan = Int.random(in:1...900_000_000)
    private let encoder = JSONEncoder()
    private let legacyFile: URL?

    init(defaults: UserDefaults = .standard,
         directory: URL? = FileManager.default.urls(for:.cachesDirectory,in:.userDomainMask).first,
         maxBytes: Int = DeckDiagnostics.defaultMaxBytes) {
        self.defaults = defaults
        self.maxBytes = max(256,min(Self.defaultMaxBytes,maxBytes))
        file = directory?.appendingPathComponent("shuheng-diagnostics-v2.jsonl")
        legacyFile = directory?.appendingPathComponent("shuheng-diagnostics-v1.json")
        let decoder = JSONDecoder()
        func read(_ path: URL?, limit: Int) -> Data? {
            guard let path, let size=(try? path.resourceValues(forKeys:[.fileSizeKey]))?.fileSize,
                  size <= limit, let handle=try? FileHandle(forReadingFrom:path) else { return nil }
            defer {try? handle.close()}
            guard let data=try? handle.read(upToCount:limit+1), data.count <= limit else { return nil }
            return data
        }
        if let data=read(file,limit:Self.defaultMaxBytes) {
            for row in data.split(separator:10) {
                if let entry=try? decoder.decode(Entry.self,from:Data(row)) { stage(entry) }
            }
            // Discard torn/unknown lines before another append, so a partial
            // last line can never swallow a new valid event on restart.
            needsRewrite = storedBytes != data.count || data.last != 10
        } else if let data=read(legacyFile,limit:Self.defaultMaxBytes),
                  let decoded=try? decoder.decode([Entry].self,from:data) {
            for entry in decoded { stage(entry) }
            needsRewrite = true
            if rewrite(), let legacyFile {try? FileManager.default.removeItem(at:legacyFile)}
        }
    }

    private func advanceRevision() {
        revision = revision == 1_000_000_000 ? 1 : revision + 1
    }

    @discardableResult private func stage(_ item: Entry) -> Data? {
        guard var line=try? encoder.encode(item) else { return nil }
        line.append(10)
        guard line.count <= maxBytes else {return nil}
        items.append(item)
        encoded.append(line)
        storedBytes += line.count
        if storedBytes > maxBytes {
            let keep = max(maxBytes * 9 / 10,line.count)
            var remove = 0
            while storedBytes > keep {
                storedBytes -= encoded[remove].count
                remove += 1
            }
            items.removeFirst(remove)
            encoded.removeFirst(remove)
            needsRewrite = true
        }
        return line
    }

    @discardableResult private func rewrite() -> Bool {
        guard let file else { return false }
        var data=Data()
        data.reserveCapacity(storedBytes)
        for line in encoded {data.append(line)}
        do {
            #if os(iOS)
            try data.write(to:file,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
            #else
            try data.write(to:file,options:.atomic)
            #endif
            needsRewrite=false
            return true
        } catch { needsRewrite=true; return false }
    }

    private func persist(_ line: Data) {
        guard let file else {return}
        if needsRewrite || !FileManager.default.fileExists(atPath:file.path) {
            _=rewrite()
            return
        }
        do {
            let handle=try FileHandle(forWritingTo:file)
            defer {try? handle.close()}
            let end=try handle.seekToEnd()
            if end != UInt64(storedBytes-line.count) {
                _=rewrite()
                return
            }
            try handle.write(contentsOf:line)
        } catch {needsRewrite=true}
    }

    func setEnabled(_ value: Bool) {
        lock.withLock {
            let changed = defaults.bool(forKey:enabledKey) != value
            defaults.set(value,forKey:enabledKey)
            if changed { advanceRevision() }
            if changed && value { append(.app,.enabled,detail:nil,status:nil,code:nil,bytes:nil,elapsedMs:nil) }
        }
    }

    func status(knownRevision: Int? = nil) -> (enabled: Bool, entries: [Entry], storedBytes: Int, maxBytes: Int, revision: Int, unchanged: Bool) {
        lock.withLock {
            let enabled = defaults.bool(forKey:enabledKey)
            let unchanged = knownRevision == revision
            return (enabled, enabled && !unchanged ? items : [], enabled ? storedBytes : 0, maxBytes, revision, unchanged)
        }
    }

    func clear() {
        lock.withLock {
            items.removeAll()
            encoded.removeAll()
            storedBytes=0
            needsRewrite=false
            advanceRevision()
            if let file { try? FileManager.default.removeItem(at:file) }
            if let legacyFile { try? FileManager.default.removeItem(at:legacyFile) }
        }
    }

    func record(_ area: Area, _ event: Event, detail: Detail? = nil, status: Int? = nil,
                code: Int? = nil, bytes: Int? = nil, elapsedMs: Int? = nil,
                operation: Operation? = nil, method: Method? = nil, span: Int? = nil,
                frames: Int? = nil, lastDataAgoMs: Int? = nil) {
        lock.withLock {
            guard defaults.bool(forKey:enabledKey) else { return }
            append(area,event,detail:detail,status:status,code:code,bytes:bytes,elapsedMs:elapsedMs,operation:operation,method:method,span:span,frames:frames,lastDataAgoMs:lastDataAgoMs)
        }
    }

    private func append(_ area: Area, _ event: Event, detail: Detail?, status: Int?, code: Int?, bytes: Int?, elapsedMs: Int?, operation: Operation? = nil, method: Method? = nil, span: Int? = nil, frames: Int? = nil, lastDataAgoMs: Int? = nil) {
        func bounded(_ value: Int?, _ allowed: ClosedRange<Int>) -> Int? { value.flatMap { allowed.contains($0) ? $0 : nil } }
        let entry = Entry(time:Int64(Date().timeIntervalSince1970 * 1000),area:area,event:event,detail:detail,
                           status:bounded(status,100...599),code:bounded(code,-100_000...100_000),
                           bytes:bounded(bytes,0...200_000_000),elapsedMs:bounded(elapsedMs,0...86_400_000),
                           operation:operation,method:method,span:bounded(span,1...1_000_000_000),
                           frames:bounded(frames,0...1_000_000),lastDataAgoMs:bounded(lastDataAgoMs,0...86_400_000))
        guard let line=stage(entry) else {return}
        advanceRevision()
        persist(line)
    }

    struct Trace: Sendable {
        let journal: DeckDiagnostics
        let id: Int
        let area: Area
        let operation: Operation
        let method: Method?
        let started: UInt64

        func note(_ event: Event, status: Int? = nil, code: Int? = nil, bytes: Int? = nil,
                  detail: Detail? = nil, frames: Int? = nil, lastDataAgoMs: Int? = nil) {
            let elapsed = (DispatchTime.now().uptimeNanoseconds &- started)/1_000_000
            journal.record(area,event,detail:detail,status:status,code:code,bytes:bytes,
                elapsedMs:Int(min(elapsed,86_400_000)),operation:operation,method:method,span:id,
                frames:frames,lastDataAgoMs:lastDataAgoMs)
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
            if let frames = entry.frames { line += " frames=\(frames)" }
            if let lastDataAgoMs = entry.lastDataAgoMs { line += " lastDataAgoMs=\(lastDataAgoMs)" }
            return line
        }
        let header=["ShuHeng Chat diagnostic log",
                    "App \(safeVersion(version)) (build \(safeVersion(build))); iOS/iPadOS \(safeVersion(os))",
                    "Local structured events. No credentials, URLs, document content or chat text.", "", ""].joined(separator:"\n")
        var room=snapshot.maxBytes-header.utf8.count
        var kept:[String]=[]
        for line in entries.reversed() {
            let size=line.utf8.count+1
            if size > room {break}
            kept.append(line)
            room -= size
        }
        return header+kept.reversed().map {$0+"\n"}.joined()
    }
}
