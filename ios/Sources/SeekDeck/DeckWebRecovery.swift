import UIKit
import WebKit

enum DeckWebPresentation: Equatable {
    case loading
    case resuming(started:Date, finish:Date?)
    case visible
    case unavailable

    var isResuming:Bool { if case .resuming = self {return true};return false }
}

/// Detect a host moving the guest between windows even when SwiftUI scenePhase never changes.
@MainActor final class DeckLifecycleWebView: WKWebView {
    var visibilityChanged: (() -> Void)?
    private var lastSize = CGSize.zero
    private var browserFrame: CGRect?
    private var browserLayoutSize = CGSize.zero
    private var browserControls = [CGRect]()
    private var browserCapturesAll = false

    func layoutFloatingBrowser(frame: CGRect?, controls: [CGRect] = [], capturesAll: Bool = false) {
        browserFrame = frame
        browserLayoutSize = bounds.size
        browserControls = controls
        browserCapturesAll = capturesAll
        let fill: UIColor = frame == nil ? deckCanvas : .clear
        backgroundColor = fill
        scrollView.backgroundColor = fill
        underPageBackgroundColor = fill
    }
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if let frame = browserFrame, browserLayoutSize == bounds.size, frame.contains(point), !browserCapturesAll,
           !browserControls.contains(where: { $0.contains(point) }) { return nil }
        return super.hitTest(point, with: event)
    }

    private func disablePagePinch() {
        // The chat shell stays at its configured layout scale. Image zoom
        // is handled by pointer gestures inside the image viewer.
        if let pinch = scrollView.pinchGestureRecognizer, pinch.isEnabled {
            pinch.isEnabled = false
        }
    }

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        disablePagePinch()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        disablePagePinch()
        lastSize = .zero
        if browserFrame != nil { browserCapturesAll = true }
        visibilityChanged?()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let size = bounds.size
        // Floating windows can change their geometry without changing scenes.
        if abs(size.width - lastSize.width) >= 32 || abs(size.height - lastSize.height) >= 32 {
            lastSize = size
            visibilityChanged?()
        }
    }
}

@MainActor private final class DeckProbe<T> {
    private var reply: CheckedContinuation<T, Never>?
    init(_ reply: CheckedContinuation<T, Never>) { self.reply = reply }
    func finish(_ ready: T) {
        guard let reply else { return }
        self.reply = nil
        reply.resume(returning: ready)
    }
}

@MainActor final class DeckWebRecovery {
    private static let healthScript = """
    (() => {
      const root = document.getElementById('root');
      if (window.seekDeckUIReady !== true || !root || !root.firstElementChild) return false;
      const body = document.body;
      if (!body || body.getClientRects().length === 0) return false;
      return getComputedStyle(body).visibility !== 'hidden' &&
        getComputedStyle(root).display !== 'none' &&
        getComputedStyle(root).visibility !== 'hidden';
    })()
    """
    private weak var web: WKWebView?
    private let request: URLRequest
    private let report: (DeckWebPresentation) -> Void
    private let dropDocumentJobs: () -> Void
    private var presentation: DeckWebPresentation = .loading
    private var policy = DeckWebRecoveryPolicy()
    private var navigation: WKNavigation?
    private var sceneActive = false
    private var lostDocument = false
    private var watcher: Task<Void, Never>?
    private var heartbeat: Task<Void, Never>?
    private var resumeFinish: Task<Void,Never>?
    private var observers: [NSObjectProtocol] = []

    private var canProbe: Bool {
        guard let web, let window = web.window, !window.isHidden,
              !web.isHidden, window.alpha > 0.01, web.alpha > 0.01,
              web.bounds.width >= 40, web.bounds.height >= 40 else { return false }
        return DeckWebRecoveryPolicy.canProbe(sceneActive: sceneActive,
            windowSceneActive: window.windowScene.map { $0.activationState == .foregroundActive },
            appActive: UIApplication.shared.applicationState == .active)
    }


    init(request: URLRequest, report: @escaping (DeckWebPresentation) -> Void,
         dropDocumentJobs: @escaping () -> Void) {
        self.request = request
        self.report = report
        self.dropDocumentJobs = dropDocumentJobs
    }

