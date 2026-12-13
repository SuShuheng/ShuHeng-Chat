import Foundation

/// Private local state for one-off image POSTs. Stores no origin, credential, prompt, source or mask.
/// An ID is claimed on disk before starting the POST; even if the process dies, the ID is never reused.
struct DeckImageJournal {
    static let maxResultBytes = 54 * 1024 * 1024
    let directory: URL

    enum Phase: String, Codable { case pending, complete, failed, unknown, acknowledged }
    struct Receipt: Codable {
        let phase: Phase
        var code: String?
        var remoteID: String?
        var remoteBinding: String?
        var remoteCount: Int?
        var remoteExpires: Date?
    }

    static func validID(_ id: String) -> Bool {
        (1...96).contains(id.utf8.count) &&
        id.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 }
    }

    static func defaultJournal() throws -> Self {
        var dir = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
            appropriateFor: nil, create: true).appending(path: "ImageReceipts", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var resources = URLResourceValues()
        resources.isExcludedFromBackup = true
        try dir.setResourceValues(resources)
        return Self(directory: dir)
    }

    private func paths(_ id: String) throws -> (receipt: URL, result: URL) {
        guard Self.validID(id) else { throw CocoaError(.fileWriteInvalidFileName) }
        return (directory.appending(path: id + ".job"), directory.appending(path: id + ".result"))
    }

    func claimed(_ id: String) throws -> Bool {
        let files = try paths(id)
        // A corrupt receipt still reserves the ID. Fail closed rather than replaying generation.
        return FileManager.default.fileExists(atPath: files.receipt.path) ||
            FileManager.default.fileExists(atPath: files.result.path)
    }

    func claim(_ id: String) throws -> Bool {
        guard try !claimed(id) else { return false }
        try writeReceipt(.init(phase: .pending), for: id)
        return true
    }

    private func protectedWrite(_ data: Data, to url: URL) throws {
        #if os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: url, options: .atomic)
        #endif
    }

    private func writeReceipt(_ receipt: Receipt, for id: String) throws {
        try protectedWrite(JSONEncoder().encode(receipt), to: paths(id).receipt)
    }

    func rememberRemote(_ id: String, remoteID: String, binding: String, count: Int, expires: Date) throws {
        guard let current = receipt(id), current.phase == .pending, current.remoteID == nil,
              Self.validID(remoteID), (1...4).contains(count) else { throw CocoaError(.fileWriteUnknown) }
        try writeReceipt(.init(phase:.pending, remoteID:remoteID, remoteBinding:binding, remoteCount:count, remoteExpires:expires), for:id)
    }

    func receipt(_ id: String) -> Receipt? {
        guard let url = try? paths(id).receipt, let raw = try? Data(contentsOf:url) else { return nil }
        return try? JSONDecoder().decode(Receipt.self,from:raw)
    }

    func finish(_ id: String, result: [String: Any]) throws {
        guard try claimed(id) else { throw CocoaError(.fileNoSuchFile) }
        let data = try JSONSerialization.data(withJSONObject: result)
        guard data.count <= Self.maxResultBytes else { throw CocoaError(.fileWriteOutOfSpace) }
        // The result is published atomically first. A crash before the small receipt update is recoverable.
        try protectedWrite(data, to: paths(id).result)
        try? writeReceipt(.init(phase: .complete), for: id)
    }

    func fail(_ id: String, code: String, uncertain: Bool) throws {
        guard try claimed(id) else { throw CocoaError(.fileNoSuchFile) }
        try writeReceipt(.init(phase: uncertain ? .unknown : .failed, code: code), for: id)
    }

    private func presentState(_ phase: Phase, code: String? = nil) -> [String: Any] {
        var status: [String: Any] = ["state": phase.rawValue]
        if let code { status["code"] = code }
        return status
    }

    func poll(_ id: String, active: Bool) throws -> [String: Any] {
        let files = try paths(id)
        guard try claimed(id) else { return ["state": "missing"] }
        let raw = try? Data(contentsOf: files.receipt)
        let receipt = raw.flatMap { try? JSONDecoder().decode(Receipt.self, from: $0) }
        if receipt?.phase == .acknowledged { return presentState(.unknown, code: "image-result-acknowledged") }
        if receipt?.phase == .failed { return presentState(.failed, code: receipt?.code) }
        if receipt?.phase == .unknown { return presentState(.unknown, code: receipt?.code) }
        if FileManager.default.fileExists(atPath: files.result.path) {
            if let size = try? files.result.resourceValues(forKeys: [.fileSizeKey]).fileSize,
               size <= Self.maxResultBytes,
               let data = try? Data(contentsOf: files.result, options: .mappedIfSafe),
               let result = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
                return ["state": "complete", "result": result]
            }
            return presentState(.unknown, code: "image-result-unavailable")
        }
        if receipt?.phase == .pending && active { return presentState(.pending) }
        return presentState(.unknown, code: "image-outcome-uncertain")
    }

    func acknowledge(_ id: String, active: Bool) throws -> Bool {
        guard !active, try claimed(id) else { return false }
        let files = try paths(id)
        // Keep a tiny tombstone so accidental replays cannot submit another POST under the same ID.
        try writeReceipt(.init(phase: .acknowledged), for: id)
        if FileManager.default.fileExists(atPath: files.result.path) { try FileManager.default.removeItem(at: files.result) }
        return true
    }
}
