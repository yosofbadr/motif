import SwiftUI
import WebKit

/// Catches F and Escape wherever the keyboard is in the window, a button in the bar included.
/// A running component gets its keys first: its page passes on the ones it has no use for.
/// When a component opens, macOS gives the keyboard to the first control in the bar, which then
/// shows a focus ring and takes Return. This takes it away again until someone presses Tab.
struct ComponentKeys: NSViewRepresentable {
    /// Returns whether the key was used.
    let onKey: @MainActor (String) -> Bool

    func makeNSView(context: Context) -> KeyView { KeyView() }
    func updateNSView(_ view: KeyView, context: Context) { view.onKey = onKey }

    final class KeyView: NSView {
        var onKey: (@MainActor (String) -> Bool)?
        private var monitor: Any?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = window == nil ? nil : NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                self?.uses(event) == true ? nil : event
            }
            // After SwiftUI has placed the page's controls and macOS has picked one.
            DispatchQueue.main.async { [weak self] in
                _ = self?.window?.makeFirstResponder(nil)
            }
        }

        private func uses(_ event: NSEvent) -> Bool {
            guard let window, event.window == window, window.attachedSheet == nil, !event.isARepeat,
                  event.modifierFlags.isDisjoint(with: [.command, .option, .control]) else { return false }
            if let text = window.firstResponder as? NSTextView, text.isEditable { return false }
            if (window.firstResponder as? NSView)?.isInsideWebView == true { return false }
            return onKey?(event.keyCode == 53 ? "Escape" : event.charactersIgnoringModifiers ?? "") ?? false
        }
    }
}

private extension NSView {
    var isInsideWebView: Bool { self is WKWebView || superview?.isInsideWebView == true }
}
