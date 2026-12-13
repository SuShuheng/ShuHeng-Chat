import UIKit
import WebKit

/// Renders user/model-provided HTML without the application's WebKit bridge,
/// storage, shared origin, scheme handlers, or accompanying network access.
@MainActor
final class DeckCodePreview: NSObject, WKNavigationDelegate, WKUIDelegate {
    private weak var owner: WKWebView?
    private var container: UIView?
    private var preview: WKWebView?
    private var gripView: UIVisualEffectView?
    private var requestID: String?
    private var source: String?
    private var generation = UUID()
    private var initialMainFrame = false
    private var initialSubframe = false
    private var rules: WKContentRuleList?

    @discardableResult
    func show(in owner: WKWebView, id: String, html: String, frame: CGRect) -> Bool {
        guard !id.isEmpty, id.utf8.count <= 128, html.utf8.count <= 1_048_576,
              let frame = clipped(frame, in: owner) else {
            hide()
            return false
        }
        if self.owner === owner, requestID == id, source == html {
            return update(in: owner, id: id, frame: frame)
        }

        hide()
        self.owner = owner
        requestID = id
        source = html

        let container = UIView(frame: frame)
        container.clipsToBounds = true
        container.backgroundColor = .systemBackground
        container.autoresizingMask = []
        self.container = container
        owner.addSubview(container)

        let run = generation
        if let rules {
            load(html, rules: rules)
        } else {
            Task { @MainActor [weak self] in
                guard let self else { return }
                do {
                    guard let rules = try await WKContentRuleListStore.default().compileContentRuleList(
                        forIdentifier: "shuheng-local-code-preview-no-network-v1",
                        encodedContentRuleList: Self.networkBlockList
                    ) else {
                        if self.generation == run { self.failClosed() }
                        return
                    }
                    self.rules = rules
                    guard self.generation == run else { return }
                    self.load(html, rules: rules)
                } catch {
                    guard self.generation == run else { return }
                    self.failClosed()
                }
            }
        }
        return true
    }

    @discardableResult
    func update(in owner: WKWebView, id: String, frame: CGRect) -> Bool {
        guard self.owner === owner, requestID == id, let container else { return false }
        guard let frame = clipped(frame, in: owner) else {
            container.isHidden = true
            return false
        }
        container.frame = frame
        container.isHidden = false
        return true
    }

