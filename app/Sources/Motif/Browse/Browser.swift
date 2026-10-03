import MotifKit
import SwiftUI

/// The search behind the grid: query, results and selection.
@MainActor @Observable
final class Browser {
    private static let pageSize = 60

    @ObservationIgnored var engine: Engine?

    var query = SearchQuery() {
        didSet {
            guard query != oldValue else { return }
            let isNewText = query.text != oldValue.text
            // New words mean new results, so Return should go to the best match.
            if isNewText { selection = nil }
            search(debounced: isNewText)
        }
    }
    private(set) var results: [Component] = []
    private(set) var total = 0
    private(set) var totalIsLowerBound = false
    private(set) var isLoading = true
    private(set) var error: EngineError?
    var selection: Component.ID?
    /// Stars changed in this session, so rows stay right without a new search.
    var favourites: [Component.ID: Bool] = [:]

    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var selectsFirst = false

    var selected: Component? { results.first { $0.id == selection } }

    func show(_ place: Place) {
        var next = SearchQuery(text: query.text)
        switch place {
        case .all, .shortlists: break
        case .favourites: next.favouritesOnly = true
        case .library(let id): next.library = id
        case .category(let name): next.category = name
        }
        query = next
    }

    func reload() { search(debounced: false) }

    private func search(debounced: Bool) {
        task?.cancel()
        isLoading = true
        task = Task {
            if debounced { try? await Task.sleep(for: .milliseconds(40)) }
            guard !Task.isCancelled, let engine else { return }
            do {
                let page = try await engine.search(query, limit: Self.pageSize)
                try Task.checkCancellation()
                results = page.results
                total = page.total
                totalIsLowerBound = page.totalIsLowerBound
                error = nil
                if selected == nil { selection = selectsFirst ? results.first?.id : nil }
                selectsFirst = false
            } catch {
                guard !Task.isCancelled else { return }
                self.error = error as? EngineError ?? EngineError(code: "INTERNAL", message: error.localizedDescription)
            }
            isLoading = false
        }
    }

    /// Called as tiles appear. Fetches the next page a few rows before the end.
    func loadMore(after component: Component) {
        guard !isLoading, results.count < total, results.suffix(12).contains(component) else { return }
        isLoading = true
        task = Task {
            defer { if !Task.isCancelled { isLoading = false } }
            guard let page = try? await engine?.search(query, limit: Self.pageSize, offset: results.count), !Task.isCancelled else { return }
            // The index may have changed between pages, so drop anything already shown.
            let known = Set(results.map(\.id))
            let fresh = page.results.filter { !known.contains($0.id) }
            results += fresh
            total = fresh.isEmpty ? results.count : page.total
        }
    }

    func neighbour(of id: Component.ID, _ offset: Int) -> Component? {
        guard let index = results.firstIndex(where: { $0.id == id }) else { return nil }
        return results.indices.contains(index + offset) ? results[index + offset] : nil
    }

    /// Selects the best match, now or when the running search ends.
    func selectFirst() {
        if isLoading { selectsFirst = true } else { selection = selection ?? results.first?.id }
    }

    func moveSelection(by offset: Int) {
        guard let selected else {
            selection = results.first?.id
            return
        }
        if let next = neighbour(of: selected.id, offset) { selection = next.id }
    }
}
