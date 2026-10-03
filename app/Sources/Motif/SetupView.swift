import MotifKit
import SwiftUI

/// Shown when the engine is missing or will not start.
struct SetupView: View {
    @Environment(AppModel.self) private var model
    let retry: () -> Void

    var body: some View {
        if case .failed(let error) = model.phase {
            ContentUnavailableView {
                Label("Motif couldn’t start", systemImage: "exclamationmark.triangle")
            } description: {
                Text([error.message, error.hint].compactMap(\.self).joined(separator: "\n")).textSelection(.enabled)
            } actions: {
                Button("Try Again", action: retry).buttonStyle(.borderedProminent)
                SettingsLink { Text("Open Settings") }
            }
        } else {
            ContentUnavailableView {
                Label("Install the command line tool", systemImage: "terminal")
            } description: {
                Text("The app, Raycast and your coding agents share one index, and the motif command keeps it. In the project folder, run:")
                Text("npm install && npm run build\nnpm link && motif init")
                    .font(.body.monospaced()).foregroundStyle(.primary).textSelection(.enabled).padding(.top, 4)
            } actions: {
                Button("Check Again", action: retry).buttonStyle(.borderedProminent)
                SettingsLink { Text("Set Its Location") }
            }
        }
    }
}
