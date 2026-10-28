import MotifKit
import SwiftUI

struct BrowseView: View {
    @Environment(AppModel.self) private var model
    @FocusState private var gridFocused: Bool
    @FocusState private var searchFocused: Bool
    @AppStorage(SettingsKey.tileWidth) private var tileWidth = 250.0
    @State private var pinchStart: Double?

    private let spacing = 20.0

    var body: some View {
        @Bindable var browser = model.browser

        Group {
            if browser.results.isEmpty, !browser.isLoading {
                EmptyResults()
            } else {
                grid
            }
        }
        .navigationTitle(title)
        .navigationSubtitle(subtitle)
        .searchable(text: $browser.query.text, placement: .toolbar, prompt: "3d tilt card, number counter…")
        .searchFocused($searchFocused)
        .onSubmit(of: .search) {
            browser.selectFirst()
            gridFocused = true
        }
        .toolbar { ToolbarItem { filter } }
        .defaultFocus($gridFocused, true)
        // Coming back from a component, macOS would hand the keyboard to the search field if it had it last.
        .onChange(of: model.path.isEmpty) { _, isBack in
            guard isBack, !model.isSearching else { return }
            searchFocused = false
            gridFocused = true
        }
        .task(id: model.isSearching) {
            guard model.isSearching else { return }
            searchFocused = true
            model.isSearching = false
        }
    }

    private var grid: some View {
        GeometryReader { proxy in
            let columns = max(1, Int((proxy.size.width - 2 * spacing + spacing) / (tileWidth + spacing)))
            ScrollViewReader { scroller in
                ScrollView {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: spacing), count: columns), spacing: spacing) {
                        ForEach(model.browser.results) { component in
                            Tile(component: component, isSelected: component.id == model.browser.selection)
                                .onTapGesture {
                                    model.browser.selection = nil
                                    model.open(component)
                                }
                                .accessibilityAction { model.open(component) }
                                .onAppear { model.browser.loadMore(after: component) }
                        }
                    }
                    .padding(spacing)
                }
                .focusable()
                .focusEffectDisabled()
                .focused($gridFocused)
                // Not onMoveCommand: the scroll view would scroll on arrows before that is asked.
                .onKeyPress(keys: [.leftArrow, .rightArrow, .upArrow, .downArrow], phases: [.down, .repeat]) { press in
                    guard press.modifiers.isDisjoint(with: [.command, .option, .control]) else { return .ignored }
                    let offset = switch press.key {
                    case .leftArrow: -1
                    case .rightArrow: 1
                    case .upArrow: -columns
                    default: columns
                    }
                    model.browser.moveSelection(by: offset)
                    return .handled
                }
                // Typing with the grid in front starts a search, as it does in Finder.
                .onKeyPress(characters: .alphanumerics, phases: .down) { press in
                    guard press.modifiers.isDisjoint(with: [.command, .option, .control]) else { return .ignored }
                    model.browser.query.text = press.characters
                    searchFocused = true
                    return .handled
                }
                .onKeyPress(keys: [.return, .space]) { _ in
                    guard let selected = model.browser.selected else { return .ignored }
                    model.open(selected)
                    return .handled
                }
                .onChange(of: model.browser.selection) { _, id in
                    if gridFocused, let id { scroller.scrollTo(id) }
                }
                .onChange(of: model.browser.query) {
                    if let first = model.browser.results.first { scroller.scrollTo(first.id, anchor: .bottom) }
                }
                .onAppear { if !model.isSearching, !searchFocused { gridFocused = true } }
            }
        }
        .gesture(MagnifyGesture()
            .onChanged { value in
                let start = pinchStart ?? tileWidth
                pinchStart = start
                tileWidth = min(max(start * value.magnification, TileWidth.range.lowerBound), TileWidth.range.upperBound)
            }
            .onEnded { _ in pinchStart = nil })
    }

    private var title: String {
        switch model.place {
        case .favourites: "Favourites"
        case .library(let id): model.libraryName(id)
        case .category(let name): name.categoryTitle
        default: "All components"
        }
    }

    private var subtitle: String {
        let browser = model.browser
        guard !browser.results.isEmpty else { return "" }
        let count = browser.total.formatted() + (browser.totalIsLowerBound ? "+" : "")
        let kind = model.framework.map { $0.frameworkName + " " } ?? ""
        return browser.total == 1 ? "1 \(kind)component" : "\(count) \(kind)components"
    }

    /// The sidebar sets a library or a category; this narrows by the other one.
    @ViewBuilder private var filter: some View {
        @Bindable var browser = model.browser
        let narrows = switch model.place {
        case .library: browser.query.category != nil
        case .category: browser.query.library != nil
        default: browser.query.category != nil || browser.query.library != nil
        }
        let isOn = narrows || model.framework != nil
        Menu {
            if case .library = model.place {} else {
                Picker("Library", selection: $browser.query.library) {
                    Text("Every library").tag(String?.none)
                    ForEach(model.shownLibraries) { Text(model.libraryName($0.id)).tag(Optional($0.id)) }
                }
                .pickerStyle(.inline)
            }
            if case .category = model.place {} else {
                Picker("Category", selection: $browser.query.category) {
                    Text("Every category").tag(String?.none)
                    ForEach(filterCategories, id: \.self) { Text($0.categoryTitle).tag(Optional($0)) }
                }
                .pickerStyle(.inline)
            }
            if model.frameworks.count > 1 {
                @Bindable var model = model
                Picker("Framework", selection: $model.framework) {
                    Text("Every framework").tag(String?.none)
                    ForEach(model.frameworks, id: \.framework) { Text($0.framework.frameworkName).tag(Optional($0.framework)) }
                }
                .pickerStyle(.inline)
            }
        } label: {
            Label("Filter", systemImage: isOn ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease")
        }
        .help(model.frameworks.count > 1 ? "Filter by library, category or framework" : "Filter by library or category")
    }

    private var filterCategories: [String] {
        let library = model.browser.query.library
        return Set(model.categories.filter { library == nil || $0.sourceId == library }.map(\.category)).sorted()
    }
}

