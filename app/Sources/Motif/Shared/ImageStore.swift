import Foundation
import ImageIO

/// Decodes stills off the main thread at the size they are shown, and keeps recent ones.
final class ImageStore: @unchecked Sendable {
    static let shared = ImageStore()

    /// NSCache is thread-safe; it only predates Sendable.
    private let cache = NSCache<NSString, CGImage>()

    private init() { cache.totalCostLimit = 64 * 1024 * 1024 }

    /// The picture if it was decoded recently, without waiting or hitting disk on the main thread.
    func recent(at path: String, pixels: Int) -> CGImage? {
        guard pixels > 0 else { return nil }
        if let exact = cache.object(forKey: "\(path)#\(pixels)" as NSString) { return exact }
        if let native = cache.object(forKey: "\(path)#native" as NSString),
           max(native.width, native.height) <= pixels {
            return native
        }
        return nil
    }

    func invalidateAll() {
        cache.removeAllObjects()
    }

    func invalidate(path: String) {
        cache.removeObject(forKey: "\(path)#native" as NSString)
        for step in stride(from: 160, through: 960, by: 160) {
            cache.removeObject(forKey: "\(path)#\(step)" as NSString)
        }
    }

    @concurrent func image(at path: String, pixels: Int = 960) async -> CGImage? {
        if let cached = recent(at: path, pixels: pixels) { return cached }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: pixels,
        ]
        guard
            !Task.isCancelled,
            let source = CGImageSourceCreateWithURL(URL(filePath: path) as CFURL, nil),
            let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { return nil }
        // Posters are often smaller than larger tile steps (e.g. 640px wide), so store full-size decodes once.
        let key = (max(image.width, image.height) < pixels ? "\(path)#native" : "\(path)#\(pixels)") as NSString
        cache.setObject(image, forKey: key, cost: image.bytesPerRow * image.height)
        return image
    }
}
