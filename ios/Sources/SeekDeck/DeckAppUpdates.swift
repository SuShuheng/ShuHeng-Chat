import CryptoKit
import Foundation

/// Separate credential-free networking. The bridge never accepts a source URL
/// or checksum from the WebView, including for the download operation.
@MainActor final class DeckAppUpdates {
    static let shared = DeckAppUpdates()
    private var offered: DeckUpdateRelease?
    private var busy = false
    private var refreshedCatalog: (data: Data, time: ContinuousClock.Instant)?

    /// One credential-free GET from the source already used by About. No
    /// install, provider request, or chat activity is initiated on this path.
    func refreshPublicCatalog() async -> Bool {
        guard installed != nil, !busy else { return false }
        busy = true
        defer { busy = false }
        do {
            let data = try await DeckUpdateTransfer.catalog()
            try Task.checkCancellation()
            guard let (version, build) = installed else { return false }
            let p = ProcessInfo.processInfo.operatingSystemVersion
            let os = DeckUpdateVersion("\(p.majorVersion).\(p.minorVersion).\(p.patchVersion)")!
            _ = try DeckUpdateCatalog.select(data, installed:version, build:build, os:os)
            refreshedCatalog = (data, .now)
            return true
        } catch { return false }
    }

    // Capture the identity of this running instance. LiveContainer may replace
    // the file on disk while the old process is still closing.
    private let installed = DeckAppUpdates.resolveInstalled()
    private var terminalInThisRun: DeckUpdateReceipt.Status?

    private var receiptFile: URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("ShuHengChatUpdate", isDirectory: true)
            .appendingPathComponent("handoff.json")
    }

    func recordHandoff(version: String, build: String) throws {
        guard let file = receiptFile else { throw DeckUpdateError.download }
        try DeckUpdateReceipt(version: version, build: build, started: Date()).store(at: file)
        terminalInThisRun = nil
    }

    func clearHandoff() {
        if let file = receiptFile { try? FileManager.default.removeItem(at: file) }
    }

    func localStatus() -> [String: Any] {
        var reply: [String: Any] = ["phase": terminalInThisRun?.rawValue ?? "idle"]
        if let (version, build) = installed {
            reply["current"] = version.description
            reply["currentBuild"] = build.description
        }
        guard let file = receiptFile, let ticket = DeckUpdateReceipt.load(from: file) else { return reply }
        let state = ticket.status(version: installed?.0, build: installed?.1, now: Date())
        reply["phase"] = state.rawValue
        if state != .pending {
            terminalInThisRun = state
            clearHandoff()
        } else {
            reply["deadlineMs"] = ticket.deadline.timeIntervalSince1970 * 1000
        }
        return reply
    }

    private static func resolveInstalled() -> (DeckUpdateVersion, DeckUpdateVersion)? {
        // Use the app containing our SwiftPM resources, not the container host's version.
        let plist = Bundle.module.bundleURL.deletingLastPathComponent().appendingPathComponent("Info.plist")
        let embedded: [String: Any]? = (try? Data(contentsOf: plist)).flatMap {
            (try? PropertyListSerialization.propertyList(from: $0, options: [], format: nil)) as? [String: Any]
        }
        for info in [embedded, Bundle.main.infoDictionary].compactMap({ $0 }) {
            guard info["CFBundleIdentifier"] as? String == DeckUpdateCatalog.appID ||
                       info["CFBundleDisplayName"] as? String == "书蘅 Chat",
                  let v = (info["CFBundleShortVersionString"] as? String).flatMap(DeckUpdateVersion.init),
                  let b = (info["CFBundleVersion"] as? String).flatMap(DeckUpdateVersion.init)
            else { continue }
            return (v, b)
        }
        return nil
    }

    func check() async -> [String: Any] {
        guard let (version, build) = installed else { return ["state": "unavailable"] }
        var reply: [String: Any] = ["current": version.description, "currentBuild": build.description]
        guard !busy else { reply["state"] = "busy"; return reply }
        busy = true
        defer { busy = false }
        offered = nil
        do {
            let data: Data
            if let cached = refreshedCatalog, cached.time.duration(to:.now) < .seconds(180) {
                data = cached.data
                refreshedCatalog = nil
            } else {
                refreshedCatalog = nil
                data = try await DeckUpdateTransfer.catalog()
            }
            let p = ProcessInfo.processInfo.operatingSystemVersion
            let os = DeckUpdateVersion("\(p.majorVersion).\(p.minorVersion).\(p.patchVersion)")!
            let candidates = try DeckUpdateCatalog.select(data, installed: version, build: build, os: os)
            offered = candidates.newer
            reply["state"] = offered != nil ? "available" : (candidates.incompatible == nil ? "latest" : "incompatible")
            if let r = offered ?? candidates.incompatible {
                reply["version"] = r.version
                reply["build"] = r.buildVersion
                reply["minOS"] = r.minOSVersion
                reply["notes"] = String((r.localizedDescription ?? "").prefix(1200))
            }
        } catch { reply["state"] = "error" }
        return reply
    }

    func download(version: String, build: String, progress: (@Sendable (DeckUpdateProgress) -> Void)? = nil,
                  verifying: (() async -> Void)? = nil) async throws -> URL {
        guard !busy, let release = offered,
              release.version == version, release.buildVersion == build
        else { throw DeckUpdateError.download }
        busy = true
        defer { busy = false }
        let file = try await DeckUpdateTransfer.package(release,progress:progress)
        defer { try? FileManager.default.removeItem(at: file) }
        await verifying?()
        try DeckUpdateTransfer.verify(file, release: release) { path in
            let handle = try FileHandle(forReadingFrom: path)
            defer { try? handle.close() }
            var sha = SHA256()
            var count = 0
            while let data = try handle.read(upToCount: 64 * 1024), !data.isEmpty {
                count += data.count
                guard count <= release.size else { throw DeckUpdateError.integrity }
                sha.update(data: data)
            }
            guard count == release.size else { throw DeckUpdateError.integrity }
            return sha.finalize().map { String(format: "%02x", $0) }.joined()
        }
        let out = FileManager.default.temporaryDirectory.appendingPathComponent(
            "ShuHengChat-\(release.version)-build\(release.buildVersion)-\(UUID().uuidString.prefix(8)).ipa")
        try FileManager.default.moveItem(at: file, to: out)
        return out
    }

}
