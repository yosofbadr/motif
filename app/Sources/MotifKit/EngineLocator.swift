import Foundation

/// How to start the engine: a Node binary and the CLI script.
public struct EngineCommand: Equatable, Sendable {
    public let node: URL
    public let script: URL

    public init(node: URL, script: URL) {
        self.node = node
        self.script = script
    }
}

/// Finds the `motif` command. An app started from the Dock does not inherit the
/// shell's PATH, so this looks where the engine says it is, then asks the shell.
public struct EngineLocator: Sendable {
    public static let defaultHome = URL.applicationSupportDirectory.appending(path: "motif", directoryHint: .isDirectory)

    let home: URL
    let override: URL?

    public init(home: URL = defaultHome, override: URL? = nil) {
        self.home = home
        self.override = override
    }

    public func locate() async -> EngineCommand? {
        if let override { return await command(script: override) }
        if let registered = registered() { return registered }
        guard let script = await shellLookup("motif", orIn: ["$(npm prefix -g 2>/dev/null)/bin", "/opt/homebrew/bin", "/usr/local/bin"]) else { return nil }
        return await command(script: script)
    }

    /// `engine.json`, which `motif init` and `motif gallery` keep up to date.
    func registered() -> EngineCommand? {
        struct Registration: Decodable { let node: String, bin: String }
        guard
            let data = try? Data(contentsOf: home.appending(path: "engine.json")),
            let registration = try? JSONDecoder().decode(Registration.self, from: data)
        else { return nil }
        let command = EngineCommand(node: URL(filePath: registration.node), script: URL(filePath: registration.bin))
        return isExecutable(command.node) && exists(command.script) ? command : nil
    }

    private func command(script: URL) async -> EngineCommand? {
        let script = script.resolvingSymlinksInPath()
        guard exists(script), let node = await shellLookup("node", orIn: ["/opt/homebrew/bin", "/usr/local/bin"]) else { return nil }
        return EngineCommand(node: node, script: script)
    }

    /// `name` and `folders` are constants from this file; nothing the user typed reaches the shell.
    private func shellLookup(_ name: String, orIn folders: [String]) async -> URL? {
        let fallbacks = folders.map { "\"\($0)/\(name)\"" }.joined(separator: " ")
        let lookup = "command -v \(name) || for f in \(fallbacks); do [ -x \"$f\" ] && echo \"$f\" && break; done"
        return await Self.shellOutput(lookup)
            .map { URL(filePath: $0.trimmingCharacters(in: .whitespaces)) }
            .first(where: isExecutable)
    }

    /// The PATH a terminal would have, where commands such as `claude` are.
    static func shellPath() async -> String? {
        await shellOutput("echo \"motif-path:$(printenv PATH)\"").first { $0.hasPrefix("motif-path:") }.map { String($0.dropFirst(11)) }
    }

    /// Lines from the last to the first, because startup files may print too.
    private static func shellOutput(_ command: String) async -> [Substring] {
        let shell = ProcessInfo.processInfo.environment["SHELL"].map { URL(filePath: $0) } ?? URL(filePath: "/bin/zsh")
        // Interactive, because version managers such as nvm set PATH in .zshrc.
        let output = try? await Subprocess.run(shell, ["-ilc", command], timeout: .seconds(8)).standardOutput
        return output?.split(separator: "\n").reversed() ?? []
    }

    private func isExecutable(_ url: URL) -> Bool {
        url.path.hasPrefix("/") && exists(url) && FileManager.default.isExecutableFile(atPath: url.path)
    }

    private func exists(_ url: URL) -> Bool {
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) && !isDirectory.boolValue
    }
}
