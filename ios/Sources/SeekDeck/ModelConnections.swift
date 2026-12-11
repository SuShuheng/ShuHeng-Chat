import Foundation
import CryptoKit

enum ConnectionKind: String, Codable { case official, magpie, custom }

struct ModelConnection: Codable, Equatable {
    let id: String
    let kind: ConnectionKind
    var label: String
    var base: String
    var format: APIFormat
    var migratedKeyID: String?

    static let official = ModelConnection(id: "deepseek", kind: .official, label: "DeepSeek",
        base: "https://api.deepseek.com", format: .messages)

    var baseURL: URL? { Provider.validatedBase(base) }
    var keyID: String {
        if kind == .official { return Provider().keyID! }
        let scope = "connection|" + id + "|" + base
        return SHA256.hash(data: Data(scope.utf8)).map { String(format: "%02x", $0) }.joined()
    }
    var key: String? { Credentials.read(keyID) ?? migratedKeyID.flatMap(Credentials.read) }
    var metadata: [String: Any] {
        ["id": id, "kind": kind.rawValue, "label": label, "base": base, "format": format.rawValue, "hasKey": key != nil]
    }

    func endpoint(_ route: String) -> URL? {
        guard var prefix = baseURL else { return nil }
        if kind == .official {
            return prefix.appending(path: route == "models" ? "models" : "anthropic/v1/messages")
        }
        let suffixes = ["chat/completions", "messages", "responses"]
        for suffix in suffixes where prefix.path.hasSuffix("/" + suffix) {
            for _ in suffix.split(separator: "/") { prefix.deleteLastPathComponent() }
            break
        }
        if prefix.path.isEmpty || prefix.path == "/" { prefix.append(path: "v1") }
        return prefix.appending(path: route)
    }

    func authenticate(_ request: inout URLRequest) {
        if format == .messages {
            if kind != .official { request.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version") }
            if let key { request.setValue(key, forHTTPHeaderField: "x-api-key") }
        } else if let key {
            request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        }
    }
}

struct ConnectionFailure: LocalizedError {
    let code: String
    init(_ code: String) { self.code = code }
    var errorDescription: String? { code }
}

@MainActor final class ModelConnections {
    static let defaultsKey = "modelConnections.v1"
    static let legacyKey = "modelConnections.legacy.v1"
    private var custom: [ModelConnection]
    private(set) var legacy: [String: String]

    init(_ provider: Provider) {
        let defaults = UserDefaults.standard
        let existing = defaults.data(forKey: Self.defaultsKey).flatMap { try? JSONDecoder().decode([ModelConnection].self, from: $0) }
        if let existing {
            custom = existing
            legacy = defaults.dictionary(forKey: Self.legacyKey) as? [String: String] ?? [:]
        } else {
            custom = []
            if provider.mode == .custom, let baseURL = provider.baseURL, !provider.model.isEmpty {
                custom.append(ModelConnection(id: "legacy-custom", kind: .custom, label: "Imported",
                    base: baseURL.absoluteString, format: provider.format, migratedKeyID: provider.keyID))
                legacy = ["connectionId": "legacy-custom", "modelId": provider.model]
            } else {
                legacy = ["connectionId": "deepseek", "modelId": provider.officialModel]
            }
            if let encoded = try? JSONEncoder().encode(custom) {
                defaults.set(encoded, forKey: Self.defaultsKey)
                defaults.set(legacy, forKey: Self.legacyKey)
            }
        }
    }

    var metadata: [String: Any] {
        ["connections": ([ModelConnection.official] + custom).map(\.metadata), "legacy": legacy]
    }
    func get(_ id: String) -> ModelConnection? {
        id == "deepseek" ? .official : custom.first(where: { $0.id == id })
    }

    func save(_ input: [String: Any]) throws -> ModelConnection {
        guard let kind = (input["kind"] as? String).flatMap(ConnectionKind.init(rawValue:)),
              let raw = input["secret"] as? String,
              raw.utf8.count <= 8192, !raw.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else {
            throw ConnectionFailure("connection-invalid")
        }
        let secret = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if kind == .official {
            if !secret.isEmpty && !Credentials.save(secret, id: ModelConnection.official.keyID) {
                throw ConnectionFailure("provider-key-write")
            }
            return .official
        }
        guard let rawURL = input["base"] as? String, rawURL.utf8.count <= 2048,
              let base = Provider.validatedBase(rawURL)?.absoluteString,
              let format = (input["format"] as? String).flatMap(APIFormat.init(rawValue:)),
              let rawLabel = input["label"] as? String,
              !rawLabel.contains(where: { $0.isNewline }), rawLabel.count <= 80 else {
            throw ConnectionFailure("connection-invalid")
        }
        let id = (input["id"] as? String) ?? (kind == .magpie && get("magpie") == nil ? "magpie" : UUID().uuidString.lowercased())
        guard id == "magpie" || id == "legacy-custom" || UUID(uuidString: id) != nil else { throw ConnectionFailure("connection-invalid") }
        let existing = get(id)
        guard existing?.kind == nil || existing?.kind == kind else { throw ConnectionFailure("connection-invalid") }
        if existing == nil && custom.count >= 60 { throw ConnectionFailure("connection-limit") }
        let label = rawLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let connection = ModelConnection(id: id, kind: kind, label: label.isEmpty ? (kind == .magpie ? "Magpie" : "Custom") : label,
            base: base, format: format, migratedKeyID: existing?.base == base ? existing?.migratedKeyID : nil)
        // A manually saved Base URL edit is a change to the same connection.
        // Keep the old host-scoped Keychain entry private, copying its value
        // to the new scope only on this explicit Save and only if no replacement was entered.
        let replacement = !secret.isEmpty ? secret : existing.flatMap { $0.base == base ? nil : $0.key }
        if let replacement, !Credentials.save(replacement, id: connection.keyID) {
            throw ConnectionFailure("provider-key-write")
        }
        if let idx = custom.firstIndex(where: { $0.id == id }) { custom[idx] = connection }
        else { custom.append(connection) }
        if let encoded = try? JSONEncoder().encode(custom) { UserDefaults.standard.set(encoded, forKey: Self.defaultsKey) }
        return connection
    }
}

func validModelID(_ id: String) -> Bool {
    !id.isEmpty && id.utf8.count <= 256 &&
        !id.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0) })
}

func validMagpieModelID(_ id: String) -> Bool {
    guard validModelID(id) else { return false }
    let parts = id.lowercased().split(separator: "/", omittingEmptySubsequences: false)
    return parts.count >= 2 && parts.allSatisfy { !$0.isEmpty } &&
        !["group", "groups", "router", "routing"].contains(String(parts[0]))
}
