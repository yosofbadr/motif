import ImageIO
import SwiftUI

/// Plays an animated GIF or WebP. ImageIO decodes a frame at a time, so a long clip stays small in memory.
struct ClipView: NSViewRepresentable {
    let url: URL

    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        view.wantsLayer = true
        view.layer?.contentsGravity = .resizeAspect
        context.coordinator.play(url, in: view)
        return view
    }

    func updateNSView(_ view: NSView, context: Context) {}

    static func dismantleNSView(_ view: NSView, coordinator: Player) { coordinator.isStopped = true }

    func makeCoordinator() -> Player { Player() }

    @MainActor final class Player {
        var isStopped = false

        func play(_ url: URL, in view: NSView) {
            CGAnimateImageAtURLWithBlock(url as CFURL, nil) { [weak self, weak view] _, frame, stop in
                // ImageIO calls back on the main run loop.
                MainActor.assumeIsolated {
                    guard let self, let view, !self.isStopped else {
                        stop.pointee = true
                        return
                    }
                    view.layer?.contents = frame
                }
            }
        }
    }
}
