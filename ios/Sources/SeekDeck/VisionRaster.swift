import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import Vision
import UniformTypeIdentifiers

/// Local-only, bounded rendering. No model, network request, or persistence is used.
enum VisionRaster {
    private static let maxBytes = 12 * 1024 * 1024
    private static let maxPages = 8
    private static let longSide = 1600
    private static let maxJPEGBytes = 1_800_000

    enum Failure: String, Error { case invalid, pdfUnreadable, pdfLocked, pdfSplit, pdfNoText, pdfTextLimit, pdfRange, pdfTimeout }

    /// Preserve small PDFs as pixels when possible. Longer selections are read in
    /// bounded text/OCR batches, with original page numbers and no network upload.
    static func runPDF(_ encoded: String, pageBudget: Int, charBudget: Int, range: String?) throws -> [String: Any] {
        guard encoded.utf8.count <= 16_777_216, let bytes = Data(base64Encoded: encoded),
              !bytes.isEmpty, bytes.count <= maxBytes, let pdf = PDFDocument(data: bytes) else {
            throw Failure.pdfUnreadable
        }
        if pdf.isLocked { throw Failure.pdfLocked }
        guard pdf.pageCount > 0 else { throw Failure.pdfUnreadable }
        let selection: ClosedRange<Int>
        do { selection = try MinerUPDFPreparation.selected(range, count: pdf.pageCount) }
        catch { throw Failure.pdfRange }
        if selection.count <= min(maxPages, pageBudget), charBudget > 0,
           let images = try? renderPDF(bytes, encodedBudget: charBudget, selection: selection) {
            return ["images": images, "firstPage": selection.lowerBound]
        }
        guard selection.count <= 400 else { throw Failure.pdfSplit }
        let deadline = ContinuousClock.now + .seconds(180)
        var batches = LocalPDFBatches()
        for index in selection {
            try Task.checkCancellation()
            guard ContinuousClock.now < deadline else { throw Failure.pdfTimeout }
            let text = try autoreleasepool {
                guard let page = pdf.page(at: index-1) else { throw Failure.pdfUnreadable }
                let selectable = page.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                if !selectable.isEmpty { return selectable }
                guard let source = page.pageRef else { throw Failure.pdfUnreadable }
                let scan = try pdfBitmap(source, side: 1900)
                guard let image = scan.makeImage() else { throw Failure.pdfUnreadable }
                return try recognizeText(image)
            }
            guard batches.append(page: index, text: text) else { throw Failure.pdfTextLimit }
        }
        guard batches.foundText else { throw Failure.pdfNoText }
        return ["chunks": batches.result()]
    }

    private static func recognizeText(_ image: CGImage) throws -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        let languages = (try? request.supportedRecognitionLanguages()) ?? []
        let preferred = ["zh-Hans", "zh-Hant", "en-US"].filter(languages.contains)
        if !preferred.isEmpty { request.recognitionLanguages = preferred }
        request.usesLanguageCorrection = true
        try VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
    }

    static func imageText(_ encoded: String) throws -> String {
        try Task.checkCancellation()
        guard let image = try? imageThumbnail(decode(encoded), side: 1900) else { throw Failure.invalid }
        let text = try recognizeText(image)
        try Task.checkCancellation()
        return String(text.prefix(6000))
    }

    private static func decode(_ encoded: String) throws -> Data {
        guard encoded.utf8.count <= 16_777_216,
              let bytes = Data(base64Encoded: encoded), !bytes.isEmpty,
              bytes.count <= maxBytes else { throw Failure.invalid }
        return bytes
    }

    private static func imageThumbnail(_ bytes: Data, side: Int) throws -> CGImage {
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              CGImageSourceGetCount(source) > 0,
              let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: side,
                kCGImageSourceShouldCacheImmediately: true,
              ] as CFDictionary) else { throw Failure.invalid }
        return thumbnail
    }

    static func run(_ encoded: String, kind: String) throws -> [String] {
        let bytes = try decode(encoded)
        if kind == "pdf" { return try renderPDF(bytes) }
        guard kind == "image" else { throw Failure.invalid }
        let thumbnail = try imageThumbnail(bytes, side: longSide)
        let canvas = try bitmap(width: thumbnail.width, height: thumbnail.height)
        canvas.draw(thumbnail, in: CGRect(x: 0, y: 0, width: thumbnail.width, height: thumbnail.height))
        return [try jpeg(canvas)]
    }

    private static func renderPDF(_ bytes: Data, encodedBudget: Int = 12_000_000, selection: ClosedRange<Int>? = nil) throws -> [String] {
        guard let provider = CGDataProvider(data: bytes as CFData),
              let document = CGPDFDocument(provider),
              !document.isEncrypted || document.isUnlocked, document.numberOfPages > 0 else { throw Failure.invalid }
        let pages = selection ?? 1...document.numberOfPages
        guard pages.lowerBound >= 1, pages.upperBound <= document.numberOfPages, pages.count <= maxPages else { throw Failure.invalid }
        // Divide this turn's remaining byte allowance across pages so dense scans
        // don't pass the native limits only to fail the combined chat budget.
        let pageBytes = min(maxJPEGBytes, encodedBudget / pages.count / 4 * 3)
        guard pageBytes >= 40_000 else { throw Failure.invalid }
        return try pages.map { index in
            try Task.checkCancellation()
            return try autoreleasepool {
                guard let page = document.page(at: index) else { throw Failure.invalid }
                do { return try jpeg(pdfBitmap(page, side: 1600), limit: pageBytes) }
                catch { return try jpeg(pdfBitmap(page, side: 1100), limit: pageBytes) }
            }
        }
    }

    private static func pdfBitmap(_ page: CGPDFPage, side: Int) throws -> CGContext {
        let crop = page.getBoxRect(.cropBox)
        let boxType: CGPDFBox = crop.isEmpty || !crop.width.isFinite || !crop.height.isFinite ? .mediaBox : .cropBox
        let box = page.getBoxRect(boxType)
        guard !box.isEmpty, box.width.isFinite, box.height.isFinite else { throw Failure.pdfUnreadable }
        let swapped = page.rotationAngle % 180 != 0
        let w = swapped ? box.height : box.width
        let h = swapped ? box.width : box.height
        let ratio = CGFloat(side) / max(w, h)
        let pixels = CGSize(width: max(1, (w * ratio).rounded()), height: max(1, (h * ratio).rounded()))
        let canvas = try bitmap(width: Int(pixels.width), height: Int(pixels.height))
        canvas.concatenate(page.getDrawingTransform(boxType, rect: CGRect(origin: .zero, size: pixels),
                                                    rotate: 0, preserveAspectRatio: true))
        canvas.drawPDFPage(page)
        return canvas
    }

    private static func bitmap(width: Int, height: Int) throws -> CGContext {
        guard (1...1900).contains(width), (1...1900).contains(height),
              let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                      bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw Failure.invalid }
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.interpolationQuality = .high
        return context
    }

    private static func jpeg(_ bitmap: CGContext, limit: Int = maxJPEGBytes) throws -> String {
        guard let image = bitmap.makeImage() else { throw Failure.invalid }
        for quality in [0.83, 0.62, 0.42] {
            let data = NSMutableData()
            guard let target = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
                throw Failure.invalid
            }
            CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
            if CGImageDestinationFinalize(target), data.length <= limit {
                return (data as Data).base64EncodedString()
            }
        }
        throw Failure.invalid
    }
}
