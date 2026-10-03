import Foundation

/// FNV-1a, so every surface (app, gallery, Raycast) derives the same pattern and dye from an id.
func fnv1a(_ text: String) -> UInt32 {
    text.utf8.reduce(0x811c_9dc5) { ($0 ^ UInt32($1)) &* 0x0100_0193 }
}

/// Each library is drawn in one colour. The names are natural textile dyes.
public enum Dye: String, Codable, CaseIterable, Sendable {
    case indigo, madder, weld, verdigris, orchil, walnut, woad, lichen

    public init(libraryId: String) {
        self = Self.allCases[Int(fnv1a(libraryId) % UInt32(Self.allCases.count))]
    }

    /// A dye this version does not know falls back to indigo instead of failing the whole response.
    public init(from decoder: any Decoder) throws {
        let name = try decoder.singleValueContainer().decode(String.self)
        self = Dye(rawValue: name) ?? .indigo
    }

    /// `0xRRGGBB` for light and dark appearance.
    public var hex: (light: UInt32, dark: UInt32) {
        switch self {
        case .indigo: (0x3D4FA0, 0x8E9DF0)
        case .madder: (0xA63A50, 0xEE8A9C)
        case .weld: (0xA67C00, 0xE3BE4B)
        case .verdigris: (0x1F7A6C, 0x66C7B5)
        case .orchil: (0x86449A, 0xCE94E0)
        case .walnut: (0x7A5640, 0xC9A48A)
        case .woad: (0x2F78A8, 0x7DBDE8)
        case .lichen: (0x5E7C2C, 0xA9C76B)
        }
    }
}

/// A Truchet tiling: every cell holds two quarter circles in one of two orientations.
/// Components without a picture get one, seeded by their id.
public struct TruchetPattern: Hashable, Sendable {
    public let columns: Int
    public let rows: Int
    /// Row by row. False centres the arcs on the top-left and bottom-right corners, true on the other two.
    public let flips: [Bool]

    public init(seed: String, columns: Int = 8, rows: Int = 5) {
        self.columns = columns
        self.rows = rows
        var x = max(fnv1a(seed), 1)
        flips = (0..<columns * rows).map { _ in
            x ^= x << 13
            x ^= x >> 17
            x ^= x << 5
            return (x >> 16) & 1 == 1
        }
    }
}
