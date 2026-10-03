import Foundation

public struct EngineError: LocalizedError, Decodable, Equatable, Sendable {
    public let code: String
    public let message: String
    public let hint: String?

    public init(code: String, message: String, hint: String? = nil) {
        self.code = code
        self.message = message
        self.hint = hint
    }

    public static let notInstalled = EngineError(code: "NOT_INSTALLED", message: "Motif’s command line tool was not found.")

    public var errorDescription: String? { message }
    public var recoverySuggestion: String? { hint }
}

/// The app's only way to the index.
///
/// Reads go to the engine's loopback server, which stays warm and answers a
/// search in milliseconds. Changes run the CLI, so the server can stay read-only.
/// The server is shared with the browser gallery and stops itself when unused;
/// a refused connection starts it again.
public actor Engine {
    public nonisolated let home: URL
    private let locator: EngineLocator
    private let session: URLSession
    private var command: EngineCommand?
    private var server: Task<URL, any Error>?

    public init(home: URL = EngineLocator.defaultHome, command override: URL? = nil) {
        self.home = home
        locator = EngineLocator(home: home, override: override)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 20
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        session = URLSession(configuration: configuration)
    }

    // MARK: Server

    /// The server's address. Starts it when needed; callers that arrive meanwhile share the launch.
    @discardableResult
    public func start() async throws -> URL {
        if let server { return try await server.value }
        let launch = Task {
            if let running = await existingServer() { return running }
            struct Launch: Decodable { let url: URL }
            return try await run(["gallery", "--detach", "--no-open"], as: Launch.self).url
        }
        server = launch
        do {
            return try await launch.value
        } catch {
            server = nil
            throw error
        }
    }

    /// Reuses an already-running gallery server without spawning Node, when `gallery.json` is fresh and `/api/ping` answers.
    private func existingServer() async -> URL? {
        struct State: Decodable { let port: Int; let url: URL }
        struct Ping: Decodable { let app: String }
        let stateFile = home.appending(path: "gallery.json")
        guard
            let data = try? Data(contentsOf: stateFile),
            let state = try? JSONDecoder().decode(State.self, from: data),
            state.port > 0, state.port <= 65535
        else { return nil }
        // If the CLI script was rebuilt after the server started, let `--detach` replace it.
        if let script = (command ?? locator.registered())?.script,
           let stateDate = try? FileManager.default.attributesOfItem(atPath: stateFile.path)[.modificationDate] as? Date,
           let scriptDate = try? FileManager.default.attributesOfItem(atPath: script.path)[.modificationDate] as? Date,
           scriptDate > stateDate
        {
            return nil
        }
        var request = URLRequest(url: state.url.appending(path: "api/ping"))
        request.timeoutInterval = 0.8
        guard
            let (body, response) = try? await session.data(for: request),
            (response as? HTTPURLResponse)?.statusCode == 200,
            let ping = try? JSONDecoder().decode(Ping.self, from: body),
            ping.app == "motif-gallery"
        else { return nil }
        return state.url
    }

    public func get<Value: Decodable & Sendable>(_ path: String, _ query: [String: String?] = [:], as: Value.Type = Value.self) async throws -> Value {
        let items = query.compactMap { name, value in value.map { URLQueryItem(name: name, value: $0) } }
        let (data, response) = try await fetch(path, items.sorted { $0.name < $1.name })
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Self.failure(in: data) }
        return try JSONDecoder().decode(Value.self, from: data)
    }

    private func fetch(_ path: String, _ query: [URLQueryItem]) async throws -> (Data, URLResponse) {
        let base = try await start()
        do {
            return try await session.data(from: Self.url(base, path, query))
        } catch let error as URLError where [.cannotConnectToHost, .networkConnectionLost].contains(error.code) {
            // Another request may have restarted it already.
            if try await server?.value == base { server = nil }
            return try await session.data(from: Self.url(start(), path, query))
        }
    }

    /// `+` is legal in a query, but the server reads it as a space.
    static func url(_ base: URL, _ path: String, _ query: [URLQueryItem]) -> URL {
        var parts = URLComponents(url: base.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { parts.queryItems = query }
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacing("+", with: "%2B")
        return parts.url!
    }

    private static func failure(in data: Data) -> EngineError {
        struct Body: Decodable { let error: String, code: String?, hint: String? }
        let body = try? JSONDecoder().decode(Body.self, from: data)
        return EngineError(code: body?.code ?? "INTERNAL", message: body?.error ?? "The engine sent an unreadable answer.", hint: body?.hint)
    }

    // MARK: Commands

    private struct Envelope<Value: Decodable>: Decodable {
        let ok: Bool
        let data: Value?
        let error: EngineError?
    }

    private struct Ignored: Decodable, Sendable {}

    public func run(_ arguments: [String], onProgress: (@Sendable (String) -> Void)? = nil) async throws {
        _ = try await run(arguments, as: Ignored.self, onProgress: onProgress)
    }

    public func run<Value: Decodable & Sendable>(
        _ arguments: [String], as: Value.Type, path: String? = nil, onProgress: (@Sendable (String) -> Void)? = nil
    ) async throws -> Value {
        if command == nil { command = await locator.locate() }
        guard let command else { throw EngineError.notInstalled }

        let options = ["--json", "--no-color", "--home", home.path] + (onProgress == nil ? ["--quiet"] : [])
        let result = try await Subprocess.run(
            command.node, [command.script.path] + options + arguments,
            environment: Self.environment(node: command.node, path: path), onErrorLine: onProgress
        )
        guard let envelope = try? JSONDecoder().decode(Envelope<Value>.self, from: Data(result.standardOutput.utf8)) else {
            let detail = result.standardError.split(separator: "\n").suffix(3).joined(separator: "\n")
            throw EngineError(code: "INTERNAL", message: "Motif stopped unexpectedly.", hint: detail.isEmpty ? nil : detail)
        }
        if let error = envelope.error { throw error }
        guard let value = envelope.data else { throw EngineError(code: "INTERNAL", message: "Motif returned no data.") }
        return value
    }

    /// The engine calls git and ffmpeg, which the PATH of a Dock app leaves out when they come from Homebrew.
    private static func environment(node: URL, path: String?) -> [String: String] {
        var environment = ProcessInfo.processInfo.environment
        let folders = [node.deletingLastPathComponent().path, "/opt/homebrew/bin", "/usr/local/bin", path ?? environment["PATH"] ?? "/usr/bin:/bin"]
        environment["PATH"] = folders.joined(separator: ":")
        environment["NODE_NO_WARNINGS"] = "1"
        return environment
    }
}
