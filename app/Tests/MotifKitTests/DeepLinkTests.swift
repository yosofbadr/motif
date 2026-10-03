import Foundation
import Testing
@testable import MotifKit

struct DeepLinkTests {
    @Test(arguments: [
        ("motif://component/react-bits/tilted-card", DeepLink.component("react-bits/tilted-card")),
        ("motif://search?q=3d%20card", .search("3d card", library: nil)),
        ("motif://search?q=tabs&library=magicui", .search("tabs", library: "magicui")),
        ("motif://shortlist/12", .shortlist(12)),
        ("motif://library/magicui", .library("magicui")),
        ("motif://add", .addLibrary),
    ])
    func opens(link: String, expected: DeepLink) throws {
        #expect(DeepLink(try #require(URL(string: link))) == expected)
    }

    @Test(arguments: ["motif://component/", "motif://shortlist/zero", "motif://shortlist/-1", "motif://nowhere", "https://component/a"])
    func rejects(link: String) throws {
        #expect(DeepLink(try #require(URL(string: link))) == nil)
    }
}