    /// The HTML surface sits above the chat WKWebView. Mirror just the small
    /// grip in UIKit so the page can fill the whole viewport behind its blur.
    func placeGrip(_ rect: CGRect?, label: String) {
        guard let container, let rect else { gripView?.isHidden = true; return }
        let local = rect.offsetBy(dx: -container.frame.minX, dy: -container.frame.minY)
        guard local.intersects(container.bounds) else { gripView?.isHidden = true; return }
        let grip: UIVisualEffectView
        if let existing = gripView { grip = existing }
        else {
            grip = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
            grip.layer.cornerRadius = 13
            grip.layer.maskedCorners = [.layerMaxXMinYCorner, .layerMaxXMaxYCorner]
            grip.clipsToBounds = true
            let arrow = UIImageView(image: UIImage(systemName: "chevron.right", withConfiguration: UIImage.SymbolConfiguration(pointSize: 9, weight: .medium)))
            arrow.tintColor = .secondaryLabel
            arrow.contentMode = .center
            arrow.frame = grip.contentView.bounds
            arrow.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            grip.contentView.addSubview(arrow)
            let pan = UIPanGestureRecognizer(target: self, action: #selector(dragGrip(_:)))
            pan.maximumNumberOfTouches = 1
            grip.addGestureRecognizer(pan)
            let tap = UIButton(type: .custom)
            tap.frame = grip.contentView.bounds
            tap.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            tap.addTarget(self, action: #selector(activateGrip), for: .touchUpInside)
            grip.contentView.addSubview(tap)
            gripView = grip
            container.addSubview(grip)
        }
        grip.contentView.subviews.compactMap { $0 as? UIButton }.first?.accessibilityLabel = label
        grip.frame = local
        grip.isHidden = false
        container.bringSubviewToFront(grip)
    }

    @objc private func activateGrip() {
        guard let owner, container?.isHidden == false else { return }
        owner.evaluateJavaScript("document.querySelector('#conversation-details [data-right-pane-grip]')?.click()")
    }

    @objc private func dragGrip(_ gesture: UIPanGestureRecognizer) {
        guard let owner, container?.isHidden == false else { return }
        let phase: String
        switch gesture.state {
        case .began: phase = "begin"
        case .changed: phase = "move"
        case .ended: phase = "end"
        case .cancelled, .failed: phase = "cancel"
        default: return
        }
        let motion = gesture.translation(in: owner)
        guard motion.x.isFinite, motion.y.isFinite else { return }
        // Send fixed gesture data to the trusted parent document, never to the HTML preview.
        owner.callAsyncJavaScript(
            """
            document.querySelector('#conversation-details [data-right-pane-grip]')?.dispatchEvent(
                new CustomEvent('shuheng-preview-grip', { detail: { phase, x, y } }))
            """,
            arguments: ["phase": phase, "x": motion.x, "y": motion.y], in: nil, in: .page,
            completionHandler: nil
        )
    }

    /// Retain the user's running preview while another pane or sheet is shown.
    func suspend() {
        container?.endEditing(true)
        container?.isHidden = true
    }

    func hide() {
        suspend()
        generation = UUID()
        preview?.navigationDelegate = nil
        preview?.uiDelegate = nil
        preview?.stopLoading()
        container?.removeFromSuperview()
        preview = nil
        gripView = nil
        container = nil
        owner = nil
        requestID = nil
        source = nil
        initialMainFrame = false
        initialSubframe = false
    }

    private func clipped(_ frame: CGRect, in owner: WKWebView) -> CGRect? {
        guard frame.origin.x.isFinite, frame.origin.y.isFinite,
              frame.width.isFinite, frame.height.isFinite,
              frame.width > 0, frame.height > 0 else { return nil }
        let visible = frame.intersection(owner.bounds)
        return visible.isNull || visible.isEmpty ? nil : visible
    }

    private func load(_ html: String, rules: WKContentRuleList) {
        guard let container else { return }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.dataDetectorTypes = []
        config.allowsInlineMediaPlayback = false
        config.mediaTypesRequiringUserActionForPlayback = .all
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.preferences.isElementFullscreenEnabled = false
        let controller = WKUserContentController()
        controller.add(rules)
        controller.addUserScript(WKUserScript(
            source: Self.removeDirectNetworkAPIs, injectionTime: .atDocumentStart, forMainFrameOnly: false
        ))
        config.userContentController = controller

        let web = WKWebView(frame: container.bounds, configuration: config)
        web.isInspectable = false
        web.allowsLinkPreview = false
        web.allowsBackForwardNavigationGestures = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        web.uiDelegate = self
        preview = web
        container.addSubview(web)
        if let gripView { container.bringSubviewToFront(gripView) }
        initialMainFrame = true
        initialSubframe = true
        web.loadHTMLString(Self.wrapper(for: html), baseURL: nil)
    }

    private func failClosed() {
        guard let container else { return }
        let label = UILabel(frame: container.bounds)
        label.text = "HTML preview unavailable"
        label.textColor = .secondaryLabel
        label.textAlignment = .center
        label.numberOfLines = 2
        label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.addSubview(label)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard webView === preview, !action.shouldPerformDownload,
              let frame = action.targetFrame, action.navigationType == .other else {
            decisionHandler(.cancel)
            return
        }
        let url = action.request.url?.absoluteString
        if frame.isMainFrame, initialMainFrame, url == "about:blank" {
            initialMainFrame = false
            decisionHandler(.allow)
        } else if !frame.isMainFrame, initialSubframe, url == "about:srcdoc" {
            initialSubframe = false
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === preview else { return }
        webView.removeFromSuperview()
        preview = nil
        failClosed()
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        nil
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }

    func webView(_ webView: WKWebView, contextMenuConfigurationForElement elementInfo: WKContextMenuElementInfo,
                 completionHandler: @escaping @MainActor (UIContextMenuConfiguration?) -> Void) {
        completionHandler(nil)
    }

    private static let networkBlockList = #"""
    [
      {"trigger":{"url-filter":"^http:"},"action":{"type":"block"}},
      {"trigger":{"url-filter":"^https:"},"action":{"type":"block"}},
      {"trigger":{"url-filter":"^ws:"},"action":{"type":"block"}},
      {"trigger":{"url-filter":"^wss:"},"action":{"type":"block"}},
      {"trigger":{"url-filter":"^ftp:"},"action":{"type":"block"}},
      {"trigger":{"url-filter":"^ftps:"},"action":{"type":"block"}}
    ]
    """#

    // CSP blocks HTTP fetches, resources, nested frames and worker creation;
    // additionally remove constructors for transports that may bypass resource
    // loading (WebRTC/STUN, in particular) before any page script executes.
    private static let removeDirectNetworkAPIs = #"""
    (() => {
      const blocked = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel',
        'RTCIceTransport', 'RTCSctpTransport', 'RTCDtlsTransport', 'WebTransport',
        'WebSocket', 'EventSource', 'Worker', 'SharedWorker'];
      for (const name of blocked) {
        Object.defineProperty(globalThis, name, { value: undefined, configurable: false, writable: false });
      }
    })();
    """#

    // This static, app-bundled layout runs only inside the isolated child frame.
    private static let previewLayout: String = {
        guard let root = Bundle.module.url(forResource: "Web", withExtension: nil) else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("preview-fit.txt"), encoding: .utf8)) ?? ""
    }()

    private static func wrapper(for source: String) -> String {
        let childPolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
        // srcdoc inherits the parent CSP. The parent permits these same local
        // asset types, but its only markup is fixed and the document is escaped.
        // The injected CSP is the first element parsed, even when the supplied
        // document already contains its own head or attempts to declare a base.
        let child = "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"\(childPolicy)\">" + previewLayout + source
        let escaped = child.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        return """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="x-dns-prefetch-control" content="off">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src about:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
        <style>html,body{margin:0;width:100%;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>
        </head><body><iframe title="HTML preview" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="\(escaped)"></iframe></body></html>
        """
    }
}
