import Foundation
import SwiftUI
import UIKit
import WebKit

/// Magpie upstream internal/gateway/join.go: password-minted, non-admin gateway key.
enum MagpieJoin {
    static func origin(_ raw: String) -> URL? {
        let input = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !input.isEmpty, input.utf8.count <= 2048,
              !input.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
        // Prefer HTTPS. Bare private IPv4, localhost and .local may use LAN HTTP.
        let hasScheme = input.contains("://")
        let lan = hasScheme ? nil : Provider.validatedBase("http://" + input)
        guard let url = hasScheme ? Provider.validatedBase(input) : (lan ?? Provider.validatedBase("https://" + input)),
              var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        // Allow pasting the native Join URL or API root, but never use an arbitrary credential path.
        guard ["", "/", "/join", "/v1"].contains(parts.path) else { return nil }
        parts.path = ""
        return parts.url
    }

    @MainActor static var deviceLabel: String {
        let device = UIDevice.current
        let cleaned = device.name.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
        return "书蘅Chat-" + String((cleaned.isEmpty ? device.model : cleaned).prefix(100))
    }

    static func enroll(origin: URL, password: String, name: String, using session: URLSession) async throws -> (String, [HTTPCookie]) {
        // Privacy: no password in URL, no retry on ambiguous results (a retry mints another key).
        guard !password.isEmpty, password.utf8.count <= 4096 else { throw ConnectionFailure("magpie-join-password") }
        let endpoint = origin.appending(path: "v1/magpie/join")
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 25)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        // Identify the actual native app. Magpie distinguishes native clients from
        // browser pages and applies its Origin/Host rule to the latter.
        request.setValue("ShuHengChat/" + (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1"),
                         forHTTPHeaderField: "User-Agent")
        request.httpBody = try JSONEncoder().encode(["password": password, "name": name])
        let (stream, response) = try await DeckDiagnostics.network(.joinEnroll,method:.POST) { try await session.bytes(for:request) }
        guard let http = response as? HTTPURLResponse else { throw ConnectionFailure("magpie-join-unavailable") }
        guard !(300..<400).contains(http.statusCode) else { throw ConnectionFailure("magpie-join-route") }
        // The shared URLSession refuses redirects before any credential is resent.
        // Canonical URL comparison avoids spurious differences in URL representation.
        guard let got = http.url.flatMap({ URLComponents(url:$0, resolvingAgainstBaseURL:false) }),
              let expected = URLComponents(url:endpoint, resolvingAgainstBaseURL:false),
              got.scheme == expected.scheme, got.host == expected.host,
              (got.port ?? (got.scheme == "https" ? 443 : 80)) == (expected.port ?? (expected.scheme == "https" ? 443 : 80)),
              got.path == expected.path, got.query == nil
        else { throw ConnectionFailure("magpie-join-route") }
        if http.statusCode == 429 { throw ConnectionFailure("magpie-join-rate") }
        let responseType = http.value(forHTTPHeaderField: "Content-Type")?.lowercased() ?? ""
        guard responseType.contains("application/json") else { throw ConnectionFailure("magpie-join-route") }
        var bytes = Data()
        for try await byte in stream {
            guard bytes.count < 32_768 else { throw ConnectionFailure("magpie-join-response") }
            bytes.append(byte)
        }
        switch http.statusCode {
        case 200, 201: break
        case 401: throw ConnectionFailure("magpie-join-password")
        case 403:
            let error = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any]
            let message = (error?["error"] as? [String: Any])?["message"] as? String
            throw ConnectionFailure(message?.contains("MAGPIE_PUBLIC_URL") == true ? "magpie-join-host" : "magpie-join-forbidden")
        case 404, 405: throw ConnectionFailure("magpie-join-disabled")
        default: throw ConnectionFailure("magpie-join-unavailable")
        }
        struct Joined: Decodable { let key: String }
        guard let result = try? JSONDecoder().decode(Joined.self, from: bytes),
              result.key.hasPrefix("sk-magpie-"), result.key.utf8.count <= 512,
              !result.key.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0) })
        else { throw ConnectionFailure("magpie-join-response") }
        let headers = http.allHeaderFields.reduce(into: [String: String]()) { out, entry in
            if let k = entry.key as? String, let v = entry.value as? String { out[k] = v }
        }
        // Upstream doesn't issue cookies. Preserve any real same-host cookies issued by this deployment; never invent a session cookie or store the secret in one.
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: headers, for: endpoint).filter {
            $0.domain.caseInsensitiveCompare(origin.host ?? "") == .orderedSame
        }
        return (result.key, cookies)
    }
}

/// A separate persistent browser without the privileged chat script bridge.
struct MagpieJoinBrowser: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Navigation { Navigation(origin: url) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.load(URLRequest(url: url))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    final class Navigation: NSObject, WKNavigationDelegate {
        let origin: URL
        init(origin: URL) { self.origin = origin }

        func webView(_ view: WKWebView, decidePolicyFor navigation: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard navigation.targetFrame?.isMainFrame == true, let url = navigation.request.url,
                  let a = URLComponents(url: url, resolvingAgainstBaseURL: false),
                  let b = URLComponents(url: origin, resolvingAgainstBaseURL: false),
                  a.host?.lowercased() == b.host?.lowercased(), a.scheme == b.scheme, a.port == b.port,
                  a.user == nil, a.password == nil else { decisionHandler(.cancel); return }
            decisionHandler(.allow)
        }
    }
}
