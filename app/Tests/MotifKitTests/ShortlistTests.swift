import Foundation
import Testing
@testable import MotifKit

@Suite struct ShortlistTests {
    private func shortlist(task: String = "null") throws -> Shortlist {
        try JSONDecoder().decode(Shortlist.self, from: Data("""
            {"id": 4, "task": \(task), "origin": "agent-choice", "status": "picked", "pickedComponentId": "a/two",
             "decidedBy": "agent", "note": null, "agent": "codex", "project": null,
             "createdAt": "2026-11-21T06:37:08.744Z",
             "items": [
               {"position": 1, "componentId": "a/one", "name": "One", "library": "a", "sourceId": "a", "available": true,
                "renderable": true, "license": null, "licenseRestricted": false, "reason": null, "description": null, "poster": null, "demoUrl": null},
               {"position": 2, "componentId": "a/two", "name": "Two", "library": "a", "sourceId": "a", "available": true,
                "renderable": false, "license": "MIT", "licenseRestricted": false, "reason": "Small", "description": null, "poster": null, "demoUrl": null}
             ]}
            """.utf8))
    }

    @Test func readsTheEnginesDates() throws {
        let created = try #require(try shortlist().created)
        #expect(abs(created.timeIntervalSince1970 - 1_795_243_028.744) < 0.01)
    }

    @Test func namesItselfAfterItsTask() throws {
        #expect(try shortlist(task: "\"collapsible sidebar\"").title == "Collapsible sidebar")
        #expect(try shortlist().title == "Shortlist 4")
    }

    @Test func findsThePickedItem() throws {
        #expect(try shortlist().picked?.name == "Two")
    }
}
