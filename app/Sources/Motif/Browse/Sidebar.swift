import MotifKit
import SwiftUI

struct Sidebar: View {
    @Environment(AppModel.self) private var model
    @State private var removing: Library?

    var body: some View {
        @Bindable var model = model
        List(selection: $model.place) {
            Section {
                Label("All components", systemImage: "square.grid.2x2").tag(Place.all)
                Label("Favourites", systemImage: "star").tag(Place.favourites)
                Label("Shortlists", systemImage: "rectangle.on.rectangle")
                    .badge(model.waiting.count)
                    .tag(Place.shortlists)
            }

            if !model.libraries.isEmpty {
                Section("Libraries") {
                    ForEach(model.shownLibraries) { library in
                        Label {
                            Text(model.libraryName(library.id))
                        } icon: {
                            Swatch(library.id, dye: library.dye)
                        }
                        .badge(Text(library.count, format: .number).foregroundStyle(.tertiary))
                        .tag(Place.library(library.id))
                        .contextMenu { menu(for: library) }
                    }
                }

                Section("Categories") {
                    ForEach(categories, id: \.name) { category in
                        Label(category.name.categoryTitle, systemImage: category.name.categorySymbol)
                            .badge(Text(category.count, format: .number).foregroundStyle(.tertiary))
                            .tag(Place.category(category.name))
                    }
                }
            }
        }
        .safeAreaBar(edge: .bottom, spacing: 0) { footer }
        .scrollEdgeEffectStyle(.hard, for: .bottom)
        .confirmationDialog("Remove \(removing.map { model.libraryName($0.id) } ?? "")?", isPresented: .init(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { library in
            Button("Remove", role: .destructive) { Task { await model.removeLibrary(library) } }
        } message: { library in
            Text(library.type == "local"
                ? "Its components leave Motif. The folder itself is not touched."
                : "Its components and Motif’s downloaded copy are deleted. You can add it again later.")
        }
    }

    private var categories: [(name: String, count: Int)] {
        Dictionary(grouping: model.categories, by: \.category)
            .map { ($0.key, $0.value.reduce(0) { $0 + $1.count }) }
            .sorted { $0.0.categoryTitle.localizedStandardCompare($1.0.categoryTitle) == .orderedAscending }
    }

    @ViewBuilder private func menu(for library: Library) -> some View {
        Button("Update") { Task { await model.updateLibraries([library]) } }.disabled(model.job != nil)
        if let url = URL(string: library.origin), url.scheme == "https" {
            Link("Open Website", destination: url)
        } else if library.type == "local" {
            Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([URL(filePath: library.origin)]) }
        }
        Divider()
        Button("Remove…") { removing = library }.disabled(model.job != nil)
    }

    @ViewBuilder private var footer: some View {
        if let job = model.job {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                VStack(alignment: .leading, spacing: 1) {
                    Text(job.title).lineLimit(1)
                    if !job.detail.isEmpty {
                        Text(job.detail).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(12)
        } else {
            Button { model.isAddingLibrary = true } label: {
                Label("Add Library", systemImage: "plus").frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.borderless)
            .padding(12)
        }
    }
}

extension String {
    /// Categories are stored as slugs, such as `data-display`.
    var categoryTitle: String {
        let text = replacing("-", with: " ")
        return text.prefix(1).uppercased() + text.dropFirst()
    }

    var categorySymbol: String {
        switch self {
        case "animation": "wand.and.rays"
        case "background": "photo"
        case "button": "button.horizontal"
        case "cursor": "cursorarrow"
        case "data-display": "tablecells"
        case "disclosure": "chevron.down.square"
        case "effect": "sparkles"
        case "feedback": "exclamationmark.bubble"
        case "icon": "app.gift"
        case "input": "character.cursor.ibeam"
        case "layout": "rectangle.3.group"
        case "media": "play.rectangle"
        case "navigation": "sidebar.left"
        case "overlay": "macwindow.on.rectangle"
        case "text": "textformat"
        default: "square.dashed"
        }
    }
}
