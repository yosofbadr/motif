import AppKit
import MotifKit
import SwiftUI

/// Where the sidebar points.
enum Place: Hashable {
    case all, favourites, shortlists
    case library(String)
    case category(String)
}

/// Pages pushed on top of the grid.
enum Route: Hashable {
    case component(Component)
    case shortlist(Int)
}

@MainActor @Observable
final class AppModel {
    enum Phase: Equatable {
        case starting, ready
        case notInstalled
        case failed(EngineError)
    }

    /// A download or index run. One at a time: they compete for the same database.
    struct Job {
        let title: String
        var detail = ""
    }

    private(set) var engine: Engine
    private(set) var phase = Phase.starting
    private(set) var libraries: [Library] = []
    private(set) var categories: [CategoryCount] = []
    private(set) var shortlists: [Shortlist] = []
    private(set) var catalog: [CatalogEntry] = []
    private(set) var job: Job?
    private(set) var notice: Notice?

    let browser = Browser()
    let stills = StillRenderer()

    var place: Place? = .all {
        didSet {
            guard place != oldValue else { return }
            path = []
            browser.show(place ?? .all)
        }
    }
    var path: [Route] = []
    var isAddingLibrary = false
    /// Asks the search field to take the keyboard. The grid clears it.
    var isSearching = false
    var showsCode = false

    init() {
        engine = Self.configuredEngine()
        browser.engine = engine
        stills.engine = engine
    }

    private static func configuredEngine() -> Engine {
        let defaults = UserDefaults.standard
        let home = defaults.string(forKey: SettingsKey.dataFolder).flatMap { $0.isEmpty ? nil : URL(filePath: $0, directoryHint: .isDirectory) }
        let command = defaults.string(forKey: SettingsKey.command).flatMap { $0.isEmpty ? nil : URL(filePath: $0) }
        return Engine(home: home ?? EngineLocator.defaultHome, command: command)
    }

    // MARK: Loading

    /// Runs for as long as the window is open: start the engine, then follow changes on disk.
    func run() async {
        guard await connect() else { return }
        for await _ in IndexWatcher.changes(in: engine.home) {
            ImageStore.shared.invalidateAll()
            try? await reload()
        }
    }

    func reconnect() async {
        engine = Self.configuredEngine()
        browser.engine = engine
        stills.engine = engine
        phase = .starting
        await run()
    }

    private func connect() async -> Bool {
        do {
            try await engine.start()
            browser.reload()
            try await reload()
            phase = .ready
            return true
        } catch is CancellationError {
            return false
        } catch {
            let error = error as? EngineError ?? EngineError(code: "INTERNAL", message: error.localizedDescription)
            phase = error == .notInstalled ? .notInstalled : .failed(error)
            return false
        }
    }

    private func reload() async throws {
        async let index = engine.libraries()
        async let lists = engine.shortlists()
        async let popular = engine.catalog()
        let (newIndex, newLists, newCatalog) = try await (index, lists, popular)
        let libraryChanged = newIndex.sources != libraries
        libraries = newIndex.sources
        categories = newIndex.categories
        shortlists = newLists
        catalog = newCatalog
        NSApp.dockTile.badgeLabel = waiting.isEmpty ? nil : String(waiting.count)
        if libraryChanged, phase == .ready {
            ImageStore.shared.invalidateAll()
            browser.reload()
        }
    }

    // MARK: Lookups

    /// Shortlists an agent is waiting on.
    var waiting: [Shortlist] { shortlists.filter { $0.status == .pending } }

    func dye(for sourceId: String) -> Dye {
        libraries.first { $0.id == sourceId }?.dye ?? Dye(libraryId: sourceId)
    }

    /// The library's proper name, "React Bits", when the catalog knows it. The index has only its id.
    func libraryName(_ sourceId: String) -> String {
        catalog.first { $0.installed?.sourceId == sourceId }?.name ?? libraries.first { $0.id == sourceId }?.name ?? sourceId
    }

    /// The component a menu command applies to: the open one, else the one selected in the grid.
    var current: Component? {
        switch path.last {
        case .component(let component): component
        case .shortlist: nil
        case nil: place == .shortlists ? nil : browser.selected
        }
    }

    // MARK: Navigation

    func open(_ link: DeepLink) async {
        switch link {
        case .component(let id):
            path = []
            await push(id)
        case .search(let text, let library):
            place = library.map(Place.library) ?? .all
            path = []
            browser.query.text = text
        case .library(let id):
            // A link asks for the whole library, not the part that matches the last search.
            place = .library(id)
            path = []
            browser.query = SearchQuery(library: id)
        case .shortlist(let id):
            place = .shortlists
            path = [.shortlist(id)]
        case .addLibrary:
            isAddingLibrary = true
        }
    }

