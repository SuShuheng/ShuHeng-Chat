import Foundation

struct DeckUpdateReceipt: Codable {
    static let window: TimeInterval = 300
    enum Status: String { case pending, confirmed, expired }
    let version: String
    let build: String
    let started: Date

    var deadline: Date { started.addingTimeInterval(Self.window) }

    func status(version localVersion: DeckUpdateVersion?, build localBuild: DeckUpdateVersion?,
                now: Date) -> Status {
        guard now >= started, now < deadline,
              let version = DeckUpdateVersion(version), let build = DeckUpdateVersion(build)
        else { return .expired }
        guard let v = localVersion, let b = localBuild,
              v > version || (v == version && b >= build) else { return .pending }
        return .confirmed
    }

    /// Persist only the requested version and time, never the installer or app data.
    static func load(from file: URL) -> Self? {
        guard let bytes = try? Data(contentsOf: file), bytes.count < 1024 else { return nil }
        return try? JSONDecoder().decode(Self.self, from: bytes)
    }

    func store(at file: URL) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: file, options: .atomic)
    }
}
