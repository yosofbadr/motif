import Foundation

/// The text a user pastes into a coding agent to hand it a component.
public func agentPrompt(for component: Component) -> String {
    let licence = switch (component.license, component.licenseRestricted) {
    case (nil, _): "Licence: unknown. Use the code as a reference only; do not copy it."
    case (let name?, true): "Licence: \(name). Check its terms before you reuse the code, and keep the licence notice."
    case (let name?, false): "Licence: \(name). Keep the licence notice when you copy code."
    }
    let facts = [
        "motif id: \(component.id)",
        licence,
        component.upstreamUrl.map { "Upstream: \($0)" },
        component.demoUrl.map { "Demo: \($0)" },
    ]
    return """
        Use the "\(component.name)" component from \(component.library) in this project.

        \(facts.compactMap { $0 }.map { "- \($0)" }.joined(separator: "\n"))

        Read its source with the motif MCP tool `get_component_source` ({"id": "\(component.id)"}), or run `motif source \(component.id)` in a terminal.
        Adapt it to this project's conventions instead of copying it unchanged.
        """
}

extension SourceListing {
    /// One file as is; several files each under a comment with their name.
    public var text: String {
        let readable = files.filter { $0.content != nil }
        if readable.count == 1 { return readable[0].content! }
        return readable.map { "// \($0.title)\n\($0.content!)" }.joined(separator: "\n\n")
    }
}
