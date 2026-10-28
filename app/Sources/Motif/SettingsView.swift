import MotifKit
import SwiftUI

enum SettingsKey {
    static let command = "command"
    static let dataFolder = "dataFolder"
    static let tileWidth = "tileWidth"
    static let showsInspector = "showsInspector"
    static let framework = "framework"
}

struct SettingsView: View {
    var body: some View {
        TabView {
            Tab("General", systemImage: "gearshape") { GeneralSettings() }
            Tab("Coding Agents", systemImage: "terminal") { AgentSettings() }
        }
        .frame(width: 540)
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct GeneralSettings: View {
    @AppStorage(SettingsKey.command) private var command = ""
    @AppStorage(SettingsKey.dataFolder) private var dataFolder = ""

    var body: some View {
        Form {
            Section {
                PathField(title: "Motif command", path: $command, prompt: "Found automatically", choosesFolder: false)
                PathField(title: "Data folder", path: $dataFolder, prompt: "~/Library/Application Support/motif", choosesFolder: true)
            } footer: {
                Text("Leave these empty unless you moved them. Changes apply when you reopen Motif.").foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}

private struct PathField: View {
    let title: String
    @Binding var path: String
    let prompt: String
    let choosesFolder: Bool

    var body: some View {
        HStack {
            TextField(title, text: $path, prompt: Text(prompt))
            Button("Choose…") {
                let panel = NSOpenPanel()
                panel.canChooseFiles = !choosesFolder
                panel.canChooseDirectories = choosesFolder
                if panel.runModal() == .OK, let url = panel.url { path = url.path }
            }
        }
    }
}
