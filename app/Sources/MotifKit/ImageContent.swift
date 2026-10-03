import CoreGraphics

extension CGImage {
    /// Whether anything is visible: some components render nothing without props
    /// or a trigger, and a still of an empty page is worse than no still.
    public var isBlank: Bool {
        let side = 48
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let drawn = pixels.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(
                data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            context.interpolationQuality = .medium
            context.draw(self, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard drawn else { return true }
        let corner = pixels.prefix(4)
        let tolerance = 6
        return !stride(from: 0, to: pixels.count, by: 4).contains { offset in
            zip(pixels[offset..<offset + 4], corner).contains { abs(Int($0) - Int($1)) > tolerance }
        }
    }
}