    func attach(_ view: WKWebView) {
        web = view
        navigation = view.load(request)
        if let lifecycleView = view as? DeckLifecycleWebView {
            lifecycleView.visibilityChanged = { [weak self] in
                Task { @MainActor in self?.foregroundHint() }
            }
        }
        let center = NotificationCenter.default
        for name in [UIApplication.didBecomeActiveNotification, UIScene.didActivateNotification,
                     UIWindow.didBecomeVisibleNotification, UIWindow.didBecomeKeyNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.foregroundHint() }
            })
        }
        heartbeat = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(DeckWebRecoveryPolicy.heartbeatSeconds))
                guard !Task.isCancelled, let self else { return }
                if self.watcher == nil { self.foregroundHint() }
            }
        }
    }

    private func foregroundHint() {
        guard canProbe, watcher == nil, resumeFinish == nil else { return }
        web?.setNeedsLayout()
        web?.setNeedsDisplay()
        startWatching(checkPaint: true)
    }

    func setSceneActive(_ value: Bool) {
        guard sceneActive != value else { return }
        sceneActive = value
        if value { foregroundHint() }
        else if !canProbe { stopWatching();cancelResumeFinish() }
    }

    func detach() {
        stopWatching();cancelResumeFinish()
        heartbeat?.cancel()
        heartbeat = nil
        for token in observers { NotificationCenter.default.removeObserver(token) }
        observers.removeAll()
        (web as? DeckLifecycleWebView)?.visibilityChanged = nil
        web = nil
        navigation = nil
        sceneActive = false
    }

    func didFinish(_ view: WKWebView, navigation current: WKNavigation?) {
        guard view === web, current === navigation, !lostDocument, presentation != .visible else { return }
        // didFinish only describes the web document; it does not guarantee the
        // React shell has painted. Keep the visible recovery UI until the DOM proves ready.
        if watcher == nil && canProbe { startWatching(allowAutomaticReload: presentation != .unavailable) }
    }

    func didFail(_ view: WKWebView, navigation current: WKNavigation?, error: Error) {
        guard view === web, current === navigation, (error as? URLError)?.code != .cancelled else { return }
        navigation = nil
        cancelResumeFinish()
        lostDocument = true
        if canProbe { startWatching() }
    }

    func processTerminated(_ view: WKWebView) {
        guard view === web else { return }
        navigation = nil
        dropDocumentJobs()
        cancelResumeFinish()
        lostDocument = true
        if canProbe { startWatching() }
    }

    func retry() {
        guard canProbe, presentation == .unavailable, let web else { return }
        reload(web)
    }

    private func stopWatching() {
        watcher?.cancel()
        watcher = nil
    }

    private func publish(_ value: DeckWebPresentation) {
        guard presentation != value else { return }
        presentation = value
        report(value)
    }

    private func reload(_ view: WKWebView) {
        stopWatching()
        dropDocumentJobs()
        lostDocument = false
        if !presentation.isResuming { publish(.loading) }
        navigation = view.load(request)
        startWatching()
    }

    private func autoRecover(_ view: WKWebView) {
        guard policy.allowAutomaticReload(at: ProcessInfo.processInfo.systemUptime) else {
            lostDocument = false
            publish(.unavailable)
            return
        }
        reload(view)
    }

    private func startWatching(allowAutomaticReload: Bool = true, checkPaint: Bool = true) {
        stopWatching()
        guard canProbe, let web else { return }
        // Only show recovery UI after evidence of a blank frame or a lost document.
        let retryAllowed = allowAutomaticReload && (lostDocument || presentation != .unavailable)
        let rapidResume = presentation == .visible || presentation.isResuming
        let waits = rapidResume ? DeckWebRecoveryPolicy.resumeProbeWaits : DeckWebRecoveryPolicy.probeWaits
        let domTimeout = rapidResume ? DeckWebRecoveryPolicy.resumeProbeTimeout : DeckWebRecoveryPolicy.probeTimeout
        let paintTimeout = rapidResume ? DeckWebRecoveryPolicy.resumeSnapshotTimeout : DeckWebRecoveryPolicy.probeTimeout
        watcher = Task { @MainActor [weak self, weak web] in
            guard let self, let web else { return }
            var sawBlank = false
            let began=ProcessInfo.processInfo.systemUptime
            probes: for (index, delay) in waits.enumerated() {
                try? await Task.sleep(for: .milliseconds(delay))
                guard !Task.isCancelled, self.canProbe, self.web === web else {
                    if !Task.isCancelled { self.watcher = nil }
                    return
                }
                if self.lostDocument {
                    if self.presentation == .visible { self.publish(.resuming(started:Date(),finish:nil)) }
                    break
                }
                let domReady = await self.probe(web,timeout:domTimeout)
                guard !Task.isCancelled,self.canProbe,self.web===web else {
                    if !Task.isCancelled { self.watcher=nil }
                    return
                }
                let paint:DeckWebRecoveryPolicy.Paint =
                    domReady && checkPaint ? await self.paintStatus(web,timeout:paintTimeout) : .unavailable
                if paint == .flat { sawBlank=true }
                let ready = DeckWebRecoveryPolicy.resumePaintReady(dom:domReady,paint:paint,sawBlank:sawBlank)
                guard !Task.isCancelled, self.canProbe, self.web === web else {
                    if !Task.isCancelled { self.watcher = nil }
                    return
                }
                if !ready && self.presentation == .visible { self.publish(.resuming(started:Date(),finish:nil)) }
                switch DeckWebRecoveryPolicy.assessProbe(ready: ready, count: index + 1,maxCount:waits.count) {
                case .keepDocument:
                    self.watcher = nil
                    self.presentChatWhenStickerFinishes(web)
                    return
                case .probeAgain:
                    if rapidResume, ProcessInfo.processInfo.systemUptime-began>=DeckWebRecoveryPolicy.resumeWatchBudget {
                        break probes
                    }
                    continue probes
                case .recover:
                    break probes
                }
            }
            self.watcher = nil
            if retryAllowed { self.autoRecover(web) }
            else { self.publish(.unavailable) }
        }
    }

    private func cancelResumeFinish() {
        resumeFinish?.cancel()
        resumeFinish=nil
        if case .resuming(let started,.some) = presentation {
            publish(.resuming(started:started,finish:nil))
        }
    }

    private func presentChatWhenStickerFinishes(_ view:WKWebView) {
        guard case .resuming(let started,nil) = presentation else {
            if !presentation.isResuming {publish(.visible)}
            return
        }
        let now=Date()
        let remaining=DeckResumeSequence.remainingInSticker(elapsed:now.timeIntervalSince(started))
        let finish=now.addingTimeInterval(remaining)
        let finishing=DeckWebPresentation.resuming(started:started,finish:finish)
        publish(finishing)
        resumeFinish=Task { @MainActor [weak self,weak view] in
            do {try await Task.sleep(for:.seconds(remaining))}
            catch {return}
            guard !Task.isCancelled, let self else {return}
            self.resumeFinish=nil
            guard self.presentation==finishing else {return}
            if let view,self.web===view,self.canProbe,!self.lostDocument {
                self.publish(.visible)
            } else {
                self.publish(.resuming(started:started,finish:nil))
            }
        }
    }

    private func probe(_ view: WKWebView,timeout:UInt64) async -> Bool {
        guard view.url == request.url else { return false }
        // WebKit may never call its callback when busy or after process death.
        // Race a local timeout; a late callback is harmless, including after cancellation.
        return await withCheckedContinuation { continuation in
            let result = DeckProbe(continuation)
            let deadline = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(timeout))
                if !Task.isCancelled { result.finish(false) }
            }
            view.evaluateJavaScript(Self.healthScript) { value, error in
                deadline.cancel()
                result.finish(error == nil && value as? Bool == true)
            }
        }
    }

    /// Snapshot is a second signal only: timeout/unsupported capture is not a
    /// failed paint. Never store or transmit the image, and require repeated
    /// all-flat frames before navigation restarts.
    private func paintStatus(_ view: WKWebView,timeout:UInt64) async -> DeckWebRecoveryPolicy.Paint {
        let configuration = WKSnapshotConfiguration()
        // Ignore the title area and the edges; a container or app header
        // can still be visible above a blank chat surface.
        configuration.rect = view.bounds.insetBy(dx: view.bounds.width * 0.04, dy: 0)
            .intersection(view.bounds.divided(atDistance: view.bounds.height * 0.10, from: .minYEdge).remainder)
        configuration.snapshotWidth = 96
        configuration.afterScreenUpdates = true
        return await withCheckedContinuation { continuation in
            let result = DeckProbe(continuation)
            let deadline = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(timeout))
                if !Task.isCancelled { result.finish(.unavailable) }
            }
            view.takeSnapshot(with: configuration) { image, error in
                deadline.cancel()
                guard error == nil, let cgImage = image?.cgImage else { result.finish(.unavailable); return }
                result.finish(Self.isUniform(cgImage) ? .flat : .visible)
            }
        }
    }

    private static func isUniform(_ image: CGImage) -> Bool {
        let side = 20
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let drew = pixels.withUnsafeMutableBytes { raw -> Bool in
            guard let context = CGContext(data: raw.baseAddress, width: side, height: side, bitsPerComponent: 8,
                                          bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.interpolationQuality = .medium
            context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        return drew && DeckWebRecoveryPolicy.looksUnpainted(pixels)
    }

}
