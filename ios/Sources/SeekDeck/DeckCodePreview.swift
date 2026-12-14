import UIKit
import WebKit

/// Renders user/model-provided HTML without the application's WebKit bridge,
/// storage, shared origin, or scheme handlers. External access is opt-in and limited to vetted CDNs.
@MainActor
final class DeckCodePreview: NSObject, WKNavigationDelegate, WKUIDelegate {
    var onRendererEvicted: ((DeckCodePreview) -> Void)?
    private var observation: UIView?
    private(set) var observingTicket: String?
    // A native interception layer, not an HTML overlay: a card cannot remove
    // this lock, impersonate the real tab strip, or receive touches through it.
    func observe(_ ticket: String, active: Bool, reduceMotion: Bool) -> Bool {
        guard let container else { return false }
        if !active {
            guard observingTicket == ticket else { return false }
            observation?.removeFromSuperview()
            observation = nil
            observingTicket = nil
            preview?.accessibilityElementsHidden = false
            preview?.isUserInteractionEnabled = true
            return true
        }
        guard observingTicket == nil else { return false }
        let overlay = AgentObservationView(frame: container.bounds)
        overlay.isOpaque = false
        overlay.contentMode = .redraw
        overlay.backgroundColor = .clear
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.isAccessibilityElement = true
        overlay.accessibilityLabel = "Agent"
        if !UIAccessibility.isReduceMotionEnabled && !reduceMotion {
            let pulse = CABasicAnimation(keyPath: "opacity")
            pulse.fromValue = 0.73
            pulse.toValue = 1.0
            pulse.autoreverses = true
            pulse.repeatCount = .infinity
            pulse.duration = 1.75
            overlay.layer.add(pulse, forKey: "agent")
        }
        container.endEditing(true)
        preview?.accessibilityElementsHidden = true
        preview?.isUserInteractionEnabled = false
        container.addSubview(overlay)
        if let gripView { container.bringSubviewToFront(gripView) }
        self.observation = overlay
        observingTicket = ticket
        return true
    }
    private weak var owner: WKWebView?
    private var container: UIView?
    private var preview: WKWebView?
    private var gripView: UIButton?
    private var requestID: String?
    private var source: String?
    private var generation = UUID()
    private var initialMainFrame = false
    private var initialSubframe = false
    private var rules: WKContentRuleList?
    private var rulesKey: String?
    private var approvedHosts: [String] = []
    private static let publicCDNs: Set<String> = [
        "cdn.jsdelivr.net","unpkg.com","cdnjs.cloudflare.com","fonts.googleapis.com","fonts.gstatic.com"
    ]

