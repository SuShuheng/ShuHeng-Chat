import CryptoKit
import Foundation
import Security

enum ProviderMode: String, Codable, CaseIterable, Identifiable {
    case official, custom
    var id: String { rawValue }
    var label: String { self == .official ? "DeepSeek 官方 API" : "自定义服务商" }
}
enum APIFormat: String, Codable, CaseIterable, Identifiable {
    case messages, completions, responses
    var id: String { rawValue }
    var label: String {
        switch self {
        case .messages: "Anthropic Messages"
        case .completions: "OpenAI Chat Completions"
        case .responses: "OpenAI Responses"
        }
    }
    var route: String {
        switch self {
        case .messages: "messages"
        case .completions: "chat/completions"
        case .responses: "responses"
        }
    }
}

struct Provider: Codable, Equatable {
    var mode: ProviderMode = .official
    var officialModel = "deepseek-flash"
    var base = ""
    var customModel = ""
    var format: APIFormat = .completions

    var model: String { mode == .official ? officialModel : customModel }
    var baseURL: URL? {
        if mode == .official { return URL(string: "https://api.deepseek.com") }
        return Self.validatedBase(base)
    }
    var endpoint: URL? {
        guard let baseURL else { return nil }
        if mode == .official { return baseURL.appending(path: "anthropic/v1/messages") }
        let route = format.route
        if baseURL.path.hasSuffix("/" + route) { return baseURL }
        let prefix = baseURL.path.isEmpty ? baseURL.appending(path: "v1") : baseURL
        return prefix.appending(path: route)
    }
    var keyID: String? {
        guard let baseURL else { return nil }
        let scope = mode.rawValue + "|" + baseURL.absoluteString
        return SHA256.hash(data: Data(scope.utf8)).map { String(format: "%02x", $0) }.joined()
    }
    var key: String? { keyID.flatMap(Credentials.read) }
    var configured: Bool { endpoint != nil && !model.isEmpty && (mode == .custom || key != nil) }

    static func validatedBase(_ input: String) -> URL? {
        guard let parts = URLComponents(string: input.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = parts.scheme?.lowercased(), let host = parts.host?.lowercased(), !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              parts.port.map({ (1...65535).contains($0) }) ?? true,
              !parts.path.split(separator: "/").contains(where: { $0 == "." || $0 == ".." }),
              scheme == "https" || (scheme == "http" && isPrivate(host))
        else { return nil }
        var normalized = parts
        normalized.scheme = scheme
        normalized.host = host
        while normalized.path.hasSuffix("/") { normalized.path.removeLast() }
        return normalized.url
    }

    private static func isPrivate(_ host: String) -> Bool {
        if host == "localhost" || host.hasSuffix(".local") { return true }
        let parts = host.split(separator: ".")
        let ip = parts.compactMap { UInt8($0) }
        guard parts.count == 4, ip.count == 4 else { return false }
        return ip[0] == 10 || ip[0] == 127 ||
            (ip[0] == 192 && ip[1] == 168) ||
            (ip[0] == 172 && (16...31).contains(ip[1]))
    }
}

enum Credentials {
    static let service = "top.sushuheng.seekdeck.providers"
    static func query(_ id: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service, kSecAttrAccount as String: id]
    }
    static func read(_ id: String) -> String? {
        var q = query(id)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func save(_ value: String, id: String) -> Bool {
        guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        let q = query(id)
        let data = Data(value.utf8)
        let status = SecItemUpdate(q as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecSuccess { return true }
        if status != errSecItemNotFound { return false }
        var add = q
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
    }
}
