import Foundation
import UIKit

/// Bounded recovery log for content from tracked model requests. Its inputs are
/// the bridge's sanitized response events; request bodies and auth are never held.
@MainActor final class DeckChatContinuity {
    private static let maxJobs = 8
    private static let maxEntries = 24
    private static let maxTotalBytes = 16 * 1024 * 1024
    private static let maxJobBytes = 8 * 1024 * 1024
    private static let maxDataBytes = 128 * 1024
    private static let maxEvents = 12_000
    private static let replayBatchBytes = 512 * 1024
    private static let replayBatchEvents = 64
    private static let finishedLifetime: TimeInterval = 10 * 60
    // Reserve this space per entry so the terminal can always be recorded.
    private static let entryBytes = 1024
    nonisolated private static let interrupted = "chat-background-interrupted"

    private enum Event: Codable {
        case response(status: Int, contentType: String)
        case data(String)
        case end
        case error(String)
        var estimatedBytes: Int {
            switch self {
            case let .response(_, mime): return 192 + mime.utf8.count
            case let .data(s): return 192 + s.utf8.count
            case .end: return 128
            case let .error(s): return 192 + s.utf8.count
            }
        }
        var terminal: Bool {
            switch self { case .end, .error: true; default: false }
        }
        func dictionary(id: String) -> [String: Any] {
            switch self {
            case let .response(status, contentType):
                ["id":id, "type":"response", "status":status, "contentType":contentType]
            case let .data(value): ["id":id, "type":"data", "data":value]
            case .end: ["id":id, "type":"end"]
            case let .error(message): ["id":id, "type":"error", "message":message]
            }
        }
    }
    @MainActor private final class Entry {
        let id: String
        let generation = UUID()
        var events: [Event] = []
        // Request-local event indices never change when the acknowledged prefix
        // is trimmed. The header is retained even if index zero is evicted.
        var baseCursor = 0
        var deliveredThrough = 0
        var acknowledgedThrough = 0
        var header: Event?
        var endCursor: Int { baseCursor + events.count }
        var bytes = DeckChatContinuity.entryBytes
        var completed: TimeInterval?
        var workWindow: DeckWorkWindow?
        var callback: (@MainActor () -> Void)?
        var diagnosticTrace: DeckDiagnostics.Trace?
        init(id: String, callback: (@MainActor () -> Void)?) {
            self.id = id
            self.callback = callback
        }
    }
    private struct SavedReplay: Codable {
        let id: String
        let completed: Date
        let events: [Event]
        let baseCursor: Int?
        let header: Event?
    }
    private static let maxFileBytes = 10 * 1024 * 1024
    private static let maxDiskBytes = 16 * 1024 * 1024
    private var entries: [String: Entry] = [:]
    private var totalBytes = 0
    private let diskURL: URL?

