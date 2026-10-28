import MotifKit
import SwiftUI

/// The inspector: what the component is, whether you may use it, what it needs, and what is like it.
struct Facts: View {
    @Environment(AppModel.self) private var model
    let component: Component
    let detail: ComponentDetail?
    let similar: [Component]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if let description = component.description {
                    Text(description).textSelection(.enabled)
                }

                Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 6) {
                    fact("Library") {
                        Button(model.libraryName(component.sourceId)) { model.place = .library(component.sourceId) }.buttonStyle(.link)
                    }
                    if let category = component.category {
                        fact("Category") { Button(category.categoryTitle) { model.place = .category(category) }.buttonStyle(.link) }
                    }
                    fact("Framework") { Text(component.framework.frameworkName) }
                    if let detail, !detail.engines.isEmpty {
                        fact("Built with") { Text(detail.engines.map(\.engineName).formatted(.list(type: .and))) }
                    }
                    if let upstream = component.upstreamUrl.flatMap(URL.init) {
                        fact("Source") { Link(upstream.host() ?? "Website", destination: upstream) }
                    }
                    if let demo = component.demoUrl.flatMap(URL.init) {
                        fact("Demo") { Link(demo.host() ?? "Website", destination: demo) }
                    }
                }

                section("Licence") {
                    Text(licenceText).fixedSize(horizontal: false, vertical: true)
                }

                if let detail {
                    if let install = detail.install {
                        section("Install") {
                            HStack(alignment: .top, spacing: 6) {
                                Text(install).font(.callout.monospaced()).textSelection(.enabled)
                                Spacer(minLength: 0)
                                Button { model.copy(install, "Copied install command", detail: install) } label: {
                                    Label("Copy install command", systemImage: "doc.on.doc").labelStyle(.iconOnly)
                                }
                                .buttonStyle(.borderless)
                                .help("Copy install command")
                            }
                        }
                    }
                    if !needs(detail).isEmpty {
                        section("Needs") {
                            Text(needs(detail).joined(separator: "\n")).font(.callout.monospaced()).textSelection(.enabled)
                        }
                    }
                    if !detail.props.isEmpty {
                        section("Props") { PropList(props: detail.props) }
                    }
                }

                if !similar.isEmpty {
                    section("Similar") {
                        VStack(alignment: .leading, spacing: 10) {
                            ForEach(similar) { SimilarRow(component: $0) }
                        }
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func fact(_ title: String, @ViewBuilder _ value: () -> some View) -> some View {
        GridRow {
            Text(title).foregroundStyle(.secondary)
            value().frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func section(_ title: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.headline)
            content()
        }
    }

    /// What the install command does not already name.
    private func needs(_ detail: ComponentDetail) -> [String] {
        detail.dependencies.registry + (detail.install == nil ? detail.dependencies.runtime : [])
    }

    private var licenceText: String {
        guard let license = component.license else { return "No licence found. Use it as a reference only, and don’t copy the code." }
        return component.licenseRestricted
            ? "\(license). Check its terms before you reuse the code."
            : "\(license). You can use and change the code if you keep its licence notice."
    }
}

private struct PropList: View {
    let props: [ComponentDetail.Prop]
    @State private var showsAll = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(showsAll ? props : Array(props.prefix(8))) { prop in
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(prop.name).font(.callout.monospaced().weight(.medium))
                        Spacer()
                        if prop.required { Text("Required").font(.callout).foregroundStyle(.secondary) }
                    }
                    if let type = prop.type {
                        Text(type + (prop.default.map { " = \($0)" } ?? "")).font(.caption.monospaced()).foregroundStyle(.secondary).lineLimit(3)
                    }
                }
                .textSelection(.enabled)
            }
            if props.count > 8 {
                Button(showsAll ? "Show fewer" : "Show all \(props.count)") { showsAll.toggle() }.buttonStyle(.link)
            }
        }
    }
}

private struct SimilarRow: View {
    @Environment(AppModel.self) private var model
    let component: Component

    var body: some View {
        Button { model.open(component) } label: {
            HStack(spacing: 10) {
                Picture(component: component)
                    .frame(width: 72, height: 45)
                    .clipShape(.rect(cornerRadius: 5))
                VStack(alignment: .leading, spacing: 1) {
                    Text(component.name).lineLimit(1)
                    HStack(spacing: 5) {
                        Text(model.libraryName(component.sourceId)).lineLimit(1)
                        if model.mixesFrameworks {
                            Text(component.framework.frameworkName).lineLimit(1).foregroundStyle(.tertiary).layoutPriority(1)
                        }
                    }
                    .font(.callout)
                    .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .contextMenu { ComponentMenu(component: component) }
    }
}

extension String {
    var frameworkName: String {
        switch self {
        case "react": "React"
        case "vue": "Vue"
        case "svelte": "Svelte"
        case "vanilla", "html": "HTML and CSS"
        default: categoryTitle
        }
    }

    /// "ts-tw" as "TypeScript, Tailwind". Any other label is a copy's own name and stays as it is.
    var variantTitle: String {
        let words = ["ts": "TypeScript", "js": "JavaScript", "tw": "Tailwind", "css": "CSS"]
        let parts = split(separator: "-").map { words[String($0)] }
        return parts.contains(nil) ? self : parts.compactMap(\.self).joined(separator: ", ")
    }

    var engineName: String {
        switch self {
        case "gsap": "GSAP"
        case "three": "Three.js"
        case "ogl": "OGL"
        case "css-transitions": "CSS transitions"
        case "css-keyframes": "CSS keyframes"
        case "webgl": "WebGL"
        case "animejs": "Anime.js"
        default: categoryTitle
        }
    }
}
