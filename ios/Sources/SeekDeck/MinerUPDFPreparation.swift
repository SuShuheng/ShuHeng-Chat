import Foundation
import PDFKit

enum MinerUPDFPreparation {
    enum HistoryError: Error { case invalidPageRange }

    struct Part {
        let url: URL
        let pages: ClosedRange<Int>
    }

    static func count(_ pdf: PDFDocument?) throws -> Int {
        guard let pdf, pdf.pageCount > 0 else { throw MinerUDocument.Failure.unreadable }
        if pdf.isLocked { throw MinerUDocument.Failure.locked }
        return pdf.pageCount
    }

    // Only used when replaying a legacy local attachment with a saved page selection.
    static func selected(_ spec: String?, count: Int) throws -> ClosedRange<Int> {
        guard let spec, !spec.isEmpty else { return 1...count }
        let parts = spec.split(separator: "-", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count), let start = Int(parts[0]), let end = Int(parts[parts.count-1]),
              start >= 1, end >= start, end <= count else { throw HistoryError.invalidPageRange }
        return start...end
    }

    static func light(_ source: URL, bytes: Int, directory: URL) throws -> [Part] {
        let pdf = PDFDocument(url: source)
        let pageCount = try count(pdf)
        let pages = 1...pageCount
        guard pages.count <= 200 else { throw MinerUDocument.Failure.tooManyParts }
        if bytes <= MinerUDocument.maxBytes && pageCount <= 20 {
            return [Part(url: source, pages: pages)]
        }
        guard let pdf else { throw MinerUDocument.Failure.unreadable }
        var parts: [Part] = []
        func collect(_ segment: ClosedRange<Int>) throws {
            try Task.checkCancellation()
            guard parts.count < 20 else { throw MinerUDocument.Failure.tooManyParts }
            let name = directory.appendingPathComponent("segment-\(parts.count).pdf")
            let fits = try autoreleasepool {
                let result = PDFDocument()
                var expectedText = [Int:String]()
                for index in segment {
                    try Task.checkCancellation()
                    guard let original = pdf.page(at:index-1), let copy = original.copy() as? PDFPage else {
                        throw MinerUDocument.Failure.unreadable
                    }
                    let probe = original.string?.trimmingCharacters(in:.whitespacesAndNewlines).prefix(96) ?? ""
                    if !probe.isEmpty {expectedText[index-segment.lowerBound]=String(probe)}
                    result.insert(copy, at: result.pageCount)
                }
                for compress in [false,true] {
                    try Task.checkCancellation()
                    // Re-encode embedded images only; keep text, vectors and PDF pages.
                    // Do not enable screen-size downsampling, which can blur small glyphs.
                    let options:[PDFDocumentWriteOption:Any] = compress ? [.saveImagesAsJPEGOption:true] : [:]
                    guard result.write(to:name,withOptions:options) else { throw MinerUDocument.Failure.unreadable }
                    let size = try name.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
                    if (1...MinerUDocument.maxBytes).contains(size),
                       let checked = PDFDocument(url:name), checked.pageCount == segment.count,
                       expectedText.allSatisfy({ index, probe in
                           checked.page(at:index)?.string?.trimmingCharacters(in:.whitespacesAndNewlines).hasPrefix(probe)==true
                       }) {
                        return true
                    }
                    try FileManager.default.removeItem(at:name)
                }
                return false
            }
            if fits {
                parts.append(Part(url:name, pages:segment))
            } else if segment.count > 1 {
                let split = segment.lowerBound + segment.count / 2
                try collect(segment.lowerBound...(split-1))
                try collect(split...segment.upperBound)
            } else { throw MinerUDocument.Failure.cannotCompress }
        }
        var start = pages.lowerBound
        while start <= pages.upperBound {
            let end = min(start+19, pages.upperBound)
            try collect(start...end)
            start = end+1
        }
        return parts
    }
}
