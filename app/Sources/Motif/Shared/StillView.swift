import SwiftUI

/// Holds a tile's picture where SwiftUI cannot. It keeps the last value of every
/// view a lazy grid has shown, so pictures in view state add up as you scroll.
@MainActor
final class StillSlot {
    fileprivate weak var layer: CALayer? {
        didSet { layer?.contents = image }
    }

    var image: CGImage? {
        didSet { layer?.contents = image }
    }
}

struct StillView: NSViewRepresentable {
    let slot: StillSlot

    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        let layer = CALayer()
        layer.contentsGravity = .resizeAspectFill
        layer.masksToBounds = true
        layer.actions = ["contents": NSNull(), "bounds": NSNull(), "position": NSNull()]
        view.layer = layer
        view.wantsLayer = true
        view.setAccessibilityElement(false)
        return view
    }

    func updateNSView(_ view: NSView, context: Context) { slot.layer = view.layer }

    static func dismantleNSView(_ view: NSView, coordinator: ()) { view.layer?.contents = nil }
}
