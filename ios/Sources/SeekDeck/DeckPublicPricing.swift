import Foundation

private final class PricingNoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum DeckPublicPricing {
    // No provider URLs, model IDs, chat content, API keys, cookies, or account credentials
    // are sent. Only these public-document GETs are allowed; redirects are not followed.
    private static let urls = [
        "deepseek": "https://api-docs.deepseek.com/zh-cn/quick_start/pricing/",
        "deepseek-usd": "https://api-docs.deepseek.com/quick_start/pricing/",
        "openai": "https://developers.openai.com/api/docs/pricing.md",
        "anthropic": "https://platform.claude.com/docs/en/about-claude/pricing",
        "gemini": "https://ai.google.dev/gemini-api/docs/pricing.md",
        "minimax": "https://platform.minimax.io/docs/pricing/overview",
        "glm": "https://docs.z.ai/guides/overview/pricing",
        "qwen": "https://help.aliyun.com/zh/model-studio/qwen3-6-flash",
        "openrouter": "https://openrouter.ai/api/v1/models",
    ]
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 14
        return URLSession(configuration: config, delegate: PricingNoRedirect(), delegateQueue: nil)
    }()

    static func read(_ source: String) async throws -> String {
        guard let text = urls[source], let url = URL(string: text) else { throw URLError(.unsupportedURL) }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue(source == "openrouter" ? "application/json" : "text/markdown,text/html,text/plain",
                         forHTTPHeaderField: "Accept")
        let (stream, response) = try await DeckDiagnostics.network(source=="openrouter" ? .pricingOpenRouter : .pricingOfficial,method:.GET) { try await session.bytes(for:request) }
        guard let response = response as? HTTPURLResponse, response.statusCode == 200,
              let contentType = response.value(forHTTPHeaderField: "Content-Type")?.lowercased(),
              source == "openrouter" ? contentType.contains("json") :
                contentType.hasPrefix("text/") else { throw URLError(.badServerResponse) }
        let limit = 6 * 1024 * 1024
        var data = Data()
        for try await byte in stream {
            if data.count >= limit { throw URLError(.dataLengthExceedsMaximum) }
            data.append(byte)
        }
        guard let result = String(data: data, encoding: .utf8) else { throw URLError(.cannotDecodeContentData) }
        return result
    }
}
