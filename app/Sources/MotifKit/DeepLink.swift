import Foundation

/// `motif://` links. Raycast opens the app with these.
public enum DeepLink: Equatable, Sendable {
    case component(String)
    case search(String, library: String?)
    case shortlist(Int)
    case library(String)
    case addLibrary

    public init?(_ url: URL) {
        guard url.scheme == "motif", let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let path = parts.path.split(separator: "/").joined(separator: "/")
        let query = { (name: String) in parts.queryItems?.first { $0.name == name }?.value }

        switch parts.host {
        case "component" where !path.isEmpty: self = .component(path)
        case "search": self = .search(query("q") ?? "", library: query("library"))
        case "shortlist":
            guard let id = Int(path), id > 0 else { return nil }
            self = .shortlist(id)
        case "library" where !path.isEmpty: self = .library(path)
        case "add": self = .addLibrary
        default: return nil
        }
    }
}