    init(storageDirectory: URL? = nil) {
        let base = storageDirectory ?? FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask).first?
            .appending(path:"DeckTerminalReplay",directoryHint:.isDirectory)
        guard var base, base.isFileURL else { diskURL = nil; return }
        do {
            try FileManager.default.createDirectory(at:base,withIntermediateDirectories:true,
                attributes:[.posixPermissions:0o700])
            #if os(iOS)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try base.setResourceValues(values)
            #endif
            diskURL = base
        } catch { diskURL = nil }
        _ = pruneDisk(requiredBytes:0,addingFile:false)
    }

    private func terminalURL(_ key: String) -> URL? {
        diskURL?.appending(path:key + ".json")
    }

    private func pruneDisk(requiredBytes: Int, addingFile: Bool) -> Bool {
        guard let diskURL else { return false }
        let keys: [URLResourceKey] = [.isRegularFileKey,.isSymbolicLinkKey,.contentModificationDateKey,.fileSizeKey]
        guard let candidates = try? FileManager.default.contentsOfDirectory(at:diskURL,
            includingPropertiesForKeys:keys,options:[.skipsHiddenFiles]) else { return false }
        let now = Date()
        var kept: [(url:URL, date:Date, size:Int)] = []
        var bytes = 0
        for url in candidates where url.pathExtension == "json" && key(url.deletingPathExtension().lastPathComponent) != nil {
            guard let v = try? url.resourceValues(forKeys:Set(keys)), v.isRegularFile == true,
                  v.isSymbolicLink != true else { continue }
            guard let date = v.contentModificationDate, let size = v.fileSize,
                  size > 0, size <= Self.maxFileBytes,
                  (-30...Self.finishedLifetime).contains(now.timeIntervalSince(date)) else {
                try? FileManager.default.removeItem(at:url)
                continue
            }
            kept.append((url,date,size))
            bytes += size
        }
        kept.sort { $0.date < $1.date }
        let allowedCount = Self.maxEntries - (addingFile ? 1 : 0)
        var count = kept.count
        for entry in kept {
            if bytes + requiredBytes <= Self.maxDiskBytes && count <= allowedCount { break }
            do {
                try FileManager.default.removeItem(at:entry.url)
                bytes -= entry.size
                count -= 1
            } catch { return false }
        }
        return bytes + requiredBytes <= Self.maxDiskBytes && count <= allowedCount
    }

    private func saveTerminal(_ entry: Entry) {
        guard let k = key(entry.id), let url = terminalURL(k) else { return }
        let events: [Event]
        var baseCursor = entry.baseCursor
        if case let .response(status, mime) = entry.header, !(200...299).contains(status) {
            // An HTTP error can echo the input or provider diagnostics. Never
            // persist its body; the foreground recovery log retains normal behavior.
            events = [.response(status:status,contentType:mime),.error(Self.interrupted)]
            baseCursor = 0
        } else {
            events = entry.events
        }
        guard let blob = try? JSONEncoder().encode(SavedReplay(id:entry.id,completed:Date(),events:events,
            baseCursor:baseCursor == 0 ? nil : baseCursor,header:baseCursor == 0 ? nil : entry.header)),
              blob.count <= Self.maxFileBytes, pruneDisk(requiredBytes:blob.count,addingFile:true) else { return }
        // First unlock protection permits finishing the user-started task while
        // the screen is locked. The entire recovery directory is out of backup.
        #if os(iOS)
        try? blob.write(to:url,options:[.atomic,.completeFileProtectionUntilFirstUserAuthentication])
        #else
        try? blob.write(to:url,options:.atomic)
        #endif
    }

    private func restoreTerminal(_ k: String) -> Entry? {
        guard let url = terminalURL(k),
              let v = try? url.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey]),
              v.isRegularFile == true, v.isSymbolicLink != true,
              let fileSize = v.fileSize, fileSize > 0, fileSize <= Self.maxFileBytes,
              let data = try? Data(contentsOf:url), data.count <= Self.maxFileBytes,
              let result = try? JSONDecoder().decode(SavedReplay.self,from:data),
              key(result.id) == k, let tail = result.events.last, tail.terminal,
              result.events.count <= Self.maxEvents,
              !result.events.dropLast().contains(where:{ $0.terminal }),
              (-30...Self.finishedLifetime).contains(Date().timeIntervalSince(result.completed))
        else { return nil }
        let base = result.baseCursor ?? 0
        guard (0...(Int.max-Self.maxEvents)).contains(base) else { return nil }
        let entry = Entry(id:result.id,callback:nil)
        entry.baseCursor = base
        let retainedHeader = base == 0 ? result.events.first : result.header
        if case .response = retainedHeader {
            entry.header = retainedHeader
        } else if base > 0 { return nil }
        if base > 0, let header = entry.header { entry.bytes += header.estimatedBytes }
        for event in result.events.dropLast() {
            entry.bytes += event.estimatedBytes
            guard entry.bytes <= Self.maxJobBytes else { return nil }
        }
        makeRoom(bytes:entry.bytes,addingEntry:true)
        guard totalBytes + entry.bytes <= Self.maxTotalBytes, entries.count < Self.maxEntries else { return nil }
        entry.events = result.events
        // The native transport is over; a live WebView may continue reading
        // a valid suffix even if this entry was temporarily evicted from RAM.
        entry.deliveredThrough = entry.endCursor
        entry.completed = ProcessInfo.processInfo.systemUptime - max(0,Date().timeIntervalSince(result.completed))
        entries[k] = entry
        totalBytes += entry.bytes
        return entry
    }

    private func key(_ id: String) -> String? {
        guard id.utf8.count == 36, let uuid = UUID(uuidString: id) else { return nil }
        return uuid.uuidString
    }
    private func boundedError(_ message: String) -> String {
        guard !message.isEmpty, message.utf8.count <= 320,
              !message.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) })
        else { return Self.interrupted }
        return message
    }
    private func remove(_ id: String) {
        guard let entry = entries.removeValue(forKey: id) else { return }
        totalBytes -= entry.bytes
        entry.workWindow?.finish(success:false)
        entry.workWindow = nil
        entry.callback = nil
    }
    private func prune() {
        let now = ProcessInfo.processInfo.systemUptime
        let expired = entries.compactMap { key, entry in
            entry.completed.map { now - $0 > Self.finishedLifetime } == true ? key : nil
        }
        for id in expired { remove(id) }
    }
    private func makeRoom(bytes: Int, addingEntry: Bool, protecting: String? = nil) {
        while totalBytes + bytes > Self.maxTotalBytes ||
                (addingEntry && entries.count >= Self.maxEntries) {
            // Protect active/replaying state; only finished entries can be displaced.
            let oldest = entries.filter { $0.key != protecting && $0.value.completed != nil }
                .min { ($0.value.completed ?? 0) < ($1.value.completed ?? 0) }?.key
            guard let oldest else { return }
            remove(oldest)
        }
    }
    /// A poll response being sent is not enough to compact anything. Only a
    /// subsequent valid poll confirms that this reader owns the returned bytes.
    /// Keep recent history until pressure, so reattachment can replay short jobs.
    @discardableResult private func compactAcknowledged(_ entry: Entry) -> Bool {
        let count = min(entry.events.count, entry.acknowledgedThrough-entry.baseCursor)
        guard count > 0, entry.completed == nil else { return false }
        var released = 0
        for event in entry.events.prefix(count) {
            // Header is also retained separately to sanitize terminal snapshots.
            if case .response = event { continue }
            released += event.estimatedBytes
        }
        entry.events.removeFirst(count)
        entry.baseCursor += count
        entry.bytes -= released
        totalBytes -= released
        entry.diagnosticTrace?.note(.replayCompacted,bytes:released,frames:count)
        return true
    }

    func begin(id: String, title: String = "ShuHeng Chat", subtitle: String = "Generating a reply",
               continued: Bool = true, onExpire: @escaping @MainActor () -> Void) -> Bool {
        guard let key = key(id) else { return false }
        prune()
        _ = pruneDisk(requiredBytes:0,addingFile:false)
        guard entries[key] == nil, restoreTerminal(key) == nil, entries.values.lazy.filter({ $0.completed == nil }).count < Self.maxJobs else { return false }
        makeRoom(bytes: Self.entryBytes, addingEntry: true)
        guard entries.count < Self.maxEntries, totalBytes + Self.entryBytes <= Self.maxTotalBytes else { return false }
        let entry = Entry(id: id, callback: onExpire)
        entries[key] = entry
        totalBytes += Self.entryBytes
        let generation = entry.generation
        entry.workWindow = DeckWorkWindow.begin(id:id,title:title,subtitle:subtitle,keepsChatRequest:true,continued:continued) { [weak self] in
            guard let self, let current = self.entries[key], current.generation == generation else { return }
            self.finish(current, as: .error(Self.interrupted), cancel: true, diagnosticReason:.workWindowExpired)
        }
        entry.workWindow?.progress(completedUnits:0,totalUnits:3)
        return true
    }

    func setDiagnosticTrace(_ trace: DeckDiagnostics.Trace?, id: String) {
        guard let key = key(id), let entry = entries[key] else { return }
        entry.diagnosticTrace = trace
    }

    private func finish(_ entry: Entry, as event: Event, cancel: Bool, diagnosticReason: DeckDiagnostics.Detail? = nil) {
        guard entry.completed == nil else { return }
        if let diagnosticReason {
            entry.diagnosticTrace?.note(.streamStopped,bytes:entry.bytes,detail:diagnosticReason,frames:entry.events.count)
        }
        entry.diagnosticTrace = nil
        entry.events.append(event) // space for a terminal is reserved at begin()
        entry.completed = ProcessInfo.processInfo.systemUptime
        let callback = entry.callback
        entry.callback = nil
        if !cancel { saveTerminal(entry) }
        let success: Bool
        if case .end = event { success = true } else { success = false }
        entry.workWindow?.finish(success:success)
        entry.workWindow = nil
        if cancel { callback?() }
    }

    func record(_ value: [String: Any], for id: String) {
        guard let key = key(id), let entry = entries[key], entry.completed == nil,
              let type = value["type"] as? String else { return }

        let event: Event
        switch type {
        case "response":
            guard entry.header == nil, let status = value["status"] as? Int,
                  (100...599).contains(status) else { return }
            let offered = value["contentType"] as? String ?? ""
            let mime = offered.utf8.count <= 256 &&
                !offered.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) })
                ? offered : "application/octet-stream"
            event = .response(status: status, contentType: mime)
        case "data":
            guard entry.header != nil, let data = value["data"] as? String, !data.isEmpty else { return }
            guard data.utf8.count <= Self.maxDataBytes else {
                finish(entry, as: .error(Self.interrupted), cancel: true, diagnosticReason:.replayOversizedChunk)
                return
            }
            event = .data(data)
        case "end":
            event = .end
        case "error":
            event = .error(boundedError(value["message"] as? String ?? Self.interrupted))
        default:
            return
        }

        if event.terminal {
            finish(entry, as: event, cancel: false)
            return
        }

        let size = event.estimatedBytes
        if entry.events.count >= Self.maxEvents - 1 || entry.bytes + size > Self.maxJobBytes {
            compactAcknowledged(entry)
        }
        guard entry.events.count < Self.maxEvents - 1, entry.bytes + size <= Self.maxJobBytes else {
            let reason: DeckDiagnostics.Detail = entry.events.count >= Self.maxEvents - 1 ? .replayEventLimit : .replayJobByteLimit
            finish(entry, as: .error(Self.interrupted), cancel: true, diagnosticReason:reason)
            return
        }
        makeRoom(bytes: size, addingEntry: false, protecting: key)
        if totalBytes + size > Self.maxTotalBytes {
            compactAcknowledged(entry)
            for candidate in entries.values where candidate !== entry {
                if totalBytes + size <= Self.maxTotalBytes { break }
                compactAcknowledged(candidate)
            }
        }
        guard totalBytes + size <= Self.maxTotalBytes else {
            finish(entry, as: .error(Self.interrupted), cancel: true, diagnosticReason:.replayTotalByteLimit)
            return
        }
        entry.events.append(event)
        entry.bytes += size
        totalBytes += size
        switch event {
        case .response:
            entry.header = event
            entry.workWindow?.progress(completedUnits:1,totalUnits:3)
        case .data: entry.workWindow?.progress(completedUnits:2,totalUnits:3)
        default: break
        }
    }

    /// Cursor is an absolute, zero-based event index, not a byte offset.
    /// An older/rebuilt reader receives an explicit gap rather than silently
    /// skipping data or retrying the provider POST.
    /// A caller must keep polling after a nonempty "pending" batch.
    func poll(id: String, cursor: Int) -> [String: Any] {
        prune()
        guard let key = key(id), let entry = entries[key] ?? restoreTerminal(key),
              cursor >= 0, cursor <= entry.deliveredThrough else {
            return ["state":"missing", "events":[[String: Any]](), "cursor":0]
        }
        guard cursor >= entry.baseCursor else {
            return ["state":"gap", "events":[[String: Any]](), "cursor":cursor]
        }
        entry.acknowledgedThrough = max(entry.acknowledgedThrough,cursor)

        var index = cursor-entry.baseCursor
        var bytes = 0
        var values: [[String: Any]] = []
        while index < entry.events.count, values.count < Self.replayBatchEvents {
            let event = entry.events[index]
            if !values.isEmpty && bytes + event.estimatedBytes > Self.replayBatchBytes { break }
            values.append(event.dictionary(id: entry.id))
            bytes += event.estimatedBytes
            index += 1
        }
        let next = entry.baseCursor+index
        entry.deliveredThrough = max(entry.deliveredThrough,next)
        return ["state":entry.completed != nil && index == entry.events.count ? "done" : "pending",
                "events":values, "cursor":next]
    }

    /// An in-flight entry cannot be acknowledged and discarded early.
    @discardableResult func ack(id: String) -> Bool {
        guard let key = key(id) else { return false }
        if let entry = entries[key], entry.completed == nil { return false }
        remove(key)
        if let path = terminalURL(key) { try? FileManager.default.removeItem(at:path) }
        return true
    }

    /// User cancellation leaves a terminal in the recovery log and cancels native I/O.
    func stop(id: String, message: String = DeckChatContinuity.interrupted, diagnosticReason: DeckDiagnostics.Detail = .bridgeCancelled) {
        guard let key = key(id), let entry = entries[key] else { return }
        finish(entry, as: .error(boundedError(message)), cancel: true, diagnosticReason:diagnosticReason)
    }
}
