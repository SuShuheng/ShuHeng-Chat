import Foundation

enum DeckLogFilename {
    private static func segment(_ source:String, fallback:String) -> String {
        let result=String(source.prefix(40).map { ch -> Character in
            ch.isASCII && (ch.isLetter || ch.isNumber || ch == "." || ch == "-" || ch == "_") ? ch : "_"
        })
        return result.isEmpty ? fallback : result
    }

    static func make(version:String?,build:String?,date:Date) -> String {
        let timestamp=ISO8601DateFormatter().string(from:date).replacingOccurrences(of:":",with:"-")
        return "ShuHengChat-\(segment(version ?? "",fallback:"unknown"))-\(segment(build ?? "",fallback:"unknown"))-\(timestamp).log"
    }
}
