<img src="https://raw.githubusercontent.com/yosofbadr/motif/main/docs/images/icon.svg" width="96" alt="Motif logo">

# Motif

Find UI components by what they do, and run them before you copy the code. Motif searches shadcn registries, Git repositories and folders on your Mac, for you and your coding agent. See more on the [Motif website](https://motif.yosofbadr.com).

![Browsing components in Motif](docs/images/browse.webp)

## How to use it

Add a library, search for something like "count up when it scrolls into view", then copy the source, the install command or a prompt for your agent.

- **The Mac app** runs components live. Change the example, width and background, or press F to hide everything else.
- **Your coding agent** searches the same libraries, with the [MCP server and skill](docs/agents.md). When a choice is a matter of taste, it gives you a shortlist to pick from.
- **The [Raycast extension](raycast)** searches from anywhere and opens your shortlists.
- **The `motif` command** does it all from the terminal, and `motif gallery` opens Motif in your browser. See [all commands](docs/cli.md).

## Install

You need Git and Node.js 24.11 or later (22.18 or later on version 22). This installs the `motif` command, which everything else uses:

```sh
npm install -g motif-index
npx skills add yosofbadr/motif
motif gallery
```

The Mac app has no download yet. With macOS 26 and Xcode 26, you can build and install it:

```sh
git clone https://github.com/yosofbadr/motif.git && motif/app/build.sh --install
```

To connect the MCP server and skill automatically:

```sh
motif setup claude-code   # or codex, cursor, opencode
```

The Raycast extension isn't in the Store yet. To load it, clone the repo and run `npm install && npm run dev` in its `raycast` folder. It stays in Raycast after you stop the command.

## Good to know

- Search and your libraries stay on your Mac. Previews load npm packages from esm.sh, so they need a connection.
- Search matches words. To match by meaning too, run `npm install -g @huggingface/transformers` (about 480 MB), then `motif embed`.
- Motif never runs a library's scripts or installs its packages. Previews run in a [sandbox](docs/security.md).
- Only React components run. You can still search Vue, Svelte and Astro ones and read their code.
- Components keep their own licences, which Motif shows next to the code.

## Develop

You need [just](https://just.systems). Run `just setup` once. `just dev` builds the app and opens it, and `just check` runs every check.

[How it works](docs/architecture.md) · More tools by [Yosof Badr](https://yosofbadr.com).
