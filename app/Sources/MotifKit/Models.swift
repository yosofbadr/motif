import Foundation

/// One component in a grid: a search result or an alternative.
public struct Component: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let library: String
    public let sourceId: String
    public let description: String?
    public let category: String?
    public let framework: String
    public let engines: [String]
    public let license: String?
    public let licenseRestricted: Bool
    public let renderable: Bool
    public var favourite: Bool
    public let posterPath: String?
    public let clipPath: String?
    public let thumbnailPath: String?
    public let demoUrl: String?
    public let upstreamUrl: String?

    public init(
        id: String, name: String, library: String, sourceId: String, description: String?,
        category: String?, framework: String, engines: [String] = [], license: String?,
        licenseRestricted: Bool, renderable: Bool, favourite: Bool, posterPath: String?,
        clipPath: String?, thumbnailPath: String?, demoUrl: String?, upstreamUrl: String?
    ) {
        self.id = id
        self.name = name
        self.library = library
        self.sourceId = sourceId
        self.description = description
        self.category = category
        self.framework = framework
        self.engines = engines
        self.license = license
        self.licenseRestricted = licenseRestricted
        self.renderable = renderable
        self.favourite = favourite
        self.posterPath = posterPath
        self.clipPath = clipPath
        self.thumbnailPath = thumbnailPath
        self.demoUrl = demoUrl
        self.upstreamUrl = upstreamUrl
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        library = try c.decode(String.self, forKey: .library)
        sourceId = try c.decode(String.self, forKey: .sourceId)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        category = try c.decodeIfPresent(String.self, forKey: .category)
        framework = try c.decode(String.self, forKey: .framework)
        engines = try c.decodeIfPresent([String].self, forKey: .engines) ?? []
        license = try c.decodeIfPresent(String.self, forKey: .license)
        licenseRestricted = try c.decode(Bool.self, forKey: .licenseRestricted)
        renderable = try c.decode(Bool.self, forKey: .renderable)
        favourite = try c.decode(Bool.self, forKey: .favourite)
        posterPath = try c.decodeIfPresent(String.self, forKey: .posterPath)
        clipPath = try c.decodeIfPresent(String.self, forKey: .clipPath)
        thumbnailPath = try c.decodeIfPresent(String.self, forKey: .thumbnailPath)
        demoUrl = try c.decodeIfPresent(String.self, forKey: .demoUrl)
        upstreamUrl = try c.decodeIfPresent(String.self, forKey: .upstreamUrl)
    }
}

public struct SearchPage: Codable, Sendable {
    public let total: Int
    public let totalIsLowerBound: Bool
    public let results: [Component]
}

public struct SimilarPage: Codable, Sendable {
    public let results: [Component]
}

public struct Library: Codable, Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let count: Int
    public let type: String
    public let origin: String
    public let license: String?
    public let licenseRestricted: Bool
    public let status: String
    public let statusMessage: String?
    public let dye: Dye
}

public struct CategoryCount: Codable, Hashable, Sendable {
    public let sourceId: String
    public let category: String
    public let count: Int
}

public struct FrameworkCount: Codable, Hashable, Sendable {
    public let framework: String
    public let count: Int
}

public struct LibraryIndex: Codable, Sendable {
    public let sources: [Library]
    public let categories: [CategoryCount]
    /// Every framework in the index, largest first, whichever one the counts above are for.
    public let frameworks: [FrameworkCount]

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sources = try c.decode([Library].self, forKey: .sources)
        categories = try c.decode([CategoryCount].self, forKey: .categories)
        // An engine older than the app does not send this. The app then offers no framework filter.
        frameworks = try c.decodeIfPresent([FrameworkCount].self, forKey: .frameworks) ?? []
    }
}

/// Everything the component page shows apart from its code.
public struct ComponentDetail: Codable, Sendable {
    public struct Entry: Codable, Hashable, Identifiable, Sendable {
        public let index: Int
        public let label: String
        public var id: Int { index }
    }

    public struct Variant: Codable, Hashable, Sendable {
        public let name: String
        public let label: String
    }

    public struct Dependencies: Codable, Sendable {
        public let runtime: [String]
        public let registry: [String]
    }

    public struct Prop: Codable, Hashable, Identifiable, Sendable {
        public let name: String
        public let type: String?
        public let `default`: String?
        public let required: Bool
        public var id: String { name }
    }

