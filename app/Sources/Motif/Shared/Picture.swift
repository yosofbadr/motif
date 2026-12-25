import MotifKit
import SwiftUI

/// A component's picture: its poster, else a still rendered from source, else
/// its pattern. While active it plays the clip, or runs the component itself.
struct Picture: View {
    @Environment(AppModel.self) private var model
    @Environment(\.displayScale) private var displayScale
    let component: Component
    var isActive = false

    @State private var slot = StillSlot()
    @State private var hasStill = false
    @State private var pixels = 0
    @State private var liveURL: URL?
    @State private var isLive = false

    var body: some View {
        ZStack {
            if hasStill {
                StillView(slot: slot).allowsHitTesting(false)
            } else {
                PatternView(component.id, dye: model.dye(for: component.sourceId))
            }
            if isActive, let clip = component.clipPath {
                ClipView(url: URL(filePath: clip)).aspectRatio(16 / 9, contentMode: .fill)
            } else if isActive, let liveURL {
                LiveView(url: liveURL, designWidth: StillRenderer.pageSize.width, onReady: { isLive = true }).allowsHitTesting(false)
                // The page is an empty background until the component's packages arrive, so the picture covers it until then.
                if !isLive, let image = slot.image {
                    StillCover(image: image)
                        .transition(.asymmetric(insertion: .identity, removal: .opacity.animation(.easeOut(duration: 0.12))))
                        .allowsHitTesting(false)
                }
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
        .clipped()
        .onGeometryChange(for: Int.self) { [displayScale] in Self.pixels(filling: $0.size, scale: displayScale) } action: { next in
            pixels = next
            if let path = stillPath, let cached = ImageStore.shared.recent(at: path, pixels: next) {
                slot.image = cached
                hasStill = true
            }
        }
        .task(id: Request(component: component.id, pixels: pixels)) { await loadStill() }
        .onAppear {
            if let path = stillPath, let cached = ImageStore.shared.recent(at: path, pixels: pixels) {
                slot.image = cached
                hasStill = true
            }
        }
        .onDisappear { slot.image = nil }
        .task(id: isActive) { await goLive() }
    }

    private struct Request: Equatable {
        let component: Component.ID
        let pixels: Int
    }

    /// The long edge of a 16:9 picture that fills `size`, in steps so resizing the window rarely decodes again.
    private nonisolated static func pixels(filling size: CGSize, scale: CGFloat) -> Int {
        let width = max(size.width, size.height * 16 / 9) * scale
        return min(960, Int((width / 160).rounded(.up)) * 160)
    }

    private var stillPath: String? { component.posterPath ?? component.thumbnailPath }

    private func loadStill() async {
        guard pixels > 0 else { return }
        var image: CGImage?
        if let path = stillPath {
            image = ImageStore.shared.recent(at: path, pixels: pixels)
            if image == nil {
                image = await ImageStore.shared.image(at: path, pixels: pixels)
            }
        }
        if image == nil { image = await model.stills.still(for: component) }
        // The tile may have scrolled away in the meantime.
        guard !Task.isCancelled else { return }
        slot.image = image
        hasStill = image != nil
    }

    /// Waits first, so crossing the grid with the pointer does not start a page per tile.
    private func goLive() async {
        liveURL = nil
        isLive = false
        guard isActive, component.clipPath == nil, component.renderable, hasStill else { return }
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        liveURL = try? await model.engine.renderURL(component.id, dark: StillRenderer.isDark)
    }
}
