import MotifKit
import SwiftUI

/// The options side by side, all running. Choose one, add a note if it helps, and the agent takes it from there.
struct ShortlistPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let id: Shortlist.ID

    @State private var choice: String?
    @State private var note = ""
    @State private var isSending = false

    private var shortlist: Shortlist? { model.shortlists.first { $0.id == id } }

    var body: some View {
        if let shortlist {
            GeometryReader { proxy in
                ScrollView {
                    LazyVGrid(columns: columns(shortlist.items.count, width: proxy.size.width), alignment: .leading, spacing: 28) {
                        ForEach(shortlist.items) { item in
                            Candidate(item: item, standing: standing(of: item, in: shortlist), isDark: scheme == .dark) {
                                if shortlist.status == .pending { choice = choice == item.id ? nil : item.id }
                            }
                        }
                    }
                    .padding(24)
                    .frame(maxWidth: 1500, minHeight: proxy.size.height)
                    .frame(maxWidth: .infinity)
                }
            }
            .animation(reduceMotion ? nil : .snappy(duration: 0.3), value: shortlist.status)
            .animation(reduceMotion ? nil : .snappy(duration: 0.15), value: choice)
            .safeAreaInset(edge: .bottom, spacing: 0) { bar(shortlist) }
            .navigationTitle(shortlist.title)
            .navigationSubtitle([shortlist.agent, shortlist.project.map { ($0 as NSString).lastPathComponent }].compactMap(\.self).joined(separator: " in "))
            .background { numberKeys(shortlist) }
        } else {
            ContentUnavailableView("This shortlist is gone", systemImage: "rectangle.on.rectangle", description: Text("It may have been removed since the link was made."))
        }
    }

    /// As few rows as fit, with every option at least wide enough to judge.
    private func columns(_ count: Int, width: CGFloat) -> [GridItem] {
        let fitting = max(1, Int(width / 340))
        let count = min(count == 4 ? 2 : count, fitting)
        return Array(repeating: GridItem(.flexible(), spacing: 24, alignment: .top), count: count)
    }

    private func standing(of item: Shortlist.Item, in shortlist: Shortlist) -> Candidate.Standing {
        switch shortlist.status {
        case .pending: item.id == choice ? .chosen : .open
        case .picked: item.id == shortlist.pickedComponentId ? .chosen : .passed
        case .rejected: .passed
        }
    }

    @ViewBuilder private func bar(_ shortlist: Shortlist) -> some View {
        HStack(spacing: 12) {
            if shortlist.status == .pending {
                TextField("Note", text: $note, prompt: Text("Add a note for the agent, such as “slower, and only on hover”"))
                    .textFieldStyle(.plain)
                    .onSubmit { pick(shortlist) }
                Button("Reject All") { send { await model.reject(shortlist, note: note) } }
                Button(pickTitle(shortlist)) { pick(shortlist) }
                    .buttonStyle(.glassProminent)
                    .disabled(choice == nil)
                    .keyboardShortcut(.defaultAction)
            } else {
                Text(verdict(shortlist)).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
        }
        .disabled(isSending)
        .controlSize(.large)
        .padding(.leading, 18)
        .padding(.trailing, 8)
        .padding(.vertical, 8)
        .frame(maxWidth: 760, minHeight: 48)
        .glassEffect(.regular, in: .capsule)
        .padding(.horizontal, 24)
        .padding(.bottom, 16)
    }

    private func pickTitle(_ shortlist: Shortlist) -> String {
        shortlist.items.first { $0.id == choice }.map { "Pick \($0.name)" } ?? "Pick"
    }

    private func verdict(_ shortlist: Shortlist) -> String {
        let note = shortlist.note.map { " Note: “\($0)”" } ?? ""
        let next = shortlist.origin == .proposal ? " Tell \(shortlist.agent ?? "your agent") to continue." : ""
        switch shortlist.status {
        case .picked where shortlist.origin == .agentChoice:
            return "\(shortlist.agent ?? "The agent") used \(shortlist.picked?.name ?? "a component that is gone now").\(note)"
        case .picked: return "You picked \(shortlist.picked?.name ?? "a component that is gone now").\(note)\(next)"
        default: return "You rejected all of these.\(note)\(next)"
        }
    }

    private func pick(_ shortlist: Shortlist) {
        guard let item = shortlist.items.first(where: { $0.id == choice }) else { return }
        send { await model.pick(item, in: shortlist, note: note) }
    }

    private func send(_ work: @escaping () async -> Void) {
        guard !isSending else { return }
        isSending = true
        Task {
            await work()
            isSending = false
        }
    }

    /// ⌘1 to ⌘9 choose an option, so the note field can still take digits.
    private func numberKeys(_ shortlist: Shortlist) -> some View {
        ForEach(Array(shortlist.items.prefix(9).enumerated()), id: \.element.id) { index, item in
            Button("Choose \(item.name)") { choice = item.id }
                .keyboardShortcut(KeyEquivalent(Character(String(index + 1))))
                .disabled(shortlist.status != .pending)
        }
        .opacity(0)
        .accessibilityHidden(true)
    }
}

