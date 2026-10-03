import MotifKit
import SwiftUI

extension Dye {
    var color: Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            return NSColor(hex: isDark ? self.hex.dark : self.hex.light)
        })
    }
}

private extension NSColor {
    convenience init(hex: UInt32) {
        self.init(
            srgbRed: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1
        )
    }
}

/// The arcs of a Truchet tiling, scaled to cover the rectangle.
struct TruchetShape: Shape {
    let pattern: TruchetPattern

    func path(in rect: CGRect) -> Path {
        let cell = max(rect.width / CGFloat(pattern.columns), rect.height / CGFloat(pattern.rows))
        let radius = cell / 2
        return Path { path in
            for (index, flipped) in pattern.flips.enumerated() {
                let x = rect.minX + CGFloat(index % pattern.columns) * cell
                let y = rect.minY + CGFloat(index / pattern.columns) * cell
                // Each arc sweeps from its corner's vertical edge to its horizontal one.
                let arcs: [(CGPoint, Double)] = flipped
                    ? [(CGPoint(x: x + cell, y: y), 90), (CGPoint(x: x, y: y + cell), 270)]
                    : [(CGPoint(x: x, y: y), 0), (CGPoint(x: x + cell, y: y + cell), 180)]
                for (center, start) in arcs {
                    let angle = start * .pi / 180
                    path.move(to: CGPoint(x: center.x + radius * cos(angle), y: center.y + radius * sin(angle)))
                    path.addArc(center: center, radius: radius, startAngle: .degrees(start), endAngle: .degrees(start + 90), clockwise: false)
                }
            }
        }
    }
}

/// Stands in for a component that has no picture.
struct PatternView: View {
    let pattern: TruchetPattern
    let dye: Dye

    init(_ id: String, dye: Dye) {
        pattern = TruchetPattern(seed: id)
        self.dye = dye
    }

    var body: some View {
        GeometryReader { proxy in
            let cell = max(proxy.size.width / CGFloat(pattern.columns), proxy.size.height / CGFloat(pattern.rows))
            TruchetShape(pattern: pattern).stroke(dye.color.opacity(0.38), lineWidth: cell * 0.18)
        }
        .background(dye.color.opacity(0.08))
        .background(Color(nsColor: .textBackgroundColor))
        .clipped()
        .accessibilityHidden(true)
    }
}

/// A library's mark: four cells of the pattern on its dye.
struct Swatch: View {
    let pattern: TruchetPattern
    let dye: Dye
    let size: CGFloat

    init(_ libraryId: String, dye: Dye, size: CGFloat = 16) {
        pattern = TruchetPattern(seed: libraryId, columns: 2, rows: 2)
        self.dye = dye
        self.size = size
    }

    var body: some View {
        TruchetShape(pattern: pattern)
            .stroke(.background.opacity(0.85), lineWidth: size * 0.11)
            .frame(width: size, height: size)
            .background(dye.color)
            .clipShape(.rect(cornerRadius: size * 0.24))
            .accessibilityHidden(true)
    }
}
