import CoreFoundation
import Foundation
import ImageIO
import Photos
import UniformTypeIdentifiers

/// Image-only bridge to the user's saved Magpie connection. No chat, credential export, or external image fetches.
enum DeckMagpieImages {
    typealias JSON = [String: Any]
    static let defaultModel = "codex/gpt-image-2"
    static let maxCount = 4
    private static let maxInputBytes = 8 * 1024 * 1024
    private static let maxOutputBytes = 18 * 1024 * 1024
    private static let maxReplyBytes = 48 * 1024 * 1024
    private static let maxPixels = 4096 * 4096

    struct Failure: Error {
        let code: String
        init(_ code: String) { self.code = code }
    }
    private struct Image {
        let bytes: Data
        let mime: String
        let ext: String
        let width: Int
        let height: Int
        let alpha: Bool
        let orientation: Int
    }

    static func list(_ connection: ModelConnection, using session: URLSession) async throws -> [[String: String]] {
        guard connection.kind == .magpie, let url = connection.endpoint("models"),
              var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { throw Failure("image-not-configured") }
        parts.queryItems = [URLQueryItem(name: "kind", value: "image")]
        guard let endpoint = parts.url else { throw Failure("image-not-configured") }
        let key = try savedKey(connection)
        var request = endpointRequest(endpoint, key: key, timeout: 12)
        request.httpMethod = "GET"
        let (status, bytes) = try await exchange(request, limit: 2_000_000, operation:.imageCatalog, using: session)
        guard status == 200 else { throw rejection(status) ?? Failure("image-catalog") }
        guard let body = try? JSONSerialization.jsonObject(with: bytes) as? JSON,
              let data = body["data"] as? [JSON] else { throw Failure("image-catalog") }
        var seen = Set<String>()
        return data.prefix(1500).compactMap { item in
            guard let id = item["id"] as? String, validImageModel(id), seen.insert(id).inserted,
                  !["chat", "video", "embedding", "rerank", "speech", "transcription"].contains(item["kind"] as? String ?? ""),
                  item["object"] as? String != "error" else { return nil }
            let raw = (item["display_name"] as? String) ?? (item["name"] as? String) ?? id
            let name = raw.components(separatedBy: .controlCharacters).joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
            return ["id": id, "name": name.isEmpty ? id : String(name.prefix(100))]
        }
    }

    static func run(_ input: JSON, connection: ModelConnection, using session: URLSession) async throws -> JSON {
        let (request, count) = try prepare(input, connection: connection)
        // A single application POST only. A transport error after this point cannot prove that no generation occurred.
        let (status, bytes) = try await exchange(request, limit: maxReplyBytes, operation:request.url?.lastPathComponent == "edits" ? .imageEdit : .imageGenerate, using: session)
        guard status == 200 else { throw rejection(status) ?? Failure("image-outcome-uncertain") }
        guard let body = try? JSONSerialization.jsonObject(with: bytes) as? JSON else { throw Failure("image-result-unavailable") }
        return try decodeReply(body, count: count)
    }

    static func validImageResult(_ encoded:String) -> Bool {
        autoreleasepool { decode(encoded,maximum:maxOutputBytes) != nil }
    }

    static func decodeReply(_ body: JSON, count: Int) throws -> JSON {
        guard let results = body["data"] as? [JSON], !results.isEmpty else { throw Failure("image-result-unavailable") }
        var images: [JSON] = []
        for item in results.prefix(maxCount) {
            let image: Image? = autoreleasepool {
                if let encoded = item["b64_json"] as? String {
                    return decode(encoded, maximum: maxOutputBytes)
                }
                // A data URL returned inline is allowed; arbitrary external URLs are never loaded.
                if let inline = item["url"] as? String { return dataURL(inline, maximum: maxOutputBytes) }
                return nil
            }
            guard let image else { continue }
            images.append(["dataUrl": "data:\(image.mime);base64,\(image.bytes.base64EncodedString())",
                           "width": image.width, "height": image.height])
        }
        guard !images.isEmpty else { throw Failure("image-result-unavailable") }
        var output: JSON = ["images": images]
        if images.count != count { output["partial"] = true }
        if images.count != results.count || images.count > count { output["unavailableImages"] = true }
        if let usage = body["usage"] as? JSON {
            let fields = ["input_tokens", "output_tokens", "total_tokens", "text_tokens", "image_tokens", "cached_tokens"]
            func numericFields(_ source: JSON) -> JSON {
                source.reduce(into: JSON()) { mapped, pair in
                    if fields.contains(pair.key), let value = whole(pair.value), (0...1_000_000_000).contains(value) {
                        mapped[pair.key] = value
                    }
                }
            }
            var clean = numericFields(usage)
            for detail in ["input_tokens_details", "output_tokens_details"] {
                if let item = usage[detail] as? JSON {
                    let nested = numericFields(item)
                    if !nested.isEmpty { clean[detail] = nested }
                }
            }
            if !clean.isEmpty { output["usage"] = clean }
        }
        return output
    }

