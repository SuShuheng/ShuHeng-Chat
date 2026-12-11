import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The storage PUT uses the exact signed URL, but no MinerU Token, cookies,
/// form fields, or non-empty Content-Type. OSS V1 includes Content-Type in
/// the signature even when the signer expects it to be empty.
enum MinerUUpload {
    enum Rejection: String, Error {
        case uploadSignatureRejected, uploadExpired, uploadRedirect, uploadForbidden, uploadServerError,
             uploadNotConfirmed, uploadEndpoint, uploadHTTP
    }

    static func request(_ url: URL, timeout: TimeInterval) -> URLRequest {
        var request = URLRequest(url:url, timeoutInterval:timeout)
        request.httpMethod = "PUT"
        // URL loading stacks may supply a default when the header is absent.
        // An explicitly empty header has the same canonical V1 signing value.
        request.setValue("", forHTTPHeaderField:"Content-Type")
        return request
    }

    static func rejection(status: Int, body: Data) -> Rejection {
        // Classify known XML codes only. Never return raw XML, signed URL,
        // storage credentials, or any document data to the WebView.
        let raw = String(decoding:body.prefix(8_192),as:UTF8.self)
        if status==403 && raw.contains("<Code>SignatureDoesNotMatch</Code>") { return .uploadSignatureRejected }
        if status==403 && (raw.contains("<Code>RequestTimeTooSkewed</Code>") ||
            raw.contains("<Code>RequestExpired</Code>") || raw.contains("<Message>Request has expired.</Message>")) {
            return .uploadExpired
        }
        switch status {
        case 300..<400: return .uploadRedirect
        case 401,403: return .uploadForbidden
        case 500..<600: return .uploadServerError
        default: return .uploadHTTP
        }
    }

    static func send(_ url: URL, source: URL, lightweight: Bool, network: URLSession) async throws -> (Data, URLResponse) {
        var put = request(url,timeout:lightweight ? 90 : 120)
        if lightweight {
            // Bounded at 10 MB by the planner; avoid CFNetwork's file-upload
            // MIME inference path for lightweight files. Fixed Data length,
            // no chunked upload or multipart wrapping.
            let bytes = try Data(contentsOf:source,options:.mappedIfSafe)
            guard (1...10_000_000).contains(bytes.count) else { throw Rejection.uploadHTTP }
            put.httpBody = bytes
            return try await DeckDiagnostics.network(.mineruStoragePut,method:.PUT) { try await network.data(for:put) }
        }
        // Precision accepts larger files and must stay file-backed.
        return try await DeckDiagnostics.network(.mineruStoragePut,method:.PUT) { try await network.upload(for:put,fromFile:source) }
    }
}
