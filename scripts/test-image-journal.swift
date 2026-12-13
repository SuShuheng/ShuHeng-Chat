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
        let remote = "img_0123456789abcdef01234567"
        assert(DeckMagpieImageWire.validID(remote))
        assert(!DeckMagpieImageWire.validID(remote+"\n"))
        reserved = try journal.claim("magpie-pending")
        assert(reserved)
        let expires = Date().addingTimeInterval(3600)
        try journal.rememberRemote("magpie-pending",remoteID:remote,binding:"test-gateway-binding",count:2,expires:expires)
        let restart=DeckImageJournal(directory:root)
        let saved=restart.receipt("magpie-pending")
        assert(saved?.phase == .pending && saved?.remoteID == remote && saved?.remoteCount == 2)
        assert(saved?.remoteBinding == "test-gateway-binding" && saved?.remoteExpires == expires)
        reserved = try restart.claim("magpie-pending")
        assert(!reserved)
        do {
            try restart.rememberRemote("magpie-pending",remoteID:"another",binding:"test",count:1,expires:expires)
            assertionFailure("Cannot replace accepted receipt")
        } catch {}
        try restart.fail("magpie-pending",code:"image-cancelled",uncertain:true)
        assert(restart.receipt("magpie-pending")?.remoteID == nil)
        let endpoint=URL(string:"https://gateway.example/prefix/mcp/magpie/image")!
        let url="/prefix/mcp/magpie/image/files/0123456789abcdef0123456789abcdef.png?t=opaque"
        assert(DeckMagpieImageWire.file(url,endpoint:endpoint)?.host == "gateway.example")
        for bad in ["http://gateway.example"+url,"https://elsewhere.example"+url,
                    "https://gateway.example:9443"+url,"https://na@gateway.example"+url,
                    url+"#leak","https://gateway.example/v1/other.png",url.replacingOccurrences(of:"files",with:"files/%2e%2e")] {
            assert(DeckMagpieImageWire.file(bad,endpoint:endpoint) == nil)
        }
        assert(DeckMagpieImageWire.acceptsSuccess([:]))
        assert(DeckMagpieImageWire.acceptsSuccess(["isError":false]))
        assert(!DeckMagpieImageWire.acceptsSuccess(["isError":true]))
        for status in [408,425,429,502,503] { assert(DeckMagpieImageWire.retryableFileStatus(status)) }
        assert(!DeckMagpieImageWire.retryableFileStatus(404))
        let json = #"{"jsonrpc":"2.0","id":1,"result":{"isError":false,"_meta":{"usemagpie.ai/pending":"img_0123456789abcdef01234567"}}}"#
        for payload in [json, "event: message\r\ndata: "+json+"\r\n\r\n"] {
            assert((DeckMagpieImageWire.parse(Data(payload.utf8))?["_meta"] as? [String:String])?["usemagpie.ai/pending"] == remote)
        }
        assert(DeckMagpieImageWire.parse(Data(json.replacingOccurrences(of:"\"id\":1",with:"\"id\":2").utf8)) == nil)
        print("PASS native image journal: restart, remote ticket, ACK, cancellation, duplicates, JSON/SSE, authorized file scope")
    }
}