private struct Candidate: View {
    enum Standing { case open, chosen, passed }

    @Environment(AppModel.self) private var model
    let item: Shortlist.Item
    let standing: Standing
    let isDark: Bool
    let choose: () -> Void

    @State private var url: URL?
    @State private var failed = false
    @State private var isBlank = false
    @State private var picture: CGImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Group {
                if let url, !failed {
                    LiveView(url: url, designWidth: StillRenderer.pageSize.width, onBlank: { isBlank = $0 }, onError: { _ in failed = true })
                        .overlay {
                            if isBlank, let clip = item.preview {
                                Color.clear.overlay { ClipView(url: URL(filePath: clip)).aspectRatio(16 / 9, contentMode: .fill) }
                            }
                        }
                } else if let picture {
                    // The overlay takes the frame's size, so a wide picture is cropped and not stretched.
                    Color.clear.overlay { Image(decorative: picture, scale: 1).resizable().scaledToFill() }
                } else {
                    PatternView(item.componentId, dye: model.dye(for: item.sourceId))
                }
            }
            .aspectRatio(1.6, contentMode: .fit)
            .clipShape(.rect(cornerRadius: 12))
            .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(.separator) }
            .overlay {
                if standing == .chosen {
                    RoundedRectangle(cornerRadius: 16).stroke(Color.accentColor, lineWidth: 3).padding(-5)
                }
            }

            Button(action: choose) {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: standing == .chosen ? "checkmark.circle.fill" : "circle")
                        .font(.title3)
                        .foregroundStyle(standing == .chosen ? AnyShapeStyle(.tint) : AnyShapeStyle(.tertiary))
                        .contentTransition(.symbolEffect(.replace))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.name).font(.headline)
                        if let reason = item.reason ?? item.description {
                            Text(reason).fixedSize(horizontal: false, vertical: true)
                        }
                        Text(source).foregroundStyle(.secondary)
                        if failed || !item.renderable {
                            Text("Can’t run here. This is a picture of it.").foregroundStyle(.secondary).opacity(picture == nil ? 0 : 1)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .multilineTextAlignment(.leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(standing == .chosen ? .isSelected : [])
        }
        .opacity(standing == .passed ? 0.45 : 1)
        .contextMenu {
            Button("Open Component") { Task { await model.push(item.componentId) } }.disabled(!item.available)
            if let demo = item.demoUrl.flatMap(URL.init) { Link("Open Demo Page", destination: demo) }
        }
        .task { if let poster = item.poster { picture = await ImageStore.shared.image(at: poster) } }
        .task(id: isDark) {
            guard item.available, item.renderable else { return }
            url = try? await model.engine.renderURL(item.componentId, dark: isDark)
        }
    }

    private var source: String {
        guard item.available else { return "No longer in your libraries" }
        let library = model.libraryName(item.sourceId)
        guard let license = item.license else { return "\(library), no licence found" }
        return item.licenseRestricted ? "\(library), \(license), check its terms" : "\(library), \(license)"
    }
}
