import MotifKit
import SwiftUI

/// One component: running on a stage, or as code, with its facts at the side.
struct ComponentPage: View {
    @Environment(AppModel.self) private var model
    let component: Component

    @State private var detail: ComponentDetail?
    @State private var similar: [Component] = []
    @State private var variant: String?
    @FocusState private var pageFocused: Bool
    @AppStorage(SettingsKey.showsInspector) private var showsInspector = true

    var body: some View {
        @Bindable var model = model
        Group {
            if model.showsCode {
                CodePane(component: component, variants: detail?.variants ?? [], variant: $variant)
            } else {
                Stage(component: component, entries: detail?.entries ?? [])
            }
        }
        // The page takes the keyboard. Otherwise the first button does, and Return would press it.
        .focusable()
        .focusEffectDisabled()
        .focused($pageFocused)
        .defaultFocus($pageFocused, true)
        .onAppear { pageFocused = true }
        .onKeyPress(.escape) {
            guard !model.path.isEmpty else { return .ignored }
            model.path.removeLast()
            return .handled
        }
        .navigationTitle(component.name)
        .navigationSubtitle(model.libraryName(component.sourceId))
        .inspector(isPresented: $showsInspector) {
            Facts(component: component, detail: detail, similar: similar)
                .inspectorColumnWidth(min: 230, ideal: 270, max: 380)
        }
        .toolbar {
            ToolbarItem(placement: .principal) {
                Picker("View", selection: $model.showsCode) {
                    Text("Preview").tag(false)
                    Text("Code").tag(true)
                }
                .pickerStyle(.segmented)
            }
            ToolbarItemGroup {
                Button { Task { await model.toggleFavourite(component) } } label: {
                    Label(model.isFavourite(component) ? "Remove from Favourites" : "Add to Favourites",
                          systemImage: model.isFavourite(component) ? "star.fill" : "star")
                }
                .help(model.isFavourite(component) ? "Remove from favourites" : "Add to favourites")
                Menu {
                    Button("Copy Source") { Task { await model.copySource(of: component, variant: variant) } }
                    Button("Copy Prompt for Agent") { model.copyPrompt(for: component) }
                    if let install = detail?.install {
                        Button("Copy Install Command") { model.copy(install, "Copied install command", detail: install) }
                    }
                    Button("Copy ID") { model.copy(component.id, "Copied ID", detail: component.id) }
                } label: {
                    Label("Copy", systemImage: "doc.on.doc")
                } primaryAction: {
                    Task { await model.copySource(of: component, variant: variant) }
                }
                .help("Copy the source. Hold for more.")
            }
            ToolbarSpacer(.fixed)
            ToolbarItem {
                Button { showsInspector.toggle() } label: { Label("Details", systemImage: "sidebar.trailing") }
                    .help(showsInspector ? "Hide details" : "Show details")
            }
        }
        .task {
            do { detail = try await model.engine.component(component.id) } catch { model.report(error) }
        }
        .task { similar = (try? await model.engine.similar(to: component.id)) ?? [] }
    }
}