    func open(_ component: Component) {
        browser.selection = component.id
        path.append(.component(component))
    }

    /// Opens a component known only by id, on top of the current page.
    func push(_ id: Component.ID) async {
        await attempt { path.append(.component(try await engine.component(id).row)) }
    }

    /// Step to the next or previous result without going back to the grid.
    func step(_ offset: Int) {
        guard case .component(let component) = path.last, let next = browser.neighbour(of: component.id, offset) else { return }
        browser.selection = next.id
        path[path.count - 1] = .component(next)
    }

    // MARK: Component actions

    func copySource(of component: Component, variant: String? = nil) async {
        await attempt {
            let source = try await engine.source(of: component.id, variant: variant)
            copy(source.text, "Copied source", detail: component.licenceReminder)
        }
    }

    func copyPrompt(for component: Component) {
        copy(agentPrompt(for: component), "Copied prompt", detail: "Paste it into your coding agent.")
    }

    func copy(_ text: String, _ title: String, detail: String? = nil) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        notify(title, detail: detail)
    }

    func isFavourite(_ component: Component) -> Bool {
        browser.favourites[component.id] ?? component.favourite
    }

    func toggleFavourite(_ component: Component) async {
        let on = !isFavourite(component)
        browser.favourites[component.id] = on
        do {
            try await engine.setFavourite(component.id, on)
            if place == .favourites { browser.reload() }
        } catch {
            browser.favourites[component.id] = !on
            report(error)
        }
    }

    // MARK: Shortlists

    func pick(_ item: Shortlist.Item, in shortlist: Shortlist, note: String) async {
        await attempt {
            try await engine.pick(item.componentId, in: shortlist.id, note: note)
            try await reload()
        }
    }

    func reject(_ shortlist: Shortlist, note: String) async {
        await attempt {
            try await engine.reject(shortlist.id, note: note)
            try await reload()
        }
    }

    // MARK: Libraries

    /// Returns whether the library was added.
    @discardableResult
    func addLibrary(_ source: String, named name: String) async -> Bool {
        await runJob("Adding \(name)") { [engine] in try await engine.addLibrary(source, onProgress: $0) }
    }

    func updateLibraries(_ targets: [Library]) async {
        let title = targets.count == 1 ? "Updating \(libraryName(targets[0].id))" : "Updating libraries"
        await runJob(title) { [engine] in try await engine.updateLibraries(targets.map(\.id), onProgress: $0) }
    }

    func removeLibrary(_ library: Library) async {
        if place == .library(library.id) { place = .all }
        await runJob("Removing \(libraryName(library.id))") { [engine] _ in try await engine.removeLibrary(library.id) }
    }

    @discardableResult
    private func runJob(_ title: String, _ work: (@escaping @Sendable (String) -> Void) async throws -> Void) async -> Bool {
        if let job {
            notify("\(title) can’t start yet", detail: "\(job.title) is still running. Try again when it finishes.")
            return false
        }
        job = Job(title: title)
        defer { job = nil }
        do {
            try await work { line in
                Task { @MainActor in self.job?.detail = line }
            }
            try await reload()
            browser.reload()
            return true
        } catch {
            report(error)
            try? await reload() // Other libraries may have updated before one failed.
            return false
        }
    }

    // MARK: Notices

    struct Notice: Equatable, Identifiable {
        let id = UUID()
        let title: String
        let detail: String?
        var isError = false
    }

    private func attempt(_ work: () async throws -> Void) async {
        do { try await work() } catch { report(error) }
    }

    func report(_ error: any Error) {
        guard !(error is CancellationError) else { return }
        let error = error as? EngineError
            ?? EngineError(code: "INTERNAL", message: error.localizedDescription)
        show(Notice(title: error.message, detail: error.hint, isError: true), for: .seconds(8))
    }

    private func notify(_ title: String, detail: String? = nil) {
        show(Notice(title: title, detail: detail), for: .seconds(2.5))
    }

    private func show(_ notice: Notice, for duration: Duration) {
        self.notice = notice
        AccessibilityNotification.Announcement([notice.title, notice.detail].compactMap(\.self).joined(separator: ". ")).post()
        Task {
            try? await Task.sleep(for: duration)
            if self.notice?.id == notice.id { self.notice = nil }
        }
    }

    func dismissNotice() { notice = nil }
}

extension Component {
    var licenceReminder: String {
        license.map { "\($0). Keep its licence notice." } ?? "No licence found. Use it as a reference only."
    }
}
