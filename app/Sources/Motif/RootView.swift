import MotifKit
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @State private var connection = 0
    @State private var columns = NavigationSplitViewVisibility.automatic

    var body: some View {
        @Bindable var model = model
        Group {
            switch model.phase {
            case .starting:
                StartingView()
            case .notInstalled, .failed:
                SetupView { connection += 1 }
            case .ready:
                NavigationSplitView(columnVisibility: visibleColumns) {
                    Sidebar()
                        .navigationSplitViewColumnWidth(min: 190, ideal: 220, max: 300)
                } detail: {
                    NavigationStack(path: path(in: model.place)) {
                        landing.navigationDestination(for: Route.self, destination: page)
                    }
                    // A new place is a new stack. Reusing it drops a path set in the same update, as deep links do.
                    .id(model.place)
                }
                .background { StillRendererHost(renderer: model.stills) }
            }
        }
        .task(id: connection) {
            if connection == 0 { await model.run() } else { await model.reconnect() }
        }
        .overlay(alignment: .bottom) { NoticeView() }
        .sheet(isPresented: $model.isAddingLibrary) { AddLibraryView() }
        .dropDestination(for: URL.self) { urls, _ in
            guard let folder = urls.first(where: \.hasDirectoryPath) else { return false }
            Task { await model.addLibrary(folder.path, named: folder.lastPathComponent) }
            return true
        }
    }

    /// A stack with a page open empties its path as it goes away. By then the path belongs to the next stack, so that write is dropped.
    private func path(in place: Place?) -> Binding<[Route]> {
        Binding { model.path } set: { if model.place == place { model.path = $0 } }
    }

    /// Focus mode hides the sidebar without forgetting whether it was open.
    private var visibleColumns: Binding<NavigationSplitViewVisibility> {
        Binding { model.isFocusMode ? .detailOnly : columns } set: { if !model.isFocusMode { columns = $0 } }
    }

    @ViewBuilder private var landing: some View {
        if model.place == .shortlists { ShortlistsView() } else { BrowseView() }
    }

    @ViewBuilder private func page(_ route: Route) -> some View {
        switch route {
        // The id restarts the page when stepping to a neighbour replaces the component in place.
        case .component(let component): ComponentPage(component: component).id(component.id)
        case .shortlist(let id): ShortlistPage(id: id).id(id)
        }
    }
}

private struct StartingView: View {
    @State private var isSlow = false

    var body: some View {
        ProgressView {
            Text("Opening your library")
            if isSlow {
                Text("If macOS asks whether Motif can access a folder, choose Allow. The motif command is in that folder.")
                    .font(.callout).foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 340)
            }
        }
        .controlSize(.small)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            try? await Task.sleep(for: .seconds(4))
            isSlow = !Task.isCancelled
        }
    }
}

/// A short confirmation or error, over whatever is on screen.
struct NoticeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            if let notice = model.notice {
                HStack(spacing: 10) {
                    Image(systemName: notice.isError ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                        .foregroundStyle(notice.isError ? AnyShapeStyle(.orange) : AnyShapeStyle(.secondary))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(notice.title).fontWeight(.medium)
                        if let detail = notice.detail {
                            Text(detail).foregroundStyle(.secondary).lineLimit(3)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .frame(maxWidth: 460)
                .fixedSize(horizontal: false, vertical: true)
                .glassEffect(.regular, in: .rect(cornerRadius: 18))
                .onTapGesture { model.dismissNotice() }
                .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                .id(notice.id)
            }
        }
        .padding(.bottom, 24)
        .animation(.snappy(duration: 0.25), value: model.notice)
    }
}
