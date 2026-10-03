import Testing
@testable import MotifKit

struct PatternTests {
    @Test func hashMatchesTheReferenceVectors() {
        #expect(fnv1a("") == 0x811c_9dc5)
        #expect(fnv1a("a") == 0xe40c_292c)
        #expect(fnv1a("foobar") == 0xbf9c_f968)
    }

    @Test func aPatternIsStableAndFillsItsGrid() {
        let pattern = TruchetPattern(seed: "react-bits/tilted-card")
        #expect(pattern == TruchetPattern(seed: "react-bits/tilted-card"))
        #expect(pattern.flips.count == 40)
        #expect(Set(pattern.flips).count == 2)
        #expect(pattern != TruchetPattern(seed: "magicui/marquee"))
    }
}