/// Says why the grid is empty and what to do about it.
private struct EmptyResults: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let query = model.browser.query
        if let error = model.browser.error {
            ContentUnavailableView {
                Label("Search failed", systemImage: "exclamationmark.triangle")
            } description: {
                Text([error.message, error.hint].compactMap(\.self).joined(separator: "\n"))
            } actions: {
                Button("Try Again") { model.browser.reload() }
            }
        } else if model.libraries.isEmpty {
            ContentUnavailableView {
                Label("Add your first library", systemImage: "square.grid.2x2")
            } description: {
                Text("Motif searches the component libraries you add. Everything is stored on this Mac.")
            } actions: {
                Button("Add Library…") { model.isAddingLibrary = true }.buttonStyle(.borderedProminent)
            }
        } else if query.favouritesOnly, query.text.isEmpty, model.framework == nil {
            ContentUnavailableView("No favourites yet", systemImage: "star", description: Text("Star a component with ⇧⌘F. Agents prefer your favourites when options are equally good."))
        } else {
            ContentUnavailableView {
                Label(title(for: query.text), systemImage: "magnifyingglass")
            } description: {
                Text(query.text.isEmpty ? "A filter is hiding everything." : "Describe what it does, such as “typing effect”, or remove a filter.")
            } actions: {
                if model.framework != nil { Button("Show Every Framework") { model.framework = nil } }
                if model.place != .all { Button("Search Every Library") { model.place = .all } }
            }
        }
    }
}

private extension EmptyResults {
    func title(for text: String) -> String {
        if !text.isEmpty { return "Nothing matches “\(text)”" }
        return model.framework.map { "No \($0.frameworkName) components here" } ?? "No components here"
    }
}

enum TileWidth {
    static let range = 180.0...520.0
}
