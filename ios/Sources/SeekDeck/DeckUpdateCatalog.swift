import Foundation

enum DeckUpdateError: String, Error {
    case catalog = "update-catalog"
    case download = "update-download"
    case integrity = "update-integrity"
}

struct DeckUpdateVersion: Comparable, CustomStringConvertible {
    private let fields: [Int]
    let description: String

    init?(_ value: String) {
        let parts = value.split(separator: ".", omittingEmptySubsequences: false)
        guard (1...4).contains(parts.count),
              parts.allSatisfy({ (1...8).contains($0.count) &&
                  $0.utf8.allSatisfy { (48...57).contains($0) } }) else { return nil }
        fields = parts.map { Int($0)! } + Array(repeating: 0, count: 4 - parts.count)
        description = value
    }

    static func < (lhs: Self, rhs: Self) -> Bool { lhs.fields.lexicographicallyPrecedes(rhs.fields) }
    static func == (lhs: Self, rhs: Self) -> Bool { lhs.fields == rhs.fields }
}

struct DeckUpdateRelease: Decodable {
    let version: String
    let buildVersion: String
    let downloadURL: URL
    let size: Int
    let minOSVersion: String
    let sha256: String
    let localizedDescription: String?
}

enum DeckUpdateCatalog {
    static let appID = "top.sushuheng.seekdeck"
    static let feed = URL(string: "https://sushuheng.github.io/ipa-apps/source.json")!
    static let maxFeedBytes = 1024 * 1024
    static let maxIPABytes = 64 * 1024 * 1024
    private static let pathPrefix = "/sushuheng.top/pan/-/releases/download/ipa-app/"

    // Decode each app independently. Keep the identifier even when its versions
    // are invalid so a malformed duplicate target still makes the feed ambiguous.
    private struct Source: Decodable { let apps: [App] }
    private struct App: Decodable {
        private enum CodingKeys: String, CodingKey { case bundleIdentifier, versions }
        let bundleIdentifier: String?
        let versions: [Row]?

        init(from decoder: Decoder) throws {
            let fields = try? decoder.container(keyedBy: CodingKeys.self)
            bundleIdentifier = try? fields?.decode(String.self, forKey: .bundleIdentifier)
            versions = bundleIdentifier == DeckUpdateCatalog.appID
                ? (try? fields?.decode([Row].self, forKey: .versions))
                : nil
        }
    }
    private struct Row: Decodable {
        let release: DeckUpdateRelease?
        init(from decoder: Decoder) throws { release = try? DeckUpdateRelease(from: decoder) }
    }

    struct Candidates {
        let newer: DeckUpdateRelease?
        let incompatible: DeckUpdateRelease?
    }

    static func select(_ data: Data, installed: DeckUpdateVersion,
                       build: DeckUpdateVersion, os: DeckUpdateVersion) throws -> Candidates {
        guard data.count <= maxFeedBytes,
              let source = try? JSONDecoder().decode(Source.self, from: data)
        else { throw DeckUpdateError.catalog }
        let apps = source.apps.filter { $0.bundleIdentifier == appID }
        guard apps.count == 1, let rows = apps[0].versions else { throw DeckUpdateError.catalog }
        var eligible: [(DeckUpdateRelease, DeckUpdateVersion, DeckUpdateVersion, DeckUpdateVersion)] = []
        var sawTrusted = false
        for row in rows {
            guard let r = row.release,
                  let v = DeckUpdateVersion(r.version),
                  let b = DeckUpdateVersion(r.buildVersion),
                  let min = DeckUpdateVersion(r.minOSVersion),
                  (4...maxIPABytes).contains(r.size), isHexDigest(r.sha256),
                  validInitialIPA(r.downloadURL) else { continue }
            sawTrusted = true
            guard v > installed || (v == installed && b > build) else { continue }
            eligible.append((r, v, b, min))
        }
        guard sawTrusted else { throw DeckUpdateError.catalog }
        eligible.sort { $0.1 != $1.1 ? $0.1 > $1.1 : $0.2 > $1.2 }
        let matches = eligible.filter { $0.3 <= os }
        // Refuse ambiguity if the same release identity points to different payloads.
        if let first = matches.first,
           matches.contains(where: {
               $0.1 == first.1 && $0.2 == first.2 &&
                   ($0.0.sha256.lowercased() != first.0.sha256.lowercased() ||
                    $0.0.downloadURL != first.0.downloadURL || $0.0.size != first.0.size)
           }) { throw DeckUpdateError.catalog }
        return Candidates(newer: matches.first?.0, incompatible: eligible.first { $0.3 > os }?.0)
    }

    private static func isHexDigest(_ value: String) -> Bool {
        value.utf8.count == 64 &&
        value.utf8.allSatisfy { (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) }
    }

    private static func https(_ url: URL, host: String) -> URLComponents? {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false),
              c.scheme == "https", c.host?.lowercased() == host,
              c.user == nil, c.password == nil, c.port == nil, c.fragment == nil else { return nil }
        return c
    }

    static func validInitialIPA(_ url: URL) -> Bool {
        guard let c = https(url, host: "cnb.cool"), c.query == nil,
              c.percentEncodedPath.hasPrefix(pathPrefix) else { return false }
        let name = c.percentEncodedPath.dropFirst(pathPrefix.count)
        guard name.hasPrefix("ShuHengChat-"), name.hasSuffix(".ipa"), name.count <= 100 else { return false }
        return name.utf8.allSatisfy {
            (45...46).contains($0) || (48...57).contains($0) ||
            (65...90).contains($0) || (97...122).contains($0)
        }
    }

    static func validAssetRedirect(_ url: URL) -> Bool {
        guard let c = https(url, host: "asset.cnb.cool") else { return false }
        return c.percentEncodedPath.hasPrefix("/assets/t/") && c.percentEncodedPath.count > 10
    }
}
