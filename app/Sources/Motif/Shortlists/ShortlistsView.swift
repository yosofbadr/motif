import MotifKit
import SwiftUI

/// Every set of options an agent, or the user from Raycast, has put side by side.
struct ShortlistsView: View {
    @Environment(AppModel.self) private var model
    @State private var selection: Shortlist.ID?

    var body: some View {
        Group {
            if model.shortlists.isEmpty {
                ContentUnavailableView {
                    Label("No shortlists yet", systemImage: "rectangle.on.rectangle")
                } description: {
                    Text("Ask your coding agent to propose a few components. They appear here side by side, running, for you to pick from.")
                }
            } else {
                List(selection: $selection) {
                    if !model.waiting.isEmpty {
                        Section("Waiting for you") { ForEach(model.waiting) { ShortlistRow(shortlist: $0) } }
                    }
                    let decided = model.shortlists.filter { $0.status != .pending }
                    if !decided.isEmpty {
                        Section("Decided") { ForEach(decided) { ShortlistRow(shortlist: $0) } }
                    }
                }
                .listStyle(.inset)
                .contextMenu(forSelectionType: Shortlist.ID.self) { _ in } primaryAction: { ids in
                    if let id = ids.first { model.path.append(.shortlist(id)) }
                }
                .onKeyPress(.return) {
                    guard let selection else { return .ignored }
                    model.path.append(.shortlist(selection))
                    return .handled
                }
            }
        }
        .navigationTitle("Shortlists")
    }
}

private struct ShortlistRow: View {
    @Environment(AppModel.self) private var model
    let shortlist: Shortlist

    var body: some View {
        Button { model.path.append(.shortlist(shortlist.id)) } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(shortlist.title).fontWeight(.medium).lineLimit(2)
                    Text(outcome).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer()
                if let created = shortlist.created {
                    Text(created, format: .relative(presentation: .named)).foregroundStyle(.secondary)
                }
                Image(systemName: "chevron.right").imageScale(.small).foregroundStyle(.tertiary)
            }
            .padding(.vertical, 6)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    private var outcome: String {
        switch shortlist.status {
        case .pending: shortlist.items.map(\.name).formatted(.list(type: .or))
        case .picked: (shortlist.origin == .agentChoice ? "The agent used " : "Picked ") + (shortlist.picked?.name ?? "a component that is gone now")
        case .rejected: "Rejected all \(shortlist.items.count)"
        }
    }
}