    @discardableResult
    func show(in owner: WKWebView, id: String, html: String, frame: CGRect, networkHosts: [String] = []) -> Bool {
        guard !id.isEmpty, id.utf8.count <= 128, html.utf8.count <= 3_000_000,
              let frame = clipped(frame, in: owner) else {
            hide()
            return false
        }
        let hosts = Array(Set(networkHosts.prefix(10)).intersection(Self.publicCDNs)).sorted()
        if self.owner === owner, requestID == id, source == html, approvedHosts == hosts {
            return update(in: owner, id: id, frame: frame)
        }

        hide()
        self.owner = owner
        requestID = id
        source = html
        approvedHosts = hosts

        let container = UIView(frame: frame)
        container.clipsToBounds = true
        container.backgroundColor = .systemBackground
        container.autoresizingMask = []
        self.container = container
        owner.addSubview(container)

        let run = generation
        let key = "shuheng-code-preview-network-v2-" + hosts.joined(separator: "-")
        if let rules, rulesKey == key {
            load(html, rules: rules, hosts: hosts)
        } else {
            Task { @MainActor [weak self] in
                guard let self else { return }
                do {
                    guard let rules = try await WKContentRuleListStore.default().compileContentRuleList(
                        forIdentifier: key,
                        encodedContentRuleList: Self.rulesForHosts(hosts)
                    ) else {
                        if self.generation == run { self.failClosed() }
                        return
                    }
                    guard self.generation == run else { return }
                    self.rules = rules
                    self.rulesKey = key
                    self.load(html, rules: rules, hosts: hosts)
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

    // The Agent preview is a sibling below the app controls. Reparenting a
    // tab does not recreate its WebView, detach its observation or reload HTML.
    func placeUnderApp(frame: CGRect, owner: WKWebView) -> Bool {
        guard self.owner === owner, let container, let parent = owner.superview else { return false }
        if container.superview !== parent {
            parent.insertSubview(container, belowSubview: owner)
        }
        container.frame = owner.convert(frame, to: parent)
        gripView?.removeFromSuperview()
        gripView = nil
        return true
    }

    /// A sibling above the isolated renderer, independent of DOM layout timing,
    /// CSS zoom, and the preview's coordinates. Do not put this inside HTML.
    func placeGrip(label: String) {
        guard let container else { return }
        if let button = gripView {
            button.accessibilityLabel = label
            container.bringSubviewToFront(button)
            return
        }
        let button = UIButton(type: .custom)
        button.accessibilityLabel = label
        button.accessibilityIdentifier = "html-preview-back"
        button.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(button)
        gripView = button

        let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
        glass.translatesAutoresizingMaskIntoConstraints = false
        glass.isUserInteractionEnabled = false
        glass.layer.cornerRadius = 12
        glass.layer.maskedCorners = [.layerMaxXMinYCorner, .layerMaxXMaxYCorner]
        glass.layer.borderWidth = 0.75
        glass.layer.borderColor = UIColor(white: 0.53, alpha: 0.55).cgColor
        glass.clipsToBounds = true
        button.addSubview(glass)

        let arrow = UIImageView(image: UIImage(systemName: "chevron.right",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .bold)))
        arrow.translatesAutoresizingMaskIntoConstraints = false
        arrow.tintColor = .label
        arrow.contentMode = .center
        glass.contentView.addSubview(arrow)
        let safe = container.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            button.leftAnchor.constraint(equalTo: safe.leftAnchor),
            button.centerYAnchor.constraint(equalTo: safe.centerYAnchor),
            button.widthAnchor.constraint(equalToConstant: 40),
            button.heightAnchor.constraint(equalToConstant: 92),
            glass.leftAnchor.constraint(equalTo: button.leftAnchor),
            glass.widthAnchor.constraint(equalToConstant: 24),
            glass.topAnchor.constraint(equalTo: button.topAnchor),
            glass.bottomAnchor.constraint(equalTo: button.bottomAnchor),
            arrow.centerXAnchor.constraint(equalTo: glass.contentView.centerXAnchor),
            arrow.centerYAnchor.constraint(equalTo: glass.contentView.centerYAnchor)
        ])
        let pan = UIPanGestureRecognizer(target: self, action: #selector(dragGrip(_:)))
        pan.maximumNumberOfTouches = 1
        pan.cancelsTouchesInView = true
        button.addGestureRecognizer(pan)
        button.addTarget(self, action: #selector(activateGrip), for: .touchUpInside)
    }

    @objc private func activateGrip() {
        guard let owner, container?.isHidden == false else { return }
        // Only the trusted app owns the full screen → preview → chat route.
        owner.evaluateJavaScript("document.querySelector('#conversation-details [data-right-pane-grip]')?.click()")
    }

    @objc private func dragGrip(_ gesture: UIPanGestureRecognizer) {
        guard gesture.state == .ended, let owner else { return }
        let motion = gesture.translation(in: owner)
        if motion.x > 48 && motion.x > abs(motion.y) * 1.55 { activateGrip() }
    }
    func command(_ command: [String:Any]?, ticket: String, reply: @escaping (Any?,String?) -> Void) {
        guard let preview, approvedHosts.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: command ?? [:]),
              data.count <= 4096, let json = String(data: data, encoding: .utf8) else {
            reply(false,nil);return
        }
        // Use arguments, never splice user data into JavaScript or add a bridge.
        let args: [String:Any] = ["command": command == nil ? "" : json, "ticket": ticket]
        Task { @MainActor in
            do {
                let value = try await preview.callAsyncJavaScript(
                    "return window.__shPreview?.(command ? JSON.parse(command) : null,ticket) ?? false",
                    arguments: args, in: nil, contentWorld: .page
                )
                if let string = value as? String, string.utf8.count <= 80_000 { reply(string,nil) }
                else { reply((value as? Bool) == true,nil) }
            } catch { reply(false,nil) }
        }
    }

    func suspend() {
        if !approvedHosts.isEmpty { hide(); return }
        container?.endEditing(true)
        container?.isHidden = true
    }

    func hide() {
        onRendererEvicted = nil
        observation = nil
        observingTicket = nil
        container?.endEditing(true)
        container?.isHidden = true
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
        approvedHosts = []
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

    private func load(_ html: String, rules: WKContentRuleList, hosts: [String]) {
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
        web.isUserInteractionEnabled = observation == nil
        web.accessibilityElementsHidden = observation != nil
        container.insertSubview(web, at: 0)
        initialMainFrame = true
        initialSubframe = true
        web.loadHTMLString(Self.wrapper(for: html, hosts: hosts), baseURL: nil)
    }

    private func failClosed() {
        guard let container else { return }
        let label = UILabel(frame: container.bounds)
        label.text = "HTML preview unavailable"
        label.textColor = .secondaryLabel
        label.textAlignment = .center
        label.numberOfLines = 2
        label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        container.insertSubview(label, at: 0)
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
        let notify = onRendererEvicted
        if let notify {
            // Clear request identity, native controller receipts and touch lock
            // synchronously before signalling JS to wait for a manual reopen.
            hide()
            notify(self)
        } else {
            webView.removeFromSuperview()
            preview = nil
            failClosed()
        }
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

    private static func rulesForHosts(_ hosts: [String]) -> String {
        guard !hosts.isEmpty,
              var list = (try? JSONSerialization.jsonObject(with: Data(networkBlockList.utf8))) as? [[String: Any]] else {
            return networkBlockList
        }
        for host in hosts {
            let escaped = host.replacingOccurrences(of: ".", with: "\\.")
            list.append([
                "trigger": ["url-filter": "^https://\(escaped)(:443)?/", "url-filter-is-case-sensitive": true],
                "action": ["type": "ignore-previous-rules"]
            ])
        }
        guard let bytes = try? JSONSerialization.data(withJSONObject: list),
              let text = String(data: bytes, encoding: .utf8) else { return networkBlockList }
        return text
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
    private static let pageController: String = {
        guard let root = Bundle.module.url(forResource: "Web", withExtension: nil) else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("preview-controller.txt"), encoding: .utf8)) ?? ""
    }()

    private static let previewLayout: String = {
        guard let root = Bundle.module.url(forResource: "Web", withExtension: nil) else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("preview-fit.txt"), encoding: .utf8)) ?? ""
    }()

    private static let threeAliases = [
        "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
        "https://unpkg.com/three@0.160.0/build/three.module.js"
    ]

    private static let threeBootstrap: String = {
        guard let root = Bundle.module.url(forResource: "Web", withExtension: nil) else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("preview-three-r160.txt"), encoding: .utf8)) ?? ""
    }()

    // Only this pinned synchronous classic-script URL is substituted, once.
    // Do not allow remote script origins or alter the stored HTML.
    private static let three158Tag = #"<script\s+src\s*=\s*(["'])https://cdn\.jsdelivr\.net/npm/three@0\.158\.0/build/three\.min\.js\1\s*>\s*</script\s*>"#
    private static let three158Inline: String = {
        guard let root = Bundle.module.url(forResource: "Web", withExtension: nil) else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("preview-three-r158.txt"), encoding: .utf8)) ?? ""
    }()
    private static func offlineClassicScript(_ source: String) -> String {
        guard let range = source.range(of: three158Tag, options: .regularExpression),
              !three158Inline.isEmpty else { return source }
        var resolved = source
        resolved.replaceSubrange(range, with: three158Inline)
        return resolved
    }

    private static func wrapper(for source: String, hosts: [String]) -> String {
        let bootstrap = threeAliases.contains(where: { source.contains($0) }) ? threeBootstrap : ""
        let localScripts = bootstrap.isEmpty ? "'unsafe-inline'" : "'unsafe-inline' blob:"
        let sites = hosts.map { " https://\($0)" }.joined()
        let connections = hosts.isEmpty ? "'none'" : hosts.map { "https://\($0)" }.joined(separator: " ")
        let childPolicy = "default-src 'none'; script-src \(localScripts)\(sites); style-src 'unsafe-inline'\(sites); img-src data: blob:\(sites); font-src data:\(sites); connect-src \(connections); frame-src 'none'; child-src 'none'; worker-src 'none'; media-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
        // srcdoc inherits the parent CSP. The parent permits these same local
        // asset types, but its only markup is fixed and the document is escaped.
        // The injected CSP is the first element parsed, even when the supplied
        // document already contains its own head or attempts to declare a base.
        let child = "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"\(childPolicy)\">" + pageController + bootstrap + previewLayout + offlineClassicScript(source)
        let escaped = child.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        return """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="x-dns-prefetch-control" content="off">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src about:; script-src \(localScripts)\(sites); style-src 'unsafe-inline'\(sites); img-src data: blob:\(sites); font-src data:\(sites); connect-src \(connections); base-uri 'none'; form-action 'none'">
        <style>html,body{margin:0;width:100%;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>
        \(pageController)</head><body><iframe title="HTML preview" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="\(escaped)"></iframe></body></html>
        """
    }
}


