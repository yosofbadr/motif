# Motif

Motif is a Mac app for finding UI components. It indexes shadcn registries, Git repositories and folders on your machine, and runs the components it finds so you can try them before you copy the code.

Your coding agent searches the same index. When a choice is a matter of taste, it puts a few candidates on a shortlist and waits for you to pick one.

![Browsing components from three libraries](docs/images/browse.webp)

- Search by what a component does, such as "count up when it scrolls into view". Keyword and semantic search both run locally.
- See components running, not recordings of them. Change the example, width and background, and read the props, licence and dependencies. Press F to hide everything but the component.
- Copy the source, the install command, or a prompt that tells your agent exactly which component to use.
- Open anything from Raycast.

![Comparing an agent's candidates side by side](docs/images/shortlist.webp)

## Install

You need macOS 26, Xcode 26, Node.js 22.13 or later, and Git.

```sh
git clone https://github.com/yosofbadr/motif.git && cd motif
npm install && npm run build && npm link
motif init
npm run app:install
```

This installs the `motif` command, then builds the app and copies it to Applications. Choose Add Library in the app to pick a popular library, search the shadcn registry directory, or paste any repository or registry URL.

The command also runs without the app. `motif gallery` opens Motif in a browser, where you can browse, favourite, shortlist and manage libraries.

### Raycast

```sh
cd raycast && npm install && npm run dev
```

The extension stays in Raycast after you stop the command. [What it can do](raycast/README.md).

### Coding agents

```sh
motif setup claude-code   # or codex, cursor, opencode
```

This adds the MCP server and a skill, and `--undo` removes them. The app has the same thing under Settings, Coding Agents. An agent can search, look at stills of what it found, check that a component fits your project, and leave the final choice to you.

There is a Claude Code plugin too. [Everything an agent can do](docs/agents.md)

## From the terminal

```console
$ motif add DavidHDev/react-bits
$ motif add @smoothui                     # any name from the shadcn registry directory
$ motif search "3d tilt card" -n 2
$ motif fit react-bits/tilted-card        # what it needs in this project
$ motif source react-bits/tilted-card --variant ts-tw
```

[All commands](docs/cli.md)

## How it works

A TypeScript engine does the indexing and search, and stores everything in one SQLite database. The command line, MCP server and browser gallery are thin layers over it. The Mac app is SwiftUI. It reads from the engine's local server and makes changes through the command line. [Architecture](docs/architecture.md)

Motif never runs scripts from the libraries you add, and never installs their packages. Component previews run in a sandbox and load npm packages from esm.sh, so they need a connection. [Security](docs/security.md)

Only React components can run. Vue, Svelte and Astro components are searchable, with their code. When your libraries mix frameworks, results name theirs and a filter narrows to one. A component without a demo runs with sample text and data.

## Development

```sh
npm test               # engine
npm run app:test       # Mac app
npm test --prefix raycast
```

`npm run app` builds `app/build/Motif.app` without installing it.

## Licence

[MIT](LICENSE). The components you find keep their own licences, which Motif shows next to the code.
