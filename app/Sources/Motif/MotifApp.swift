import MotifKit
import SwiftUI

@main
struct MotifApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        Window("Motif", id: "main") {
            RootView()
                .environment(model)
                .onOpenURL { url in
                    if let link = DeepLink(url) { Task { await model.open(link) } }
                }
                .frame(minWidth: 760, minHeight: 480)
        }
        .defaultSize(width: 1240, height: 800)
        .commands { MotifCommands(model: model) }

        Settings { SettingsView().environment(model) }
    }
}
