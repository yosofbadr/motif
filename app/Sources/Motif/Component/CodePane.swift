import MotifKit
import SwiftUI

struct CodePane: View {
    @Environment(AppModel.self) private var model
    let component: Component
    let variants: [ComponentDetail.Variant]
    @Binding var variant: String?

    @State private var files: [SourceListing.File] = []
    @State private var selection: String?
    @State private var failure: String?

    var body: some View {
        VStack(spacing: 0) {
            if files.count > 1 || variants.count > 1 {
                HStack(spacing: 12) {
                    if files.count > 1 {
                        Picker("File", selection: $selection) {
                            ForEach(files) { Text($0.title).tag(Optional($0.id)) }
                        }
                        .fixedSize()
                    }
                    Spacer()
                    if variants.count > 1 {
                        Picker("Variant", selection: $variant) {
                            ForEach(variants, id: \.name) { Text($0.label.variantTitle).tag(Optional($0.name)) }
                        }
                        .fixedSize()
                    }
                }
                .labelsHidden()
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                Divider()
            }
            if let failure {
                ContentUnavailableView("The code could not be read", systemImage: "doc", description: Text(failure))
            } else if let file = files.first(where: { $0.id == selection }) {
                if let content = file.content {
                    CodeView(code: content).id(file.id)
                    if file.truncated {
                        Text("This file is long, so only the start is shown.").font(.callout).foregroundStyle(.secondary).padding(8)
                    }
                } else {
                    ContentUnavailableView("This file is missing from the library’s copy", systemImage: "doc", description: Text("Update the library to download it again."))
                }
            } else {
                Color(nsColor: .textBackgroundColor)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(nsColor: .textBackgroundColor))
        .task(id: variants) { variant = variant ?? variants.first?.name }
        .task(id: variant) {
            do {
                files = try await model.engine.source(of: component.id, variant: variant).files
                failure = nil
                if !files.contains(where: { $0.id == selection }) { selection = files.first?.id }
            } catch is CancellationError {
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}

/// Read-only code. An NSTextView, for native find, selection and fast scrolling in long files.
struct CodeView: NSViewRepresentable {
    let code: String

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSTextView.scrollableTextView()
        let text = scroll.documentView as! NSTextView
        text.isEditable = false
        text.usesFindBar = true
        text.isIncrementalSearchingEnabled = true
        text.drawsBackground = false
        scroll.drawsBackground = false
        text.textContainerInset = NSSize(width: 12, height: 14)
        text.textStorage?.setAttributedString(Self.highlighted(code))
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let text = scroll.documentView as? NSTextView, text.string != code else { return }
        text.textStorage?.setAttributedString(Self.highlighted(code))
    }

    private static func highlighted(_ code: String) -> NSAttributedString {
        let font = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 3
        // Wrapped lines hang under the code they continue.
        paragraph.headIndent = font.maximumAdvancement.width * 4
        let text = NSMutableAttributedString(string: code, attributes: [.font: font, .foregroundColor: NSColor.labelColor, .paragraphStyle: paragraph])
        for token in SyntaxScanner.tokens(in: code) {
            text.addAttribute(.foregroundColor, value: color(for: token.kind), range: token.range)
        }
        return text
    }

    private static func color(for kind: SyntaxScanner.Kind) -> NSColor {
        switch kind {
        case .comment: .secondaryLabelColor
        case .string: NSColor(Dye.madder.color)
        case .keyword: NSColor(Dye.orchil.color)
        case .number: NSColor(Dye.weld.color)
        case .tag: NSColor(Dye.indigo.color)
        case .type: NSColor(Dye.verdigris.color)
        }
    }
}
