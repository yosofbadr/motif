import Foundation

public struct SearchQuery: Equatable, Sendable {
    public var text = ""
    public var library: String?
    public var category: String?
    public var framework: String?
    public var favouritesOnly = false

    public init(text: String = "", library: String? = nil, category: String? = nil, framework: String? = nil, favouritesOnly: Bool = false) {
        self.text = text
        self.library = library
        self.category = category
        self.framework = framework
        self.favouritesOnly = favouritesOnly
    }
}

extension Engine {
    /// Counts are for one framework when it is given.
    public func libraries(framework: String? = nil) async throws -> LibraryIndex { try await get("api/libraries", ["framework": framework]) }

    public func catalog() async throws -> [CatalogEntry] { try await get("api/catalog", as: CatalogPage.self).entries }

    public func directory() async throws -> [DirectoryLibrary] { try await get("api/directory", as: DirectoryPage.self).libraries }

    public func search(_ query: SearchQuery, limit: Int, offset: Int = 0) async throws -> SearchPage {
        try await get("api/search", [
            "q": query.text, "library": query.library, "category": query.category, "framework": query.framework,
            "favourites": query.favouritesOnly ? "1" : nil, "limit": String(limit), "offset": String(offset),
        ])
    }

    public func component(_ id: String) async throws -> ComponentDetail { try await get("api/component", ["id": id]) }

    public func similar(to id: String) async throws -> [Component] {
        try await get("api/similar", ["id": id, "limit": "6"], as: SimilarPage.self).results
    }

    public func source(of id: String, variant: String? = nil) async throws -> SourceListing {
        try await get("api/source", ["id": id, "variant": variant])
    }

    public func shortlists() async throws -> [Shortlist] {
        try await get("api/shortlists", ["limit": "100"], as: ShortlistPage.self).shortlists
    }

    /// The page that runs a component. Load it only in a web view.
    public func renderURL(_ id: String, entry: Int = 0, dark: Bool) async throws -> URL {
        // The web view cannot restart a server that stopped while the app sat idle, so this checks first.
        struct Ping: Decodable, Sendable {}
        _ = try await get("api/ping", as: Ping.self)
        let query = [URLQueryItem(name: "id", value: id), URLQueryItem(name: "entry", value: String(entry))]
        return try await Self.url(start(), "render", dark ? query + [URLQueryItem(name: "theme", value: "dark")] : query)
    }

    // `--` ends the options, so an id or path that starts with a dash is never read as one.

    public func setFavourite(_ id: String, _ on: Bool) async throws { try await run(["fav", on ? "add" : "remove", "--", id]) }

    public func pick(_ componentId: String, in shortlist: Int, note: String?) async throws {
        try await run(["shortlist", "pick"] + Self.note(note) + ["--", String(shortlist), componentId])
    }

    public func reject(_ shortlist: Int, note: String?) async throws {
        try await run(["shortlist", "reject"] + Self.note(note) + ["--", String(shortlist)])
    }

    /// Adds Motif to a coding agent, or takes it back. With `dryRun` it only says what it would do.
    public func setUpAgent(_ client: String, undo: Bool = false, dryRun: Bool = false, path: String?) async throws -> AgentSetup {
        try await run(["setup", client] + (undo ? ["--undo"] : []) + (dryRun ? ["--dry-run"] : []), as: AgentSetup.self, path: path)
    }

    public static func shellPath() async -> String? { await EngineLocator.shellPath() }

    public func addLibrary(_ source: String, onProgress: @escaping @Sendable (String) -> Void) async throws {
        try await run(["add", "--", source], onProgress: onProgress)
    }

    public func updateLibraries(_ ids: [String], onProgress: @escaping @Sendable (String) -> Void) async throws {
        let updates = try await run(["update", "--"] + ids, as: [LibraryUpdate].self, onProgress: onProgress)
        if let error = updates.lazy.compactMap(\.error).first { throw error }
    }

    /// The command succeeds even when some libraries fail, so each one carries its own error.
    private struct LibraryUpdate: Decodable, Sendable { let error: EngineError? }

    public func removeLibrary(_ id: String) async throws { try await run(["remove", "--", id]) }

    private static func note(_ text: String?) -> [String] {
        let text = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return text.isEmpty ? [] : ["--note=\(text)"]
    }
}
