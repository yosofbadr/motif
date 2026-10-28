import MotifKit
import SwiftUI
import WebKit

/// Runs a component's page. The engine serves it with a sandbox policy, so its
/// code has an opaque origin and cannot call the engine. This adds the app's
/// side: no navigation away from the page, and links open in the browser.
struct LiveView: NSViewRepresentable {
    let url: URL
    /// The page is laid out at this width and scaled to fit. Nil uses the view's own width.
    var designWidth: CGFloat?
    /// Whether a click on a link opens the browser. Off where nobody can click.
    var opensLinks = false
    /// Change it to run the component again from the start.
    var replay = 0
    /// Says whether the page is still empty a few seconds after it loads, and again when that changes.
    var onBlank: (@MainActor (Bool) -> Void)?
    /// F or Escape, pressed in the page and not used by the component.
    var onKey: (@MainActor (String) -> Void)?
    /// Pass it by name. A trailing closure would go to the first of these three that is left out.
    var onError: (@MainActor (String) -> Void)?

    func makeNSView(context: Context) -> ScaledWebView {
        let view = ScaledWebView(frame: .zero, configuration: PageHost.configuration())
        PageHost.relayMessages(from: view, to: context.coordinator)
        view.navigationDelegate = context.coordinator
        view.underPageBackgroundColor = .clear
        view.setValue(false, forKey: "drawsBackground")
        return view
    }

    func updateNSView(_ view: ScaledWebView, context: Context) {
        context.coordinator.opensLinks = opensLinks
        context.coordinator.onError = onError
        context.coordinator.onBlank = onBlank
        context.coordinator.onKey = onKey
        view.designWidth = designWidth
        if context.coordinator.shown != Shown(url: url, replay: replay) {
            context.coordinator.shown = Shown(url: url, replay: replay)
            view.load(URLRequest(url: url))
        }
    }

    static func dismantleNSView(_ view: ScaledWebView, coordinator: PageHost) {
        view.stopLoading()
        coordinator.blankCheck?.cancel()
        view.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    func makeCoordinator() -> PageHost { PageHost() }

    struct Shown: Equatable { let url: URL, replay: Int }
}

final class ScaledWebView: WKWebView {
    var designWidth: CGFloat? { didSet { rescale() } }

    override func layout() {
        super.layout()
        rescale()
    }

    private var lastInput = Date.distantPast
    /// Whether the user just clicked or typed here. A page can also click its own links and make up key presses.
    var hadRecentInput: Bool { -lastInput.timeIntervalSinceNow < 1 }

    override func mouseUp(with event: NSEvent) {
        lastInput = .now
        super.mouseUp(with: event)
    }

    override func keyDown(with event: NSEvent) {
        lastInput = .now
        super.keyDown(with: event)
    }

    private func rescale() {
        let zoom = designWidth.map { bounds.width / $0 } ?? 1
        if zoom > 0, abs(pageZoom - zoom) > 0.001 { pageZoom = zoom }
    }
}

/// Settings and policy for every web view that runs library code.
final class PageHost: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    /// The relay lives in its own script world, out of the page's reach.
    static let world = WKContentWorld.world(name: "motif")
    /// One store for all pages, so packages from esm.sh are cached between launches.
    private static let store = WKWebsiteDataStore(forIdentifier: UUID(uuidString: "6E1D0C5B-1B0B-4C1E-9C2E-5F1B7A1D3A52")!)

    var onError: (@MainActor (String) -> Void)?
    var onBlank: (@MainActor (Bool) -> Void)?
    var onKey: (@MainActor (String) -> Void)?
    var onNavigation: (@MainActor (WKNavigation?, Bool) -> Void)?
    var shown: LiveView.Shown?
    var opensLinks = false
    fileprivate var blankCheck: Task<Void, Never>?

    static func configuration() -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        configuration.mediaTypesRequiringUserActionForPlayback = .audio
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        return configuration
    }

    static func relayMessages(from view: WKWebView, to host: PageHost) {
        let controller = view.configuration.userContentController
        controller.add(host, contentWorld: world, name: "error")
        controller.add(host, contentWorld: world, name: "key")
        controller.addUserScript(WKUserScript(
            source: """
                addEventListener("message", ({ data }) => {
                  if (data?.type === "motif:error") webkit.messageHandlers.error.postMessage(String(data.message));
                  if (data?.type === "motif:key") webkit.messageHandlers.key.postMessage(String(data.key));
                });
                """,
            injectionTime: .atDocumentStart, forMainFrameOnly: true, in: world
        ))
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String else { return }
        if message.name == "error" {
            onError?(String(text.prefix(300)))
        } else if let view = message.webView as? ScaledWebView, view.hadRecentInput {
            onKey?(text)
        }
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.navigationType == .linkActivated {
            if opensLinks, (view as? ScaledWebView)?.hadRecentInput == true, url.scheme == "https" { NSWorkspace.shared.open(url) }
            return .cancel
        }
        guard action.targetFrame?.isMainFrame == true else { return .allow }
        return url.host() == "127.0.0.1" && url.path() == "/render" ? .allow : .cancel
    }

    /// Some components draw nothing without props, a hover or a trigger. This looks until something shows.
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        onNavigation?(navigation, true)
        blankCheck?.cancel()
        guard onBlank != nil else { return }
        blankCheck = Task { [weak self, weak view] in
            let small = WKSnapshotConfiguration()
            small.snapshotWidth = 240
            for _ in 0..<20 {
                try? await Task.sleep(for: .seconds(3))
                guard !Task.isCancelled, let self, let view else { return }
                guard let image = try? await view.takeSnapshot(configuration: small).cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }
                guard !Task.isCancelled else { return }
                self.onBlank?(image.isBlank)
                if !image.isBlank { return }
            }
        }
    }

    func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        onNavigation?(navigation, false)
    }

    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        onNavigation?(navigation, false)
        if (error as? URLError)?.code != .cancelled { onError?(error.localizedDescription) }
    }
}
