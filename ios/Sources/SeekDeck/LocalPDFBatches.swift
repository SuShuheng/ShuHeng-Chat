import Foundation

/// Produce ordered, page-labelled excerpts without ever silently dropping a page.
struct LocalPDFBatches {
    private var groups = [[String:Any]]()
    private var text = ""
    private var first = 0
    private var last = 0
    private var total = 0
    private(set) var foundText = false

    mutating func append(page: Int, text value: String) -> Bool {
        let pageText = "Page \(page):\n" + (value.isEmpty ? "[No text recognized on this page; it may be blank or image-only.]" : value)
        let length = pageText.utf16.count + 2
        guard total + length <= 300_000 else { return false }
        if !text.isEmpty && (page-first >= 16 || text.utf16.count+length > 16_000) { flush() }
        if text.isEmpty { first = page } else { text += "\n\n" }
        text += pageText
        last = page
        total += length
        foundText = foundText || !value.isEmpty
        return true
    }

    private mutating func flush() {
        if !text.isEmpty { groups.append(["firstPage":first, "lastPage":last, "text":text]) }
        text = ""
    }

    mutating func result() -> [[String:Any]] { flush(); return groups }
}
