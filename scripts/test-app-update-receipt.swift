import Foundation

@main enum ReceiptQA {
    static func main() throws {
        let origin = Date(timeIntervalSince1970: 1_800_000_000)
        let receipt = DeckUpdateReceipt(version: "0.1.8", build: "12", started: origin)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("receipt-qa-\(UUID().uuidString)")
        let file = dir.appendingPathComponent("handoff.json")
        defer { try? FileManager.default.removeItem(at: dir) }
        try receipt.store(at: file)
        let loaded = DeckUpdateReceipt.load(from: file)!
        precondition(loaded.deadline.timeIntervalSince(loaded.started) == 300)
        func status(_ v: String, _ b: String, _ elapsed: TimeInterval) -> DeckUpdateReceipt.Status {
            loaded.status(version: DeckUpdateVersion(v), build: DeckUpdateVersion(b), now: origin.addingTimeInterval(elapsed))
        }
        precondition(status("0.1.8", "11", 1) == .pending)
        precondition(status("0.1.7", "99", 10) == .pending)
        precondition(status("0.1.8", "12", 5) == .confirmed)
        precondition(status("0.1.9", "1", 10) == .confirmed)
        precondition(status("0.1.8", "12", 299.99) == .confirmed)
        precondition(status("0.1.8", "11", 300) == .expired)
        precondition(status("0.1.8", "12", 301) == .expired)
        precondition(status("0.1.8", "12", -1) == .expired)
        try Data([1, 2, 3]).write(to: file)
        precondition(DeckUpdateReceipt.load(from: file) == nil)
        print("PASS local receipt persistence, target version/build, newer version, five-minute deadline and malformed receipt")
    }
}
