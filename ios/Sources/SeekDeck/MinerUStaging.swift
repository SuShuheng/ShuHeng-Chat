import Foundation

/// Keep large attachments out of a single WebKit base64 message and off the heap.
final class MinerUStaging {
    let id: String
    let directory: URL
    let file: URL
    let total: Int
    private var written = 0
    private var handle: FileHandle?
    private var detached = false

    init(id: String, total: Int) throws {
        self.id = id
        self.total = total
        let workspace = try MinerUDocument.workspace()
        directory = workspace
        file = workspace.appendingPathComponent("original")
        do {
            try Data().write(to:file,options:[.completeFileProtectionUntilFirstUserAuthentication])
            handle = try FileHandle(forWritingTo:file)
        } catch {
            try? FileManager.default.removeItem(at:workspace)
            throw error
        }
    }

    func append(_ chunk: Data, offset: Int) throws {
        guard let handle, !chunk.isEmpty, offset == written, chunk.count <= total-written else {throw MinerUDocument.Failure.invalid}
        try handle.write(contentsOf:chunk)
        written += chunk.count
    }

    func take() throws {
        guard let handle, total == written else {throw MinerUDocument.Failure.invalid}
        try handle.close()
        self.handle = nil
        detached = true
    }

    deinit {
        try? handle?.close()
        if !detached {try? FileManager.default.removeItem(at:directory)}
    }
}