    public let id: String
    public let name: String
    public let library: String
    public let sourceId: String
    public let description: String?
    public let category: String?
    public let framework: String
    public let engines: [String]
    public let styling: [String]
    public let license: String?
    public let licenseRestricted: Bool
    public let licenseGuidance: String
    public let install: String?
    public let dependencies: Dependencies
    public let entries: [Entry]
    public let variants: [Variant]
    public let props: [Prop]
    public let favourite: Bool
    public let renderable: Bool
    public let posterPath: String?
    public let clipPath: String?
    public let thumbnailPath: String?
    public let demoUrl: String?
    public let upstreamUrl: String?

    /// The same component as a grid row, for deep links that arrive without one.
    public var row: Component {
        Component(
            id: id, name: name, library: library, sourceId: sourceId, description: description,
            category: category, framework: framework, engines: engines, license: license,
            licenseRestricted: licenseRestricted, renderable: renderable, favourite: favourite,
            posterPath: posterPath, clipPath: clipPath, thumbnailPath: thumbnailPath,
            demoUrl: demoUrl, upstreamUrl: upstreamUrl
        )
    }
}

public struct SourceListing: Codable, Sendable {
    public struct File: Codable, Hashable, Identifiable, Sendable {
        public let path: String
        public let label: String?
        public let content: String?
        public let truncated: Bool

        public var id: String { path }
        public var title: String { label ?? (path as NSString).lastPathComponent }
    }

    public let files: [File]
}

public struct Shortlist: Codable, Hashable, Identifiable, Sendable {
    public enum Status: String, Codable, Sendable { case pending, picked, rejected }
    public enum Origin: String, Codable, Sendable { case proposal, user, agentChoice = "agent-choice" }

    public struct Item: Codable, Hashable, Identifiable, Sendable {
        public let position: Int
        public let componentId: String
        public let name: String
        public let library: String
        public let sourceId: String
        public let available: Bool
        public let renderable: Bool
        public let license: String?
        public let licenseRestricted: Bool
        public let reason: String?
        public let description: String?
        public let preview: String?
        public let poster: String?
        public let demoUrl: String?
        public var id: String { componentId }
    }

    public let id: Int
    public let task: String?
    public let origin: Origin
    public let status: Status
    public let pickedComponentId: String?
    public let decidedBy: String?
    public let note: String?
    public let agent: String?
    public let project: String?
    public let createdAt: String
    public let items: [Item]

    /// Agents write the task as a phrase, so it gets a capital here.
    public var title: String { task.map { $0.prefix(1).uppercased() + $0.dropFirst() } ?? "Shortlist \(id)" }
    public var picked: Item? { items.first { $0.componentId == pickedComponentId } }
    public var created: Date? { try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(createdAt) }
}

public struct ShortlistPage: Codable, Sendable {
    public let shortlists: [Shortlist]
}

public struct CatalogEntry: Codable, Hashable, Identifiable, Sendable {
    public struct Installed: Codable, Hashable, Sendable {
        public let sourceId: String
        public let components: Int
    }

    public let id: String
    public let name: String
    public let repository: String
    public let description: String
    public let frameworks: [String]
    public let license: String
    public let stars: Int
    public let website: String
    public let note: String?
    public let dye: Dye
    public let installed: Installed?
}

public struct CatalogPage: Codable, Sendable {
    public let entries: [CatalogEntry]
}

/// A library in shadcn's public registry directory.
public struct DirectoryLibrary: Codable, Hashable, Identifiable, Sendable {
    /// `@cult-ui`, which is also what adds it.
    public let name: String
    public let description: String
    public let website: String?
    public let components: Int?
    public let installed: Bool

    public var id: String { name }
}

public struct DirectoryPage: Codable, Sendable {
    public let libraries: [DirectoryLibrary]
}

/// What `motif setup` changes, or would change, for one coding agent.
public struct AgentSetup: Codable, Hashable, Sendable {
    public struct Change: Codable, Hashable, Sendable {
        /// `add`, `update`, `remove`, `none`, or `kept` when the user's own version stays.
        public let action: String
        public let steps: [String]
        public let note: String?
    }

    public let label: String
    public let changes: [Change]

    public var steps: [String] { changes.flatMap(\.steps) }
    public var kept: String? { changes.first { $0.action == "kept" }?.note }
}
