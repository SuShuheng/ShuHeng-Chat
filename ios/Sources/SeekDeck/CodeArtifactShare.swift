import Foundation
#if canImport(UIKit) && canImport(ImageIO)
import ImageIO
import UniformTypeIdentifiers
import UIKit
#endif

/// User-initiated exports only. Bridge inputs never supply directories, remote
/// URLs, UTI identifiers, or paths, and source text is never evaluated here.
enum CodeArtifactShare {
    static let maximumSourceBytes = 1024 * 1024
    static let maximumPNGBytes = 12 * 1024 * 1024
    static let maximumPNGAxis = 4096
    private static let sourceExtensions: Set<String> = [
        "txt","md","markdown","mmd","html","htm","svg","xml","css","scss","sass","less",
        "js","mjs","cjs","jsx","ts","tsx","json","jsonc","yaml","yml","toml","ini","env",
        "csv","tsv","sql","sh","bash","zsh","py","rb","php","java","kt","kts","scala",
        "swift","c","h","cc","cpp","cxx","hh","hpp","cs","rs","go","dart","lua","r","m",
        "mm","vue","svelte","astro","ps1","bat","cmd","diff","patch","log","tex",
        "ipynb","dockerfile","gradle","properties","proto","graphql","ex","exs","erl",
        "clj","cljs","fs","v","zig","asm","pl"
    ]
    private static let typedExtensions: [String: Set<String>] = [
        "text/html":["html","htm"],
        "image/svg+xml":["svg"],
        "text/css":["css"],
        "text/javascript":["js","mjs","cjs","jsx"],
        "application/javascript":["js","mjs","cjs","jsx"],
        "text/typescript":["ts","tsx"],
        "application/typescript":["ts","tsx"],
        "application/json":["json","jsonc","ipynb"],
        "application/xml":["xml"],
        "text/xml":["xml"],
        "text/markdown":["md","markdown"],
        "text/csv":["csv"],
        "text/tab-separated-values":["tsv"],
        "application/yaml":["yaml","yml"],
        "text/yaml":["yaml","yml"],
        "application/sql":["sql"],
    ]

    struct Export {
        let file: URL
        let directory: URL
    }

    /// Names remain readable, but may not hide files, contain control or path
    /// characters, or choose an extension incompatible with the advertised MIME.
    static func filename(_ raw: String, mime: String) -> String? {
        guard raw.utf8.count <= 180,
              !raw.contains("/"), !raw.contains("\\"), !raw.contains(":"),
              !raw.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) ||
                  CharacterSet.illegalCharacters.contains($0) || $0.properties.generalCategory == .format })
        else { return nil }
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !name.hasPrefix("."), !name.hasSuffix(".") else { return nil }
        let ext = (name as NSString).pathExtension.lowercased()
        switch mime {
        case "image/png": return ext == "png" ? name : nil
        case "text/plain": return sourceExtensions.contains(ext) ? name : nil
        default: return typedExtensions[mime]?.contains(ext) == true ? name : nil
        }
    }

    static func sourceBytes(_ text: String) -> Data? {
        let count = text.utf8.count
        guard count > 0, count <= maximumSourceBytes,
              !text.utf8.contains(0) else { return nil }
        return Data(text.utf8)
    }

    static func pngBase64(_ input: String) -> Data? {
        let prefix = "data:image/png;base64,"
        let encoded = input.hasPrefix(prefix) ? input.dropFirst(prefix.count) : input[...]
        guard !encoded.isEmpty, encoded.utf8.count <= (maximumPNGBytes + 2) / 3 * 4,
              let bytes = Data(base64Encoded: String(encoded)), bytes.count <= maximumPNGBytes,
              bytes.base64EncodedString() == encoded,
              bytes.starts(with: [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]) else { return nil }
        return bytes
    }

    #if canImport(UIKit) && canImport(ImageIO)
    static func validatedPNG(_ input: String) -> Data? {
        guard let bytes = pngBase64(input),
              let source = CGImageSourceCreateWithData(bytes as CFData,
                      [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetType(source) as String? == UTType.png.identifier,
              CGImageSourceGetStatus(source) == .statusComplete,
              CGImageSourceGetCount(source) == 1,
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString:Any],
              let width = props[kCGImagePropertyPixelWidth] as? Int,
              let height = props[kCGImagePropertyPixelHeight] as? Int,
              (1...maximumPNGAxis).contains(width), (1...maximumPNGAxis).contains(height),
              CGImageSourceCreateImageAtIndex(source, 0, nil) != nil else { return nil }
        return bytes
    }

    @MainActor
    static func copyPNG(_ value: String) -> Bool {
        guard let bytes = validatedPNG(value) else { return false }
        UIPasteboard.general.setItems([[UTType.png.identifier: bytes]], options: [.localOnly: true])
        return true
    }

    static func create(_ payload: [String:Any]) -> Export? {
        guard let name = payload["name"] as? String, let mime = payload["mime"] as? String,
              let leaf = filename(name, mime: mime) else { return nil }
        let data: Data?
        if mime == "image/png" {
            guard payload["text"] == nil, let png = payload["png"] as? String else { return nil }
            data = validatedPNG(png)
        } else {
            guard payload["png"] == nil, let text = payload["text"] as? String else { return nil }
            data = sourceBytes(text)
        }
        guard let data else { return nil }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("ShuHengChat-code-"+UUID().uuidString,
                                                                                      isDirectory: true)
        let file = directory.appendingPathComponent(leaf, isDirectory: false)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
            try data.write(to: file, options: [.atomic,.completeFileProtectionUnlessOpen])
            return Export(file:file,directory:directory)
        } catch {
            try? FileManager.default.removeItem(at: directory)
            return nil
        }
    }
    #endif
}