// Thin rounded luminous rim. Independent of the page, with luminosity falling
// off across eight points rather than an overlay that tints the content.
private final class AgentObservationView: UIView {
    override func draw(_ rect: CGRect) {
        guard let g = UIGraphicsGetCurrentContext() else { return }
        let space = CGColorSpaceCreateDeviceRGB()
        let colors = [UIColor(red:0.48,green:0.92,blue:1,alpha:1),
            UIColor(red:0.47,green:0.64,blue:1,alpha:1),
            UIColor(red:0.87,green:0.47,blue:1,alpha:1),
            UIColor(red:1,green:0.48,blue:0.86,alpha:1)].map { $0.cgColor }
        guard let gradient = CGGradient(colorsSpace:space,colors:colors as CFArray,locations:[0,0.28,0.72,1]) else { return }
        let falloff: [CGFloat] = [0.99,0.84,0.63,0.44,0.29,0.16,0.09,0.05]
        let radius = min(32,min(bounds.width,bounds.height)/5)
        for i in falloff.indices.reversed() {
            let inset = CGFloat(i)+0.75
            let frame = bounds.insetBy(dx:inset,dy:inset)
            guard frame.width > 0, frame.height > 0 else { continue }
            g.saveGState()
            g.addPath(UIBezierPath(roundedRect:frame,cornerRadius:max(0,radius-inset)).cgPath)
            g.setLineWidth(1.5)
            g.replacePathWithStrokedPath()
            g.clip()
            g.setAlpha(falloff[i])
            g.drawLinearGradient(gradient,start:CGPoint(x:0,y:bounds.height*0.15),
                end:CGPoint(x:bounds.width,y:bounds.height*0.45),options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
            g.restoreGState()
        }
    }
}
