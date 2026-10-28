import MotifKit
import SwiftUI

/// Runs a component full size. The bar changes the conditions it runs under.
struct Stage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var systemScheme
    let component: Component
    let entries: [ComponentDetail.Entry]

    @State private var entry = 0
    @State private var width = StageWidth.fit
    @State private var scheme: ColorScheme?
    @State private var replay = 0
    @State private var url: URL?
    @State private var failure: String?
    @State private var isBlank = false

    private var isDark: Bool { (scheme ?? systemScheme) == .dark }

    var body: some View {
        ZStack {
            Rectangle().fill(isDark ? Color(white: 10 / 255) : .white)
            if !component.renderable {
                unavailable("This component can’t run on its own", detail: cannotRun)
            } else if let failure {
                unavailable("This component didn’t start", detail: failure)
            } else if let url {
                GeometryReader { proxy in
                    LiveView(url: url, designWidth: width.points, opensLinks: true, replay: replay, onBlank: { isBlank = $0 }, onKey: { _ = model.componentKey($0) }, onError: { failure = $0 })
                        .frame(width: min(width.points ?? .infinity, proxy.size.width))
                        .overlay {
                            if let points = width.points, points < proxy.size.width {
                                Rectangle().strokeBorder(.separator).allowsHitTesting(false)
                            }
                        }
                        .frame(maxWidth: .infinity)
                }
                if isBlank { standIn }
            }
        }
        .environment(\.colorScheme, isDark ? .dark : .light)
        .overlay(alignment: .bottom) {
            if component.renderable, !model.isFocusMode { controls }
        }
        .task(id: Conditions(entry: entry, isDark: isDark)) {
            failure = nil
            isBlank = false
            do { url = try await model.engine.renderURL(component.id, entry: entry, dark: isDark) } catch { failure = error.localizedDescription }
        }
    }

    /// Motif runs React. Anything else is shown as code.
    private var cannotRun: String {
        component.framework == "react"
            ? "It needs its own project. Its code is under Code."
            : "Motif runs React components, and this one is \(component.framework.frameworkName). Its code is under Code."
    }

    /// Lies over an empty page and lets the pointer through, in case a hover is what starts it.
    private var standIn: some View {
        VStack(spacing: 14) {
            if let clip = component.clipPath {
                ClipView(url: URL(filePath: clip)).aspectRatio(16 / 9, contentMode: .fit).frame(maxWidth: 720)
            }
            Text(component.clipPath == nil
                ? "Nothing to see yet. It may need a hover, a click or its own props."
                : "It draws nothing here, so this is the library’s own clip.")
                .foregroundStyle(.secondary)
        }
        .padding(24)
        .allowsHitTesting(false)
    }

    private struct Conditions: Equatable { let entry: Int, isDark: Bool }

    private var controls: some View {
        ViewThatFits(in: .horizontal) {
            bar(isCompact: false)
            bar(isCompact: true)
        }
        .padding([.horizontal, .bottom], 14)
    }

    private func bar(isCompact: Bool) -> some View {
        HStack(spacing: 14) {
            if entries.count > 1 {
                choice("Example", systemImage: "list.bullet", isCompact: isCompact, selection: $entry) {
                    ForEach(entries) { Text($0.label).tag($0.index) }
                }
            }
            choice("Width", systemImage: "arrow.left.and.right", isCompact: isCompact, selection: $width) {
                ForEach(StageWidth.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            Button { scheme = isDark ? .light : .dark } label: {
                Label(isDark ? "Light background" : "Dark background", systemImage: isDark ? "sun.max" : "moon")
            }
            .help(isDark ? "Light background" : "Dark background")
            Button {
                failure = nil
                replay += 1
            } label: {
                Label("Replay", systemImage: "arrow.counterclockwise")
            }
            .keyboardShortcut("r")
            .help("Run it again from the start (⌘R)")
            Button { model.toggleFocusMode() } label: { Label("Focus mode", systemImage: "arrow.up.left.and.arrow.down.right") }
                .help("Hide everything around the component (F)")
        }
        .labelsHidden()
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .padding(.horizontal, 14)
        .frame(height: 40)
        .glassEffect(.regular, in: .capsule)
    }

    /// A pop-up button that shrinks to an icon when the stage is narrow.
    @ViewBuilder private func choice<Value: Hashable>(
        _ title: String, systemImage: String, isCompact: Bool, selection: Binding<Value>, @ViewBuilder options: () -> some View
    ) -> some View {
        let picker = Picker(title, selection: selection, content: options)
        if isCompact {
            Menu { picker.pickerStyle(.inline) } label: { Label(title, systemImage: systemImage) }
                .menuIndicator(.hidden)
                .fixedSize()
                .help(title)
        } else {
            picker.fixedSize()
        }
    }

    private func unavailable(_ title: String, detail: String) -> some View {
        ContentUnavailableView {
            Label(title, systemImage: "play.slash")
        } description: {
            Text(detail)
        } actions: {
            Button("Show Code") { model.showsCode = true }
            if let demo = component.demoUrl.flatMap(URL.init) { Link("Open Demo Page", destination: demo) }
        }
    }
}

enum StageWidth: CaseIterable {
    case fit, desktop, tablet, phone

    var points: CGFloat? {
        switch self {
        case .fit: nil
        case .desktop: 1280
        case .tablet: 768
        case .phone: 390
        }
    }

    var label: String {
        switch self {
        case .fit: "Fit window"
        case .desktop: "Desktop, 1280"
        case .tablet: "Tablet, 768"
        case .phone: "Phone, 390"
        }
    }
}