    // GIF is export-only: do not relax the single-raster provider input,
    // edit mask, or Magpie output decoder. Keep the file byte-for-byte.
    private static func exportGIF(_ raw: String) -> Data? {
        let prefix = "data:image/gif;base64,"
        let limit = 8 * 1024 * 1024
        guard raw.hasPrefix(prefix), raw.utf8.count <= prefix.count + (limit + 2) / 3 * 4,
              let bytes = Data(base64Encoded: String(raw.dropFirst(prefix.count))),
              bytes.count <= limit, bytes.starts(with: Data("GIF89a".utf8)), bytes.last == 0x3b,
              let reader = CGImageSourceCreateWithData(bytes as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetType(reader) as String? == UTType.gif.identifier,
              CGImageSourceGetStatus(reader) == .statusComplete else { return nil }
        let frames = CGImageSourceGetCount(reader)
        guard (2...100).contains(frames) else { return nil }
        var pixels = 0
        for index in 0..<frames {
            guard let props = CGImageSourceCopyPropertiesAtIndex(reader, index, nil) as? [CFString: Any],
                  let w = whole(props[kCGImagePropertyPixelWidth]), let h = whole(props[kCGImagePropertyPixelHeight]),
                  (1...640).contains(w), (1...640).contains(h) else { return nil }
            pixels += w * h
            guard pixels <= 16_000_000 else { return nil }
        }
        guard CGImageSourceCreateImageAtIndex(reader, 0, nil) != nil,
              CGImageSourceCreateImageAtIndex(reader, frames - 1, nil) != nil else { return nil }
        return bytes
    }

    static func exportFile(_ dataURL: String) throws -> URL {
        let bytes: Data
        let ext: String
        if dataURL.hasPrefix("data:image/gif;base64,") {
            guard let gif = exportGIF(dataURL) else { throw Failure("image-export") }
            bytes = gif; ext = "gif"
        } else {
            guard let image = self.dataURL(dataURL, maximum: maxOutputBytes) else { throw Failure("image-export") }
            bytes = image.bytes; ext = image.ext
        }
        let url = FileManager.default.temporaryDirectory.appending(path: "ShuHengChat-" + UUID().uuidString + "." + ext)
        try bytes.write(to: url, options: [.atomic, .completeFileProtectionUnlessOpen])
        return url
    }

    /// Called only in response to the gallery's Save action. No permission to read Photos is requested.
    static func saveToPhotos(_ dataURL: String) async throws {
        let file = try exportFile(dataURL)
        defer { try? FileManager.default.removeItem(at: file) }

        var access = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        if access == .notDetermined { access = await PHPhotoLibrary.requestAuthorization(for: .addOnly) }
        guard access == .authorized || access == .limited else { throw Failure("image-photos-denied") }

        do {
            // Use the original validated raster file; do not round-trip through UIImage/JPEG,
            // which can remove alpha and change the file the user deliberately chose to save.
            try await PHPhotoLibrary.shared().performChanges {
                let asset = PHAssetCreationRequest.forAsset()
                asset.addResource(with: .photo, fileURL: file, options: nil)
            }
        } catch {
            let current = PHPhotoLibrary.authorizationStatus(for: .addOnly)
            if current == .denied || current == .restricted { throw Failure("image-photos-denied") }
            throw Failure("image-export")
        }
    }

    private static func validImageModel(_ id: String) -> Bool {
        guard validMagpieModelID(id) else { return false }
        return !id.split(separator: "/").dropLast().contains(where: { ["group", "groups", "router", "routing"].contains($0.lowercased()) })
    }

    private static func savedKey(_ connection: ModelConnection) throws -> String {
        guard connection.kind == .magpie, let key = connection.key, !key.isEmpty else { throw Failure("image-not-configured") }
        return key
    }

    private static func endpointRequest(_ url: URL, key: String, timeout: TimeInterval) -> URLRequest {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        // Magpie gateway endpoints use bearer auth whether its text Connection format is Anthropic or OpenAI.
        request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("ShuHengChat", forHTTPHeaderField: "User-Agent")
        return request
    }

    private static func whole(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        return Int(exactly: number.doubleValue)
    }

    private static func validSize(_ size: String) -> Bool {
        if ["auto", "1K", "2K", "4K"].contains(size) { return true }
        guard size.count <= 12 else { return false }
        if size.range(of: #"^[1-9][0-9]?:[1-9][0-9]?$"#, options: .regularExpression) != nil { return true }
        guard size.range(of: #"^[1-9][0-9]{1,3}x[1-9][0-9]{1,3}$"#, options: .regularExpression) != nil else { return false }
        let numbers = size.split(separator: "x").compactMap { Int($0) }
        return numbers.count == 2 && numbers.allSatisfy { (64...4096).contains($0) }
    }

    private static func prepare(_ input: JSON, connection: ModelConnection) throws -> (URLRequest, Int) {
        guard let rawPrompt = input["prompt"] as? String, rawPrompt.utf8.count <= 20_000,
              let count = whole(input["n"]), (1...maxCount).contains(count) else { throw Failure("image-invalid") }
        let prompt = rawPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty, !prompt.unicodeScalars.contains(where: { $0.value == 0 }) else { throw Failure("image-invalid") }
        let model = input["model"] as? String ?? defaultModel
        guard validImageModel(model) else { throw Failure("image-invalid") }
        var fields: [String: String] = ["model": model, "prompt": prompt, "response_format": "b64_json"]
        if let size = input["size"] {
            guard let size = size as? String, validSize(size) else { throw Failure("image-invalid") }
            fields["size"] = size
        }
        if let complexity = input["complexity"] {
            guard let complexity = complexity as? String,
                  ["low", "medium", "high"].contains(complexity) else { throw Failure("image-invalid") }
            if model.split(separator: "/").first?.lowercased() != "codex" { fields["complexity"] = complexity }
        }
        if let background = input["background"] {
            guard let background = background as? String,
                  ["transparent", "opaque"].contains(background) else { throw Failure("image-invalid") }
            fields["background"] = background
            if background == "transparent" { fields["output_format"] = "png" }
        }
        var source: Image?
        var mask: Image?
        if let value = input["source"] {
            guard let raw = value as? String, let valid = dataURL(raw, maximum: maxInputBytes) else { throw Failure("image-invalid-source") }
            source = valid
        }
        if let value = input["mask"] {
            guard let source, let raw = value as? String, let valid = dataURL(raw, maximum: maxInputBytes),
                  valid.mime == "image/png", valid.alpha, valid.width == source.width, valid.height == source.height,
                  source.orientation == 1, valid.orientation == 1 else {
                throw Failure("image-invalid-mask")
            }
            mask = valid
        }
        if let rawRegion = input["region"] {
            guard mask != nil, let parts = rawRegion as? [Any], parts.count == 4 else { throw Failure("image-invalid-mask") }
            let bounds = parts.compactMap { whole($0) }
            guard bounds.count == 4, bounds.allSatisfy({ (0...1000).contains($0) }), bounds[0] < bounds[2],
                  bounds[1] < bounds[3] else { throw Failure("image-invalid-mask") }
            let fractions = bounds.map { String(Double($0) / 10) }
            let location = "left \(fractions[0])%, top \(fractions[1])%, right \(fractions[2])%, bottom \(fractions[3])%"
            fields["prompt"] = prompt + "\n\nApply the requested edit only in the transparent region of the supplied alpha mask. Its bounding box in the source is \(location), measured from the upper-left. Use the alpha mask within that box, not the entire box. Preserve all unmasked artwork, including any similar-looking objects elsewhere."
        }
        guard let endpoint = connection.endpoint(source == nil ? "images/generations" : "images/edits") else {
            throw Failure("image-not-configured")
        }
        var request = endpointRequest(endpoint, key: try savedKey(connection), timeout: 360)
        request.httpMethod = "POST"
        if let source {
            let boundary = "ShuHengChat-" + UUID().uuidString
            var data = Data()
            func append(_ text: String) { data.append(Data(text.utf8)) }
            func add(_ image: Image, name: String) {
                append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"; filename=\"\(name).\(image.ext)\"\r\nContent-Type: \(image.mime)\r\n\r\n")
                data.append(image.bytes)
                append("\r\n")
            }
            fields["n"] = String(count)
            for (key, value) in fields.sorted(by: { $0.key < $1.key }) {
                append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n")
            }
            add(source, name: "image")
            if let mask { add(mask, name: "mask") }
            append("--\(boundary)--\r\n")
            request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
            request.httpBody = data
        } else {
            var data: JSON = fields
            data["n"] = count
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: data)
        }
        return (request, count)
    }

    /// Validates the original request first; MCP has no mask argument.
    static func mcpArguments(_ input: JSON, connection: ModelConnection) throws -> (JSON, Int)? {
        guard input["mask"] == nil, input["region"] == nil else { return nil }
        let (_, count) = try prepare(input, connection: connection)
        var args: JSON = [
            "model": input["model"] as? String ?? defaultModel,
            "prompt": (input["prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            "n": count,
        ]
        if let source = input["source"] as? String { args["reference_images"] = [source] }
        if let size = input["size"] as? String {
            if ["1K","2K","4K"].contains(size) { args["resolution"] = size }
            else if size != "auto" { args["size"] = size }
        }
        if let bg = input["background"] as? String { args["background"] = bg }
        if let complexity = input["complexity"] as? String { args["complexity"] = complexity }
        return (args,count)
    }

    private static func rejection(_ status: Int) -> Failure? {
        switch status {
        case 400, 405, 413, 415, 422: return Failure("image-rejected")
        case 401, 403: return Failure("image-auth")
        case 402: return Failure("image-quota")
        case 404: return Failure("image-model")
        case 429: return Failure("image-rate")
        case 300..<400: return Failure("image-redirect")
        default: return nil
        }
    }

    static func exchange(_ request: URLRequest, limit: Int, operation:DeckDiagnostics.Operation, using session: URLSession) async throws -> (Int, Data) {
        do {
            let (stream, response) = try await DeckDiagnostics.network(operation,method:request.httpMethod.flatMap(DeckDiagnostics.Method.init(rawValue:))) { try await session.bytes(for:request) }
            // The shared session has an explicit NoRedirect delegate and no credential or cookie storage.
            guard let http = response as? HTTPURLResponse, http.url == request.url else { throw Failure("image-outcome-uncertain") }
            guard http.statusCode == 200 else { return (http.statusCode, Data()) }
            if http.expectedContentLength > Int64(limit) { throw Failure("image-result-unavailable") }
            var bytes = Data()
            var chunk = Data()
            chunk.reserveCapacity(8192)
            for try await byte in stream {
                guard bytes.count + chunk.count < limit else { throw Failure("image-result-unavailable") }
                chunk.append(byte)
                if chunk.count == 8192 { bytes.append(chunk); chunk.removeAll(keepingCapacity: true) }
            }
            bytes.append(chunk)
            return (http.statusCode, bytes)
        } catch let failure as Failure { throw failure }
        catch let error as URLError {
            if error.code == .timedOut { throw Failure("image-timeout") }
            throw Failure("image-network")
        } catch { throw Failure("image-network") }
    }

    private static func dataURL(_ raw: String, maximum: Int) -> Image? {
        guard raw.utf8.count <= maximum * 4 / 3 + 32,
              let comma = raw.firstIndex(of: ","),
              let declared = ["data:image/png;base64": "image/png", "data:image/jpeg;base64": "image/jpeg",
                              "data:image/webp;base64": "image/webp"][String(raw[..<comma])],
              let image = decode(String(raw[raw.index(after: comma)...]), maximum: maximum),
              image.mime == declared else { return nil }
        return image
    }

    private static func decode(_ encoded: String, maximum: Int) -> Image? {
        guard !encoded.isEmpty, encoded.utf8.count <= ((maximum + 2) / 3) * 4,
              let bytes = Data(base64Encoded: encoded), !bytes.isEmpty, bytes.count <= maximum,
              let reader = CGImageSourceCreateWithData(bytes as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetCount(reader) == 1, CGImageSourceGetStatus(reader) == .statusComplete,
              let type = CGImageSourceGetType(reader) as String?,
              let properties = CGImageSourceCopyPropertiesAtIndex(reader, 0, nil) as? [CFString: Any],
              let width = whole(properties[kCGImagePropertyPixelWidth]),
              let height = whole(properties[kCGImagePropertyPixelHeight]),
              (1...4096).contains(width), (1...4096).contains(height), width * height <= maxPixels,
              let raster = CGImageSourceCreateImageAtIndex(reader, 0, nil) else { return nil }
        let mime: String
        let ext: String
        switch type {
        case UTType.png.identifier: mime = "image/png"; ext = "png"
        case UTType.jpeg.identifier: mime = "image/jpeg"; ext = "jpg"
        case UTType.webP.identifier: mime = "image/webp"; ext = "webp"
        default: return nil
        }
        let alpha = [CGImageAlphaInfo.first, .last, .premultipliedFirst, .premultipliedLast, .alphaOnly].contains(raster.alphaInfo)
        return Image(bytes: bytes, mime: mime, ext: ext, width: width, height: height, alpha: alpha,
                     orientation: whole(properties[kCGImagePropertyOrientation]) ?? 1)
    }
}
