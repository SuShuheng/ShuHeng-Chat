import Foundation

@main enum AppUpdateTests {
    static func row(_ version: String, _ build: String, minOS: String = "17.0",
                    url: String? = nil, sha: String = String(repeating: "a", count: 64)) -> [String: Any] {
        ["version": version, "buildVersion": build, "minOSVersion": minOS,
         "downloadURL": url ?? "https://cnb.cool/sushuheng.top/pan/-/releases/download/ipa-app/ShuHengChat-\(version)-build\(build).ipa",
         "sha256": sha, "size": 7_000_000]
    }

    static func source(_ rows: [[String: Any]], duplicate: Bool = false) throws -> Data {
        let matching: [String: Any] = ["bundleIdentifier": DeckUpdateCatalog.appID, "versions": rows]
        let other: [String: Any] = ["bundleIdentifier": "another.app", "versions": [row("999", "99")]]
        return try JSONSerialization.data(withJSONObject: ["apps": duplicate ? [matching, matching] : [other, matching]])
    }

    static func select(_ rows: [[String: Any]], duplicate: Bool = false) throws -> DeckUpdateCatalog.Candidates {
        try DeckUpdateCatalog.select(source(rows, duplicate: duplicate), installed: DeckUpdateVersion("0.1.7")!,
                                     build: DeckUpdateVersion("9")!, os: DeckUpdateVersion("17.5")!)
    }

    static func main() throws {
        let same = row("0.1.7", "9")
        let stale = row("0.1.6", "100")
        let newer = row("0.1.7", "10")
        let later = row("0.1.10", "1")
        let requireOS = row("0.2.0", "2", minOS: "26.0")
        let injected = row("88", "9", url: "https://evil.example/ShuHengChat-88.ipa")
        let missingHash = row("9", "1", sha: "")
        let newerBuild = try select([stale, newer, same])
        precondition(newerBuild.newer?.buildVersion == "10")
        let best = try select([requireOS, injected, same, newer, missingHash, later])
        precondition(best.newer?.version == "0.1.10" && best.incompatible?.version == "0.2.0")
        let latest = try select([same, stale, missingHash])
        precondition(latest.newer == nil && latest.incompatible == nil)
        let incompatible = try select([same, requireOS])
        precondition(incompatible.newer == nil && incompatible.incompatible?.minOSVersion == "26.0")
        do { _ = try select([injected, missingHash]); fatalError("accepted untrusted-only feed") }
        catch DeckUpdateError.catalog {}
        do { _ = try select([same], duplicate: true); fatalError("duplicate bundle ID") }
        catch DeckUpdateError.catalog {}
        do { _ = try select([newer, row("0.1.7", "10", sha: String(repeating: "b", count: 64))]); fatalError("ambiguous version") }
        catch DeckUpdateError.catalog {}
        func selectApps(_ apps: [Any]) throws -> DeckUpdateCatalog.Candidates {
            let data = try JSONSerialization.data(withJSONObject: ["apps": apps])
            return try DeckUpdateCatalog.select(data, installed: DeckUpdateVersion("0.1.7")!,
                build: DeckUpdateVersion("9")!, os: DeckUpdateVersion("17.5")!)
        }
        let validApp: [String: Any] = ["bundleIdentifier": DeckUpdateCatalog.appID, "versions": [newer]]
        let malformedOther: [String: Any] = ["bundleIdentifier": "another.app", "versions": "not an array"]
        let malformedTarget: [String: Any] = ["bundleIdentifier": DeckUpdateCatalog.appID, "versions": "not an array"]
        let mixedApps = try selectApps([NSNull(), 7, ["bundleIdentifier": 7], malformedOther, validApp])
        precondition(mixedApps.newer?.buildVersion == "10")
        do { _ = try selectApps([malformedOther, malformedTarget]); fatalError("accepted malformed target") }
        catch DeckUpdateError.catalog {}
        do { _ = try selectApps([validApp, malformedTarget]); fatalError("accepted malformed duplicate target") }
        catch DeckUpdateError.catalog {}
        func initial(_ suffix: String) -> Bool {
            DeckUpdateCatalog.validInitialIPA(URL(string: "https://cnb.cool/sushuheng.top/pan/-/releases/download/ipa-app/" + suffix)!)
        }
        precondition(!initial("ShuHengChat-%2F..-1.ipa") && !initial("ShuHengChat-1.ipa?unexpected=1"))
        precondition(!DeckUpdateCatalog.validAssetRedirect(URL(string:"https://asset.cnb.cool.evil.example/assets/t/fake")!))
        precondition(DeckUpdateCatalog.validAssetRedirect(URL(string:"https://asset.cnb.cool/assets/t/validCNBasset")!))
        if CommandLine.arguments.count > 1 {
            let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
            let live = try DeckUpdateCatalog.select(data, installed: DeckUpdateVersion("0.1.6")!,
                build: DeckUpdateVersion("8")!, os: DeckUpdateVersion("17.0")!)
            precondition(live.newer?.version == "0.1.7" && live.newer?.buildVersion == "9")
            print("PASS live SH Market: 0.1.6 Build 8 → 0.1.7 Build 9")
        }
        print("PASS update catalog: numeric version/build, no downgrade, OS compatibility, fixed sources, digest and duplicate rows")
    }
}
