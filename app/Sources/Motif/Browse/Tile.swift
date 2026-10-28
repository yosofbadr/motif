import MotifKit
import SwiftUI

/// One component in the grid. It rests as a still picture and runs while the pointer is on it.
struct Tile: View {
    @Environment(AppModel.self) private var model
    let component: Component
    let isSelected: Bool
    @State private var isHovered = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Picture(component: component, isActive: isHovered || isSelected)
                .aspectRatio(1.6, contentMode: .fit)
                .clipShape(.rect(cornerRadius: 10))
                .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(.separator) }
                .overlay {
                    if isSelected {
                        RoundedRectangle(cornerRadius: 13).stroke(Color.accentColor, lineWidth: 3).padding(-4)
                    }
                }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(component.name).fontWeight(.medium).lineLimit(1)
                    HStack(spacing: 5) {
                        Swatch(component.sourceId, dye: model.dye(for: component.sourceId), size: 10)
                        Text(model.libraryName(component.sourceId)).lineLimit(1)
                        if model.mixesFrameworks {
                            Text(component.framework.frameworkName).lineLimit(1).foregroundStyle(.tertiary).layoutPriority(1)
                        }
                    }
                    .font(.callout)
                    .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                if model.isFavourite(component) {
                    Image(systemName: "star.fill").imageScale(.small).foregroundStyle(.secondary).accessibilityLabel("Favourite")
                }
            }
            .padding(.horizontal, 2)
        }
        .contentShape(.rect)
        .onHover { isHovered = $0 }
        .contextMenu { ComponentMenu(component: component) }
        .help(component.description ?? "")
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    }
}

/// Actions for one component, shared by context menus and the menu bar.
struct ComponentMenu: View {
    @Environment(AppModel.self) private var model
    let component: Component

    var body: some View {
        Button("Copy Source") { Task { await model.copySource(of: component) } }
        Button("Copy Prompt for Agent") { model.copyPrompt(for: component) }
        Button("Copy ID") { model.copy(component.id, "Copied ID", detail: component.id) }
        Divider()
        Button(model.isFavourite(component) ? "Remove from Favourites" : "Add to Favourites") {
            Task { await model.toggleFavourite(component) }
        }
        Divider()
        if let demo = component.demoUrl.flatMap(URL.init) { Link("Open Demo Page", destination: demo) }
        if let upstream = component.upstreamUrl.flatMap(URL.init) { Link("Open Source on the Web", destination: upstream) }
    }
}
