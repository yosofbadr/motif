import MotifKit
import SwiftUI
import WebKit

/// Makes the picture of a component that ships without one: runs it once, waits
/// for its entrance to finish, and keeps a single still next to the index, where
/// Raycast finds it too. It works only on tiles on screen, newest first.
@MainActor
final class StillRenderer {
    static let pageSize = CGSize(width: 600, height: 375)
    private static let pixelWidth = 960.0
    private static let concurrent = 4

    static var isDark: Bool { NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua }

    var engine: Engine?
    fileprivate weak var host: NSView?

    private var active = 0
    private var waiting: [(id: UUID, resume: CheckedContinuation<Bool, Never>)] = []
    /// Reusable offscreen pages so missing stills avoid creating and tearing down a WKWebView per component.
    private var pool: [(page: WKWebView, policy: PageHost)] = []
    /// Tries left for components without a still. A blank one gets none; a failed one may only have been offline.
    private var tries: [Component.ID: Int] = [:]

    private enum Outcome {
        case drawn(CGImage), blank, failed
    }

    func still(for component: Component) async -> CGImage? {
        guard component.renderable, let path = component.thumbnailPath, tries[component.id] != 0 else { return nil }
        // Scrolling past a tile cancels its task, and this drops it before any work starts.
        try? await Task.sleep(for: .milliseconds(150))
        guard !Task.isCancelled, await enter() else { return nil }
        defer { leave() }

        let outcome = await render(component)
        guard !Task.isCancelled else { return nil }
        switch outcome {
        case .drawn(let image):
            await Self.save(image, to: URL(filePath: path))
            ImageStore.shared.invalidate(path: path)
            return image
        case .blank: tries[component.id] = 0
        case .failed: tries[component.id, default: 2] -= 1
        }
        return nil
    }

    // MARK: Queue

    private func enter() async -> Bool {
        if active < Self.concurrent {
            active += 1
            return true
        }
        let id = UUID()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                if Task.isCancelled { continuation.resume(returning: false) } else { waiting.append((id, continuation)) }
            }
        } onCancel: {
            Task { @MainActor in
                guard let index = self.waiting.firstIndex(where: { $0.id == id }) else { return }
                self.waiting.remove(at: index).resume.resume(returning: false)
            }
        }
    }

    /// Hands the slot to the newest waiter: the tiles the user is looking at now.
    private func leave() {
        if let next = waiting.popLast() { next.resume.resume(returning: true) } else { active -= 1 }
    }

    // MARK: Rendering

    /// Resolves once the component has drawn something and had time to settle. False when it failed.
    private static let settled = """
        const root = document.getElementById("root");
        const drawn = () => Boolean(root?.innerText.trim() || root?.querySelector("svg, canvas, img, video, [class], [style]"));
        if (!drawn() && root) {
          await new Promise((done) => {
            const finish = () => { observer.disconnect(); clearTimeout(timer); done(); };
            const observer = new MutationObserver(() => { if (drawn() || document.querySelector(".motif-error")) finish(); });
            observer.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
            const timer = setTimeout(finish, 6000);
          });
        }
        if (!drawn() || document.querySelector(".motif-error")) return false;
        await new Promise((done) => setTimeout(done, settleMs));
        return !document.querySelector(".motif-error");
        """

    private func render(_ component: Component) async -> Outcome {
        guard let host, let url = try? await engine?.renderURL(component.id, dark: Self.isDark) else { return .failed }
        let slot: (page: WKWebView, policy: PageHost)
        if let reused = pool.popLast() {
            slot = reused
        } else {
            let page = WKWebView(frame: CGRect(origin: .zero, size: Self.pageSize), configuration: PageHost.configuration())
            let policy = PageHost()
            page.navigationDelegate = policy
            host.addSubview(page)
            slot = (page, policy)
        }
        let (page, policy) = slot
        var keep = false
        defer {
            policy.onNavigation = nil
            page.stopLoading()
            if keep, pool.count < Self.concurrent {
                page.loadHTMLString("", baseURL: nil)
                pool.append(slot)
            } else {
                page.removeFromSuperview()
            }
        }

        let settleMs = component.engines.isEmpty ? 400 : 1400
        let outcome = await withTimeout(.seconds(12)) {
            guard await Self.load(url, in: page, policy: policy) else { return .failed }
            guard try await page.callAsyncJavaScript(Self.settled, arguments: ["settleMs": settleMs], contentWorld: PageHost.world) as? Bool == true else { return .failed }
            let configuration = WKSnapshotConfiguration()
            configuration.snapshotWidth = NSNumber(value: Self.pixelWidth / (host.window?.backingScaleFactor ?? 2))
            let snapshot = try await page.takeSnapshot(configuration: configuration)
            guard let image = snapshot.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return .failed }
            return image.isBlank ? .blank : .drawn(image)
        }
        if case .failed = outcome { keep = false } else { keep = true }
        return outcome
    }

    @MainActor
    private final class LoadGate {
        var target: WKNavigation?
        var continuation: CheckedContinuation<Bool, Never>?

        func finish(_ ok: Bool, policy: PageHost) {
            guard let continuation else { return }
            self.continuation = nil
            policy.onNavigation = nil
            continuation.resume(returning: ok)
        }
    }

    private static func load(_ url: URL, in page: WKWebView, policy: PageHost) async -> Bool {
        let gate = LoadGate()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                if Task.isCancelled {
                    continuation.resume(returning: false)
                    return
                }
                gate.continuation = continuation
                policy.onNavigation = { navigation, ok in
                    guard navigation == gate.target else { return }
                    gate.finish(ok, policy: policy)
                }
                page.stopLoading()
                gate.target = page.load(URLRequest(url: url))
                if gate.target == nil { gate.finish(false, policy: policy) }
            }
        } onCancel: {
            Task { @MainActor in
                page.stopLoading()
                gate.finish(false, policy: policy)
            }
        }
    }

    /// Returns at the limit even when the work does not, because a page in an endless loop never answers.
    private func withTimeout(_ limit: Duration, _ work: @escaping @MainActor () async throws -> Outcome) async -> Outcome {
        let (outcomes, first) = AsyncStream.makeStream(of: Outcome.self)
        let task = Task { first.yield((try? await work()) ?? .failed) }
        let watchdog = Task {
            try await Task.sleep(for: limit)
            first.yield(.failed)
        }
        defer {
            task.cancel()
            watchdog.cancel()
        }
        for await outcome in outcomes { return outcome }
        return .failed
    }

    @concurrent private static func save(_ image: CGImage, to url: URL) async {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, "public.png" as CFString, 1, nil) else { return }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else { return }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url, options: .atomic)
    }
}

/// Keeps the renderer's pages inside the window, behind everything. WebKit pauses
/// animations in windows that are not visible, so an off-screen window would
/// capture components before their entrance.
struct StillRendererHost: NSViewRepresentable {
    let renderer: StillRenderer

    func makeNSView(context: Context) -> NSView {
        let view = NSView(frame: CGRect(origin: .zero, size: StillRenderer.pageSize))
        view.alphaValue = 0
        view.setAccessibilityHidden(true)
        renderer.host = view
        return view
    }

    func updateNSView(_ view: NSView, context: Context) {}
}
