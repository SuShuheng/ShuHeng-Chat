import Foundation

@main enum ImageJournalTests {
    static func main() throws {
        let root = FileManager.default.temporaryDirectory.appending(path: "image-receipt-tests-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        let journal = DeckImageJournal(directory: root)
        assert(!DeckImageJournal.validID("../escape"))
        assert(!DeckImageJournal.validID("untrusted.html"))
        assert(!DeckImageJournal.validID(String(repeating: "z", count: 97)))
        let missing = try journal.poll("missing", active: false)
        assert(missing["state"] as? String == "missing")

        let id = "one-image"
        var reserved = try journal.claim(id)
        assert(reserved)
        reserved = try journal.claim(id)
        assert(!reserved)
        let pending = try journal.poll(id, active: true)
        assert(pending["state"] as? String == "pending")
        let vanished = try DeckImageJournal(directory: root).poll(id, active: false)
        assert(vanished["state"] as? String == "unknown")
        reserved = try journal.claim(id)
        assert(!reserved)
        let fakeResult = ["images": [["width": 8, "height": 8, "dataUrl": "mock-raster"]]]
        try journal.finish(id, result: fakeResult)
        let recovered = try DeckImageJournal(directory: root).poll(id, active: false)
        assert(recovered["state"] as? String == "complete")
        assert((recovered["result"] as? [String: Any])?["images"] is [[String: Any]])

        // A result atomically written before its receipt transition must still be seen if the process restarts.
        try Data(#"{"phase":"pending"}"#.utf8).write(to: root.appending(path: id + ".job"))
        let partialCommit = try DeckImageJournal(directory: root).poll(id, active: false)
        assert(partialCommit["state"] as? String == "complete")

        var cleaned = try journal.acknowledge(id, active: true)
        assert(!cleaned)
        cleaned = try journal.acknowledge(id, active: false)
        assert(cleaned && !FileManager.default.fileExists(atPath: root.appending(path: id + ".result").path))
        reserved = try journal.claim(id)
        let acknowledged = try journal.poll(id, active: false)
        assert(!reserved && acknowledged["code"] as? String == "image-result-acknowledged")

        reserved = try journal.claim("stopped")
        assert(reserved)
        try journal.fail("stopped", code: "image-cancelled", uncertain: true)
        let stopped = try journal.poll("stopped", active: true)
        assert(stopped["state"] as? String == "unknown" && stopped["code"] as? String == "image-cancelled")
        reserved = try journal.claim("rejected")
        assert(reserved)
        try journal.fail("rejected", code: "image-rejected", uncertain: false)
        let rejected = try journal.poll("rejected", active: false)
        assert(rejected["state"] as? String == "failed" && rejected["code"] as? String == "image-rejected")

        try Data("unparseable".utf8).write(to: root.appending(path: "corrupt.job"))
        reserved = try journal.claim("corrupt")
        let corrupt = try journal.poll("corrupt", active: false)
        assert(!reserved && corrupt["state"] as? String == "unknown")
        print("PASS native image journal: restart, durable result, partial commit, cancel/refusal, ACK, duplicate suppression")
    }
}
