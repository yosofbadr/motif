import Foundation
import Testing
@testable import MotifKit

/// These run a stand-in for the CLI, a shell script, through the same path as the real one.
final class EngineTests {
    let home: URL

    init() throws {
        home = URL.temporaryDirectory.appending(path: "motif-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
    }

    deinit { try? FileManager.default.removeItem(at: home) }

    private func engine(script: String) throws -> Engine {
        let file = home.appending(path: "motif.sh")
        try script.write(to: file, atomically: true, encoding: .utf8)
        try JSONEncoder().encode(["node": "/bin/sh", "bin": file.path]).write(to: home.appending(path: "engine.json"))
        return Engine(home: home)
    }

    @Test func aCommandReturnsItsData() async throws {
        struct Reply: Decodable, Sendable { let url: String }
        let engine = try engine(script: #"echo '{"ok":true,"data":{"url":"http://127.0.0.1:1/"}}'"#)
        #expect(try await engine.run(["gallery"], as: Reply.self).url == "http://127.0.0.1:1/")
    }

    @Test func aFailureKeepsTheEnginesMessageAndHint() async throws {
        let engine = try engine(script: #"echo '{"ok":false,"error":{"code":"GIT","message":"Clone failed.","hint":"Check the URL."}}'; exit 4"#)
        await #expect(throws: EngineError(code: "GIT", message: "Clone failed.", hint: "Check the URL.")) {
            try await engine.addLibrary("a/b") { _ in }
        }
    }

    @Test func anUpdateReportsTheLibraryThatFailed() async throws {
        let engine = try engine(script: #"echo '{"ok":true,"data":[{"sourceId":"a","ok":true},{"sourceId":"b","ok":false,"error":{"code":"GIT","message":"Could not fetch b."}}]}'; exit 1"#)
        await #expect(throws: EngineError(code: "GIT", message: "Could not fetch b.")) {
            try await engine.updateLibraries(["a", "b"]) { _ in }
        }
    }

    @Test func aCrashReportsTheLastErrorLines() async throws {
        let engine = try engine(script: "echo 'cannot find module' >&2; exit 1")
        await #expect(throws: EngineError(code: "INTERNAL", message: "Motif stopped unexpectedly.", hint: "cannot find module")) {
            try await engine.run(["init"])
        }
    }

    @Test func progressArrivesLineByLine() async throws {
        let engine = try engine(script: #"echo Cloning >&2; echo Indexing >&2; echo '{"ok":true,"data":{}}'"#)
        let (lines, continuation) = AsyncStream<String>.makeStream()
        try await engine.addLibrary("a/b") { continuation.yield($0) }
        continuation.finish()
        #expect(await lines.reduce(into: []) { $0.append($1) } == ["Cloning", "Indexing"])
    }

    @Test func userTextStaysBehindTheOptionTerminator() async throws {
        let log = home.appending(path: "arguments")
        let engine = try engine(script: #"printf '%s\n' "$@" > "# + "'\(log.path)'" + #"; echo '{"ok":true,"data":{}}'"#)
        try await engine.pick("--force", in: 3, note: "  thinner line ")
        let arguments = try String(contentsOf: log, encoding: .utf8).split(separator: "\n").map(String.init)
        #expect(arguments.suffix(6) == ["shortlist", "pick", "--note=thinner line", "--", "3", "--force"])
    }

    @Test func aMissingScriptIsNotUsed() throws {
        try JSONEncoder().encode(["node": "/bin/sh", "bin": "/nowhere/bin.js"]).write(to: home.appending(path: "engine.json"))
        #expect(EngineLocator(home: home).registered() == nil)
    }

    @Test func queriesAreEscapedForTheServer() throws {
        let url = Engine.url(try #require(URL(string: "http://127.0.0.1:4000/")), "api/search", [URLQueryItem(name: "q", value: "c++ & 100%")])
        #expect(url.absoluteString == "http://127.0.0.1:4000/api/search?q=c%2B%2B%20%26%20100%25")
    }
}
