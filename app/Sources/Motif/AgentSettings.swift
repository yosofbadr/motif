import MotifKit
import SwiftUI

/// Adds Motif to the coding agents on this Mac, through `motif setup`.
struct AgentSettings: View {
    @Environment(AppModel.self) private var model
    @State private var path: String?

    private static let clients = [("claude-code", "Claude Code"), ("codex", "Codex"), ("cursor", "Cursor"), ("opencode", "OpenCode")]

    var body: some View {
        Form {
            Section {
                ForEach(Self.clients, id: \.0) { client, name in
                    AgentRow(client: client, name: name, engine: model.engine, path: path)
                }
            } footer: {
                Text("Your agent can then search your libraries, look at components, and ask you to choose between them.")
                    .foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
        .task { path = await Engine.shellPath() ?? "" }
    }
}

private struct AgentRow: View {
    let client: String
    let name: String
    let engine: Engine
    let path: String?

    private enum Status { case checking, ready(AgentSetup), done(AgentSetup), unavailable(String), working }
    private struct Plan { let setup: AgentSetup, undo: Bool }

    @State private var status = Status.checking
    @State private var plan: Plan?
    @State private var isConfirming = false

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                if let detail { Text(detail).font(.callout).foregroundStyle(.secondary).lineLimit(3).textSelection(.enabled) }
            }
            Spacer()
            switch status {
            case .checking, .working: ProgressView().controlSize(.small)
            case .ready(let setup): Button("Set Up…") { ask(Plan(setup: setup, undo: false)) }.accessibilityLabel("Set up \(name)")
            case .done: Button("Remove…", action: planRemoval).accessibilityLabel("Remove Motif from \(name)")
            case .unavailable: EmptyView()
            }
        }
        .task(id: path) { if path != nil { await check() } }
        .confirmationDialog(plan?.undo == true ? "Remove Motif from \(name)?" : "Add Motif to \(name)?", isPresented: $isConfirming, presenting: plan) { plan in
            Button(plan.undo ? "Remove" : "Set Up") { apply(plan) }
        } message: { plan in
            Text("Motif will do this:\n\n" + plan.setup.steps.joined(separator: "\n\n"))
        }
    }

    private var detail: String? {
        switch status {
        case .checking, .working: nil
        case .ready(let setup): setup.kept
        case .done(let setup): setup.kept ?? "Set up. Restart \(name) if it is open."
        case .unavailable(let reason): reason
        }
    }

    private func ask(_ next: Plan) {
        plan = next
        isConfirming = true
    }

    private func check() async {
        do {
            let setup = try await engine.setUpAgent(client, dryRun: true, path: path)
            status = setup.steps.isEmpty ? .done(setup) : .ready(setup)
        } catch { fail(error) }
    }

    private func planRemoval() {
        Task {
            do {
                let removal = try await engine.setUpAgent(client, undo: true, dryRun: true, path: path)
                if removal.steps.isEmpty {
                    status = .unavailable(removal.changes.compactMap(\.note).first ?? "Motif did not add this, so it leaves it alone.")
                } else {
                    ask(Plan(setup: removal, undo: true))
                }
            } catch { fail(error) }
        }
    }

    private func apply(_ plan: Plan) {
        status = .working
        Task {
            do {
                _ = try await engine.setUpAgent(client, undo: plan.undo, path: path)
                await check()
            } catch { fail(error) }
        }
    }

    private func fail(_ error: Error) {
        let error = error as? EngineError
        status = .unavailable([error?.message, error?.hint].compactMap(\.self).joined(separator: " "))
    }
}
