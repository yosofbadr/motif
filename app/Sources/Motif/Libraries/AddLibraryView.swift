import MotifKit
import SwiftUI

/// Popular libraries to add in one click, and a field that takes any other.
struct AddLibraryView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var directory: Directory = .notLoaded
    @FocusState private var fieldFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                Text("Add a library").font(.title2.weight(.semibold))
                HStack {
                    TextField("Library", text: $text, prompt: Text("Search, or paste a GitHub or registry.json link"))
                        .textFieldStyle(.roundedBorder)
                        .focused($fieldFocused)
                        .onSubmit { if let address { add(address, named: address.sourceName) } }
                    Button("Choose Folder…", action: chooseFolder)
                }
                .controlSize(.large)
            }
            .padding(20)
            Divider()

            if let address {
                ContentUnavailableView {
                    Label(address.sourceName, systemImage: "shippingbox")
                } description: {
                    Text("Motif downloads the code and reads it. It never runs a library’s scripts or installs its packages.")
                } actions: {
                    Button("Add Library") { add(address, named: address.sourceName) }.buttonStyle(.borderedProminent).disabled(model.job != nil)
                }
            } else {
                results
            }

            Divider()
            HStack {
                if let job = model.job {
                    ProgressView().controlSize(.small)
                    Text(job.detail.isEmpty ? job.title : job.detail).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                }
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            .padding(16)
        }
        .frame(width: 600, height: 560)
        .onAppear { fieldFocused = true }
        .task(id: query.isEmpty) { if !query.isEmpty { await loadDirectory() } }
        // Adding a library changes which rows say Added.
        .onChange(of: model.libraries) { if case .loaded = directory { Task { await loadDirectory(again: true) } } }
    }

    @ViewBuilder private var results: some View {
        let popular = matches, others = directoryMatches
        if popular.isEmpty, others.isEmpty, !model.catalog.isEmpty, directory != .loading {
            ContentUnavailableView(
                "Nothing matches “\(query)”", systemImage: "magnifyingglass",
                description: Text(directory == .unavailable
                    ? "The shadcn registry directory can’t be reached right now. You can still paste a link above."
                    : "Any public Git repository or shadcn registry works too. Paste its link above."))
        } else {
            List {
                ForEach(popular) { entry in CatalogRow(entry: entry) { add(entry.repository, named: entry.name) } }
                if !others.isEmpty {
                    Section("From the shadcn registry directory") {
                        ForEach(others) { library in DirectoryRow(library: library) { add(library.name, named: library.name) } }
                    }
                } else if directory == .loading {
                    HStack { ProgressView().controlSize(.small); Text("Searching the shadcn registry directory").foregroundStyle(.secondary) }
                }
            }
            .listStyle(.inset)
        }
    }

    private enum Directory: Equatable {
        case notLoaded, loading, loaded([DirectoryLibrary]), unavailable
    }

    private func loadDirectory(again: Bool = false) async {
        if case .loaded = directory, !again { return }
        if !again { directory = .loading }
        do { directory = .loaded(try await model.engine.directory()) } catch { if !again { directory = .unavailable } }
    }

    private var query: String { text.trimmingCharacters(in: .whitespaces) }

    private var directoryMatches: [DirectoryLibrary] {
        guard case .loaded(let libraries) = directory, !query.isEmpty else { return [] }
        let named = libraries.filter { $0.name.localizedStandardContains(query) }
        let described = libraries.filter { !$0.name.localizedStandardContains(query) && $0.description.localizedStandardContains(query) }
        return named + described
    }

    private var matches: [CatalogEntry] {
        let text = query
        return text.isEmpty ? model.catalog : model.catalog.filter {
            ([$0.name, $0.description, $0.repository] + $0.frameworks).contains { $0.localizedStandardContains(text) }
        }
    }

    /// The text when it is somewhere to download from and not a search.
    private var address: String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.hasPrefix("https://") || text.hasPrefix("git@") || text.hasPrefix("/") || text.hasPrefix("~/") ? text : nil
    }

    private func add(_ source: String, named name: String) {
        Task { if await model.addLibrary(source, named: name) { text = "" } }
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.prompt = "Add"
        panel.message = "Choose a folder of components."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        add(url.path, named: url.lastPathComponent)
    }
}

private struct CatalogRow: View {
    @Environment(AppModel.self) private var model
    let entry: CatalogEntry
    let add: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Swatch(entry.id, dye: entry.dye, size: 28)
            VStack(alignment: .leading, spacing: 3) {
                Text(entry.name).fontWeight(.medium)
                Text(entry.description).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Text("\(entry.license) licence, \(entry.stars.formatted(.number.notation(.compactName))) stars")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Spacer(minLength: 12)
            if entry.installed != nil {
                Text("Added").foregroundStyle(.secondary)
            } else {
                Button("Add", action: add).disabled(model.job != nil).accessibilityLabel("Add \(entry.name)")
            }
        }
        .padding(.vertical, 6)
        .contextMenu { if let url = URL(string: entry.website) { Link("Open Website", destination: url) } }
    }
}

private struct DirectoryRow: View {
    @Environment(AppModel.self) private var model
    let library: DirectoryLibrary
    let add: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(library.name).fontWeight(.medium)
                if !library.description.isEmpty { Text(library.description).foregroundStyle(.secondary).lineLimit(2) }
                if let count = library.components {
                    Text("\(count.formatted()) items").font(.callout).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 12)
            if library.installed {
                Text("Added").foregroundStyle(.secondary)
            } else {
                Button("Add", action: add).disabled(model.job != nil).accessibilityLabel("Add \(library.name)")
            }
        }
        .padding(.vertical, 6)
        .contextMenu { if let url = library.website.flatMap(URL.init(string:)) { Link("Open Website", destination: url) } }
    }
}

private extension String {
    /// `https://github.com/owner/name.git` becomes `name`.
    var sourceName: String {
        let last = (self as NSString).lastPathComponent
        if last == "registry.json" { return URL(string: self)?.host() ?? last }
        return last.hasSuffix(".git") ? String(last.dropLast(4)) : last
    }
}
