import MotifKit
import SwiftUI

/// The menu bar. Shortcuts match the Raycast extension where both have the action.
struct MotifCommands: Commands {
    let model: AppModel
    @AppStorage(SettingsKey.tileWidth) private var tileWidth = 250.0

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Add Library…") { model.isAddingLibrary = true }.keyboardShortcut("n").disabled(model.phase != .ready)
            Button("Update Libraries") { Task { await model.updateLibraries(model.libraries) } }
                .disabled(model.job != nil || model.libraries.isEmpty)
        }
        CommandGroup(before: .textEditing) {
            Button("Search Components") {
                model.path = []
                if model.place == .shortlists { model.place = .all }
                model.isSearching = true
            }
            .keyboardShortcut("f")
            .disabled(model.phase != .ready)
        }
        SidebarCommands()
        InspectorCommands()
        CommandGroup(before: .sidebar) {
            Button("Larger Previews") { resize(1.25) }.keyboardShortcut("+")
            Button("Smaller Previews") { resize(0.8) }.keyboardShortcut("-")
            Divider()
            Group {
                Button("All Components") { model.place = .all }.keyboardShortcut("1")
                Button("Favourites") { model.place = .favourites }.keyboardShortcut("2")
                Button("Shortlists") { model.place = .shortlists }.keyboardShortcut("3")
            }
            .disabled(model.phase != .ready)
            Divider()
        }
        CommandMenu("Component") {
            let component = model.current
            Group {
                Button("Copy Source") { if let component { Task { await model.copySource(of: component) } } }
                    .keyboardShortcut("c", modifiers: [.command, .shift])
                Button("Copy Prompt for Agent") { if let component { model.copyPrompt(for: component) } }
                    .keyboardShortcut("a", modifiers: [.command, .shift])
                Divider()
                Button(component.map(model.isFavourite) == true ? "Remove from Favourites" : "Add to Favourites") {
                    if let component { Task { await model.toggleFavourite(component) } }
                }
                .keyboardShortcut("f", modifiers: [.command, .shift])
                Button("Open Source on the Web") {
                    if let url = component?.upstreamUrl.flatMap(URL.init) { NSWorkspace.shared.open(url) }
                }
                .keyboardShortcut("l", modifiers: [.command, .shift])
                .disabled(component?.upstreamUrl == nil)
            }
            .disabled(component == nil)
            Divider()
            Button(model.showsCode ? "Show Preview" : "Show Code") { model.showsCode.toggle() }
                .keyboardShortcut("e").disabled(!model.isComponentOpen)
            // F works it. A menu shortcut without Command would also catch the F typed into a component’s own fields.
            Button(model.isFocusMode ? "Leave Focus Mode" : "Focus Mode") { model.toggleFocusMode() }.disabled(!model.isComponentOpen)
            Button("Next Component") { model.step(1) }.keyboardShortcut(.rightArrow, modifiers: [.command, .option]).disabled(!model.isComponentOpen)
            Button("Previous Component") { model.step(-1) }.keyboardShortcut(.leftArrow, modifiers: [.command, .option]).disabled(!model.isComponentOpen)
            Button("Back") { model.path.removeLast() }.keyboardShortcut("[").disabled(model.path.isEmpty)
        }
    }

    private func resize(_ factor: Double) {
        tileWidth = min(max(tileWidth * factor, TileWidth.range.lowerBound), TileWidth.range.upperBound)
    }
}
