import AVFoundation
import Darwin
import Foundation
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// Owns the native pickers and their temporary, portal-scoped attachment IDs.
/// The WebView never receives a filesystem URL; it reads only selected bytes.
@MainActor
final class DeckAttachmentPicker: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate,
                                 PHPickerViewControllerDelegate, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    private enum Failure: String, Error {
        case unavailable = "attachment-camera-unavailable"
        case denied = "attachment-camera-denied"
        case busy = "attachment-picker-busy"
        case failed = "attachment-picker-failed"
        case tooLarge = "attachment-too-large"
    }
    private enum Source: String { case camera, photos, files }
    private static let maxCount = 10
    private nonisolated static let fileLimit = 200_000_000
    private static let totalLimit = 250 * 1024 * 1024
    private static let chunkLimit = 192 * 1024
    private nonisolated static let prefix = "seekdeck-picked-attachment-"
    private struct Item: Sendable {
        let id: UUID
        let name, type: String
        let size: Int
        let url: URL
        nonisolated func remove() { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        var metadata: [String: Any] {
            ["id": id.uuidString, "name": name, "type": type, "size": size]
        }
    }
    /// Reserve and open a destination under the same lock as cancellation.
    /// Once reserved, workers write only to the open descriptor, never reopen a path.
    private final class Scope: @unchecked Sendable {
        private let root: URL
        private let lock = NSLock()
        private var closed = false

        init(root: URL) throws {
            self.root = root
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false,
                attributes: [.protectionKey: FileProtectionType.complete])
        }

        func reserve(_ id: UUID) throws -> (URL, FileHandle) {
            lock.lock()
            defer { lock.unlock() }
            guard !closed else { throw CancellationError() }
            let dir = root.appendingPathComponent(id.uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false,
                attributes: [.protectionKey: FileProtectionType.complete])
            let file = dir.appendingPathComponent("content")
            let fd = file.withUnsafeFileSystemRepresentation { path in
                path.map { Darwin.open($0, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC,
                    mode_t(S_IRUSR | S_IWUSR)) } ?? -1
            }
            guard fd >= 0 else { try? FileManager.default.removeItem(at: dir); throw Failure.failed }
            return (file, FileHandle(fileDescriptor: fd, closeOnDealloc: true))
        }

        func destroy() {
            lock.lock()
            defer { lock.unlock() }
            guard !closed else { return }
            closed = true
            // Any worker still writing holds an unlinked descriptor, not a filename.
            try? FileManager.default.removeItem(at: root)
        }
    }

    private var items = [UUID: Item]()
    private var active: (id: UUID, requestID: UUID?, scope: Scope, reply: (Any?, String?) -> Void)?
    private var readyScope: Scope?
    private var readyRequestID: UUID?
    private var authorizationWait: Task<Void, Never>?
    private weak var presented: UIViewController?
    private var expiry: Task<Void, Never>?

    override init() {
        super.init()
        Task.detached(priority: .utility) {
            let fm = FileManager.default
            let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey, .contentModificationDateKey]
            guard let urls = try? fm.contentsOfDirectory(at: fm.temporaryDirectory, includingPropertiesForKeys: Array(keys)) else { return }
            for url in urls where url.lastPathComponent.hasPrefix(Self.prefix) {
                let suffix = String(url.lastPathComponent.dropFirst(Self.prefix.count))
                // Current builds separately tag each batch with its owner's process ID.
                // Only remove a dead owner's batch; legacy UUID-only directories require age.
                if let split = suffix.firstIndex(of: "-"),
                   let pid = Int32(suffix[..<split]), pid > 0,
                   UUID(uuidString: String(suffix[suffix.index(after: split)...])) != nil {
                    guard Darwin.kill(pid, 0) == -1, errno == ESRCH else { continue }
                } else {
                    guard UUID(uuidString: suffix) != nil else { continue }
                }
                guard let info = try? url.resourceValues(forKeys: keys), info.isDirectory == true,
                      info.isSymbolicLink != true, let date = info.contentModificationDate,
                      Date().timeIntervalSince(date) > 3600 else { continue }
                try? fm.removeItem(at: url)
            }
        }
    }

    func pick(_ body: [String: Any], from view: UIView?, reply: @escaping (Any?, String?) -> Void) {
        guard active == nil, items.isEmpty else { reply(nil, Failure.busy.rawValue); return }
        guard let view, let value = body["source"] as? String, let source = Source(rawValue: value),
              let window = view.window, let scene = window.windowScene, scene.activationState == .foregroundActive,
              let root = window.rootViewController, root.viewIfLoaded?.window === window else {
            reply(nil, Failure.failed.rawValue); return
        }
        let accept = body["accept"] as? String ?? ""
        guard accept.utf8.count <= 4096 else { reply(nil, Failure.failed.rawValue); return }
        let requestID: UUID?
        if let raw = body["requestId"] {
            guard let value = raw as? String, let id = UUID(uuidString: value) else {
                reply(nil, Failure.failed.rawValue); return
            }
            requestID = id
        } else { requestID = nil } // previous WebView / legacy local QA
        let id = UUID()
        let workspace = FileManager.default.temporaryDirectory.appendingPathComponent(
            Self.prefix + String(ProcessInfo.processInfo.processIdentifier) + "-" + id.uuidString, isDirectory: true)
        let scope: Scope
        do { scope = try Scope(root: workspace) }
        catch { reply(nil, Failure.failed.rawValue); return }
        active = (id, requestID, scope, reply)
        switch source {
        case .camera: showCamera(id, from: root, in: window)
        case .photos:
            // PHPicker grants only the selected representations, not access to the library.
            var config = PHPickerConfiguration()
            config.filter = .images
            config.selectionLimit = Self.maxCount
            config.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            show(picker, id: id, from: root, in: window)
        case .files:
            let types = Self.documentTypes(accept)
            guard !types.isEmpty else { finish(id, failure: .failed); return }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: false)
            picker.allowsMultipleSelection = true
            picker.delegate = self
            show(picker, id: id, from: root, in: window)
        }
    }

    private func showCamera(_ id: UUID, from root: UIViewController, in window: UIWindow) {
        guard active?.id == id,
              let purpose = Bundle.main.object(forInfoDictionaryKey: "NSCameraUsageDescription") as? String,
              !purpose.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              UIImagePickerController.isSourceTypeAvailable(.camera) else { finish(id, failure: .unavailable); return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            let picker = UIImagePickerController()
            picker.sourceType = .camera
            picker.mediaTypes = [UTType.image.identifier]
            picker.cameraCaptureMode = .photo
            picker.modalPresentationStyle = .fullScreen
            picker.delegate = self
            show(picker, id: id, from: root, in: window)
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self, weak root, weak window] allowed in
                Task { @MainActor in
                    guard let self, self.active?.id == id else { return }
                    guard allowed else { self.finish(id, failure: .denied); return }
                    guard let root, let window, let scene = window.windowScene else {
                        self.finish(id, failure: .busy); return
                    }
                    self.authorizationWait = Task { [weak self, weak root, weak window, weak scene] in
                        // TCC may reply before the initiating scene becomes active.
                        let clock = ContinuousClock()
                        let until = clock.now + .seconds(10)
                        while !Task.isCancelled, let self, self.active?.id == id {
                            guard let root, let window, let scene, window.windowScene === scene,
                                  window.rootViewController === root, scene.activationState != .unattached else {
                                self.finish(id, failure: .busy); return
                            }
                            if scene.activationState == .foregroundActive {
                                self.showCamera(id, from: root, in: window); return
                            }
                            guard clock.now < until else { self.finish(id, failure: .busy); return }
                            do { try await Task.sleep(for: .milliseconds(75)) } catch { return }
                        }
                    }
                }
            }
        case .denied, .restricted: finish(id, failure: .denied)
        @unknown default: finish(id, failure: .unavailable)
        }
    }

    private func show(_ controller: UIViewController, id: UUID, from root: UIViewController, in window: UIWindow) {
        guard active?.id == id, root.viewIfLoaded?.window === window, !root.isBeingDismissed,
              root.presentedViewController == nil,
              window.windowScene?.activationState == .foregroundActive else { finish(id, failure: .busy); return }
        presented = controller
        controller.presentationController?.delegate = self
        root.present(controller, animated: true) { [weak self, weak controller] in
            if let self, let controller, self.presented === controller {
                controller.presentationController?.delegate = self
            }
        }
    }

    private static func documentTypes(_ value: String) -> [UTType] {
        if value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return [.data] }
        var seen = Set<String>()
        return value.split(separator: ",").prefix(64).compactMap { raw in
            let token = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !token.isEmpty, token.utf8.count <= 128 else { return nil }
            let type: UTType?
            if token == "image/*" { type = .image }
            else if token.hasPrefix(".") { type = UTType(filenameExtension: String(token.dropFirst())) }
            else { type = UTType(mimeType: token) }
            guard let type, seen.insert(type.identifier).inserted else { return nil }
            return type
        }
    }

    private func dismiss(_ controller: UIViewController, then work: @escaping () -> Void) {
        // Keep the delegate's identity checks apart from a late interactive dismissal.
        presented = nil
        if controller.presentingViewController == nil { work() }
        else { controller.dismiss(animated: true, completion: work) }
    }

    private func finish(_ id: UUID, files: [Item] = [], failure: Failure? = nil) {
        guard let pending = active, pending.id == id else { files.forEach { $0.remove() }; return }
        active = nil
        presented = nil
        authorizationWait?.cancel(); authorizationWait = nil
        if let failure {
            pending.scope.destroy()
            pending.reply(nil, failure.rawValue)
            return
        }
        let combinedSize = items.values.reduce(0) { $0 + $1.size } + files.reduce(0) { $0 + $1.size }
        guard files.count + items.count <= Self.maxCount, combinedSize <= Self.totalLimit else {
            pending.scope.destroy()
            pending.reply(nil, Failure.tooLarge.rawValue)
            return
        }
        for file in files { items[file.id] = file }
        if files.isEmpty { pending.scope.destroy() }
        else { readyScope = pending.scope; readyRequestID = pending.requestID; armExpiry() }
        pending.reply(["files": files.map(\.metadata)], nil)
    }

    func read(_ body: [String: Any], reply: (Any?, String?) -> Void) {
        guard let raw = body["id"] as? String, let id = UUID(uuidString: raw), let item = items[id],
              let offset = body["offset"] as? Int, offset >= 0, offset <= item.size,
              let length = body["length"] as? Int, length > 0, length <= Self.chunkLimit,
              length <= item.size - offset else { reply(nil, Failure.failed.rawValue); return }
        do {
            let handle = try FileHandle(forReadingFrom: item.url)
            defer { try? handle.close() }
            try handle.seek(toOffset: UInt64(offset))
            guard let data = try handle.read(upToCount: length), data.count == length else { throw Failure.failed }
            armExpiry()
            reply(["data": data.base64EncodedString()], nil)
        } catch { reply(nil, Failure.failed.rawValue) }
    }

    func release(_ body: [String: Any]) -> Bool {
        guard let raw = body["id"] as? String, let id = UUID(uuidString: raw) else { return false }
        items.removeValue(forKey: id)?.remove()
        if items.isEmpty { clearReady() }
        return true
    }

    func cancel(_ body: [String: Any]) -> Bool {
        guard let value = body["requestId"] as? String, let id = UUID(uuidString: value) else { return false }
        if let pending = active, pending.requestID == id {
            presented?.dismiss(animated: false)
            finish(pending.id)
        } else if readyRequestID == id { clearReady() }
        return true
    }

    func cancelAll() {
        if let id = active?.id {
            presented?.dismiss(animated: false)
            finish(id)
        }
        clearReady()
    }

    private func clearReady() {
        expiry?.cancel(); expiry = nil
        readyScope?.destroy()
        readyScope = nil
        readyRequestID = nil
        items.removeAll()
    }

    private func armExpiry() {
        // Normal clients release immediately. Bound abandoned pages/chunks as well.
        expiry?.cancel()
        guard let scope = readyScope else { return }
        expiry = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(300)) } catch { return }
            guard !Task.isCancelled, let self, self.readyScope === scope else { return }
            self.clearReady()
        }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard presented === presentationController.presentedViewController, let id = active?.id else { return }
        finish(id)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        guard presented === picker, let id = active?.id else { return }
        dismiss(picker) { self.finish(id) }
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        guard presented === picker, let id = active?.id else { return }
        let image = info[.originalImage] as? UIImage
        dismiss(picker) {
            guard let pending = self.active, pending.id == id else { return }
            let scope = pending.scope
            guard let image, let data = image.jpegData(compressionQuality: 0.9), !data.isEmpty else {
                self.finish(id, failure: .failed); return
            }
            Task {
                do {
                    let file = try await Task.detached(priority: .userInitiated) {
                        try Self.stage(in: scope, name: "Photo-\(UUID().uuidString.prefix(8)).jpg", type: "image/jpeg", size: data.count) {
                            try $0.write(contentsOf: data)
                        }
                    }.value
                    self.finish(id, files: [file])
                } catch { self.finish(id, failure: error as? Failure ?? .failed) }
            }
        }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        guard presented === picker, let pending = active else { return }
        let (id, scope) = (pending.id, pending.scope)
        dismiss(picker) {
            Task {
                var files = [Item]()
                do {
                    guard results.count <= Self.maxCount else { throw Failure.tooLarge }
                    for result in results {
                        guard self.active?.id == id else { throw CancellationError() }
                        let remaining = Self.totalLimit - files.reduce(0, { $0 + $1.size })
                        files.append(try await Self.readPhoto(result.itemProvider, budget: remaining, scope: scope))
                    }
                    self.finish(id, files: files)
                } catch { self.finish(id, files: files, failure: error as? Failure ?? .failed) }
            }
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard presented === controller, let id = active?.id else { return }
        finish(id)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard presented === controller, let pending = active else { return }
        let (id, scope) = (pending.id, pending.scope)
        // The document picker dismisses itself. Do not dismiss an unrelated UI.
        presented = nil
        Task {
            var files = [Item]()
            do {
                guard urls.count <= Self.maxCount else { throw Failure.tooLarge }
                for url in urls {
                    guard self.active?.id == id else { throw CancellationError() }
                    let budget = Self.totalLimit - files.reduce(0) { $0 + $1.size }
                    let file = try await Task.detached(priority: .userInitiated) {
                        let scoped = url.startAccessingSecurityScopedResource()
                        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                        var coordinationError: NSError?
                        var outcome: Result<Item, Error>?
                        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { file in
                            outcome = Result { try Self.stageURL(file, name: url.lastPathComponent, type: nil, budget: budget, scope: scope) }
                        }
                        guard let outcome else { throw Failure.failed }
                        return try outcome.get()
                    }.value
                    files.append(file)
                }
                self.finish(id, files: files)
            } catch { self.finish(id, files: files, failure: error as? Failure ?? .failed) }
        }
    }

    private static func readPhoto(_ provider: NSItemProvider, budget: Int, scope: Scope) async throws -> Item {
        guard let id = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .image) == true }),
              let kind = UTType(id) else { throw Failure.failed }
        let suggestedName = provider.suggestedName
        return try await withCheckedThrowingContinuation { continuation in
            provider.loadFileRepresentation(forTypeIdentifier: id) { url, _ in
                // PHPicker grants a temporary file URL valid only inside this callback.
                guard let url else { continuation.resume(throwing: Failure.failed); return }
                var name = suggestedName ?? url.lastPathComponent
                if URL(fileURLWithPath: name).pathExtension.isEmpty, let ext = kind.preferredFilenameExtension {
                    name += "." + ext
                }
                continuation.resume(with: Result { try Self.stageURL(url, name: name, type: kind.preferredMIMEType, budget: budget, scope: scope) })
            }
        }
    }

    private nonisolated static func stageURL(_ source: URL, name: String, type: String?, budget: Int, scope: Scope) throws -> Item {
        guard source.isFileURL else { throw Failure.failed }
        // Open once: a path checked then reopened could be replaced with a link or FIFO.
        let descriptor = source.withUnsafeFileSystemRepresentation { path in
            path.map { Darwin.open($0, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC) } ?? -1
        }
        guard descriptor >= 0 else { throw Failure.failed }
        let input = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? input.close() }
        var info = stat()
        guard fstat(descriptor, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG,
              info.st_size > 0 else { throw Failure.failed }
        guard info.st_size <= fileLimit, info.st_size <= budget else { throw Failure.tooLarge }
        let size = Int(info.st_size)
        let mediaType = type ?? UTType(filenameExtension: source.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        return try stage(in: scope, name: name, type: mediaType, size: size) { output in
            var written = 0
            while let data = try input.read(upToCount: 256 * 1024), !data.isEmpty {
                guard data.count <= size - written else { throw Failure.tooLarge }
                try output.write(contentsOf: data)
                written += data.count
            }
            guard written == size else { throw Failure.failed }
        }
    }

    private nonisolated static func stage(in scope: Scope, name: String, type: String, size: Int, writer: (FileHandle) throws -> Void) throws -> Item {
        guard size > 0, size <= fileLimit else { throw Failure.tooLarge }
        let id = UUID()
        let (file, output) = try scope.reserve(id)
        do { try writer(output); try output.close() }
        catch {
            try? output.close()
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            throw error
        }
        let safeName = String(name.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }.prefix(255))
        return Item(id: id, name: safeName.isEmpty ? "attachment" : safeName, type: type, size: size, url: file)
    }
}
