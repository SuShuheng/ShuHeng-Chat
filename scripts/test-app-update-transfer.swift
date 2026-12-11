import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif

@main enum AppUpdateTransferTests {
    static func digest(_ file: URL) throws -> String {
        #if canImport(CryptoKit)
        let data = try Data(contentsOf: file)
        return SHA256.hash(data: data).map { String(format:"%02x", $0) }.joined()
        #else
        let process = Process()
        let output = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/sha256sum")
        process.arguments = [file.path]
        process.standardOutput = output
        try process.run()
        let bytes = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0,
              let sha = String(decoding: bytes, as: UTF8.self).split(separator: " ").first
        else { throw DeckUpdateError.integrity }
        return String(sha)
        #endif
    }

    static func mustReject(_ url: URL, _ release: DeckUpdateRelease) throws {
        do {
            try DeckUpdateTransfer.verify(url, release: release, digest: digest)
            fatalError("modified content accepted")
        } catch DeckUpdateError.integrity {}
    }

    static func main() async throws {
        var meter=DeckUpdateRateSampler()
        precondition(meter.observe(bytes:0,total:4096,at:0)==nil)
        let first=meter.observe(bytes:1024,total:4096,at:1)
        precondition(first?.bytes==1024 && first?.bytesPerSecond==nil)
        precondition(meter.observe(bytes:1536,total:4096,at:1.1)==nil)
        let sample=meter.observe(bytes:2048,total:4096,at:1.5)
        precondition(sample?.bytesPerSecond==2048 && sample?.total==4096)
        precondition(meter.observe(bytes:1000,total:4096,at:2)==nil)
        precondition(meter.observe(bytes:5000,total:4096,at:2)==nil)
        let last=meter.observe(bytes:4096,total:4096,at:1.75)
        precondition(last?.bytes==4096 && last?.bytesPerSecond==8192)
        print("PASS update download speed samples: measured byte delta, throttling, final bytes")
        let data = try await DeckUpdateTransfer.catalog()
        let args = Array(CommandLine.arguments.dropFirst())
        guard args.isEmpty || args.count == 4 else { fatalError("optional arguments: installedVersion installedBuild latestVersion latestBuild") }
        let version = DeckUpdateVersion(args.isEmpty ? "0" : args[0])!
        let build = DeckUpdateVersion(args.isEmpty ? "0" : args[1])!
        let result = try DeckUpdateCatalog.select(data, installed: version, build: build, os: DeckUpdateVersion("99")!)
        guard let release = result.newer else { fatalError("live feed has no valid update") }
        if !args.isEmpty {
            precondition(release.version == args[2] && release.buildVersion == args[3], "unexpected update offered")
            print("PASS selected \(args[2]) Build \(args[3]) from \(args[0]) Build \(args[1])")
        }
        let file = try await DeckUpdateTransfer.package(release)
        defer { try? FileManager.default.removeItem(at: file) }
        try DeckUpdateTransfer.verify(file, release: release, digest: digest)
        print("PASS live SH Market → CNB IPA: \(release.version) build \(release.buildVersion), \(release.size) bytes, SHA-256 \(release.sha256)")
        let same = try DeckUpdateCatalog.select(data, installed: DeckUpdateVersion(release.version)!,
                                               build: DeckUpdateVersion(release.buildVersion)!, os: DeckUpdateVersion("99")!)
        precondition(same.newer == nil)
        let bad = file.deletingLastPathComponent().appendingPathComponent("update-qa-\(UUID().uuidString).bin")
        defer { try? FileManager.default.removeItem(at: bad) }
        var bytes = try Data(contentsOf: file)
        bytes[bytes.count/2] ^= 1
        try bytes.write(to: bad)
        try mustReject(bad, release)
        try bytes.dropLast().write(to: bad)
        try mustReject(bad, release)
        bytes[0] = 0
        try bytes.write(to: bad)
        try mustReject(bad, release)
        let expected = URL(string: "https://asset.cnb.cool/assets/t/fixture")!
        precondition(DeckUpdateTransfer.redirect(from: release.downloadURL, to: expected, isPackage: true) != nil)
        for raw in ["http://asset.cnb.cool/assets/t/fixture", "https://asset.cnb.cool.example.org/assets/t/fixture",
                    "https://asset.cnb.cool:444/assets/t/fixture", "https://someone.example/assets/t/fixture"] {
            precondition(DeckUpdateTransfer.redirect(from: release.downloadURL, to: URL(string: raw)!, isPackage: true) == nil)
        }
        precondition(DeckUpdateTransfer.redirect(from: DeckUpdateCatalog.feed, to: expected, isPackage: false) == nil)
        print("PASS refuse same-version update, tampered byte, truncated file, invalid ZIP header, and untrusted redirect")
    }
}
