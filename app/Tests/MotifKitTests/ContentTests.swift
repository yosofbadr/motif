import CoreGraphics
import Foundation
import Testing
@testable import MotifKit

struct ContentTests {
    private func kinds(_ code: String) -> [String] {
        SyntaxScanner.tokens(in: code).map { "\($0.kind) \((code as NSString).substring(with: $0.range))" }
    }

    @Test func scansJSX() {
        #expect(kinds(#"const a = <Card.Body size={12} tone="calm" /> // done"#) == [
            "keyword const", "tag Card.Body", "number 12", #"string "calm""#, "comment // done",
        ])
    }

    @Test func aURLIsNotAComment() {
        #expect(kinds("https://motif.dev/x").isEmpty)
        #expect(kinds("// see `x`\n'a // b'") == ["comment // see `x`", "string 'a // b'"])
    }

    @Test func keywordsInsideNamesStayPlain() {
        #expect(kinds("props.default newish return-type").isEmpty)
    }

    @Test func severalFilesAreLabelled() throws {
        let listing = try JSONDecoder().decode(SourceListing.self, from: Data("""
            {"files":[{"path":"a/card.tsx","label":null,"content":"A","truncated":false},
                      {"path":"a/card.css","label":"Card.css","content":"B","truncated":false},
                      {"path":"a/gone.ts","label":null,"content":null,"truncated":false}]}
            """.utf8))
        #expect(listing.text == "// card.tsx\nA\n\n// Card.css\nB")
    }

    @Test func anOlderEngineSendsNoFrameworks() throws {
        let old = try JSONDecoder().decode(LibraryIndex.self, from: Data(#"{"sources":[],"categories":[]}"#.utf8))
        #expect(old.frameworks.isEmpty)
        let new = try JSONDecoder().decode(LibraryIndex.self, from: Data(#"{"sources":[],"categories":[],"frameworks":[{"framework":"vue","count":3}]}"#.utf8))
        #expect(new.frameworks == [FrameworkCount(framework: "vue", count: 3)])
    }

    @Test func anUnknownDyeDoesNotFailTheResponse() throws {
        #expect(try JSONDecoder().decode([Dye].self, from: Data(#"["weld","mauve"]"#.utf8)) == [.weld, .indigo])
    }

    @Test func blankImagesAreRecognised() throws {
        #expect(try image { _ in }.isBlank)
        #expect(try !image { $0.fill(CGRect(x: 40, y: 40, width: 60, height: 30)) }.isBlank)
    }

    private func image(_ draw: (CGContext) -> Void) throws -> CGImage {
        let context = try #require(CGContext(
            data: nil, width: 320, height: 200, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 320, height: 200))
        context.setFillColor(CGColor(gray: 0.2, alpha: 1))
        draw(context)
        return try #require(context.makeImage())
    }
}
