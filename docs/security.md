# Security

motif treats every repository and registry as untrusted input.

## Indexing

Indexing reads and parses files. It never runs package scripts, build tools or `npm install`.

- Git runs without a shell. Submodules, symlinks, LFS downloads, fsmonitor, the `ext::` protocol and credential prompts are off.
- Symlinks inside a source are not followed. Paths from registry files, `--subdir` and `--file` are rejected if they leave the source.
- When a registry update fails for some items, motif keeps the copies it had and says so.
- A download goes to a temporary directory first and replaces the old copy only when it is complete.

| Limit | Value |
| --- | --- |
| File size | 512 KiB. Larger files are listed, not parsed. |
| Files per source | 60,000 |
| Directory depth | 24 |
| Registry document | 8 MiB |
| Registry items | 5,000 |
| Network timeout | 120 seconds |

## Files motif writes

motif writes to its [data directory](cli.md#data-directory). There are two exceptions:

- `motif render --out` writes the file you name.
- `motif setup` adds one MCP server entry and one skill file to the coding agent you name. It prints each change first. It leaves an entry or a skill that it did not add, unless you pass `--force`. `--undo` removes only what it added.

Local sources and your projects are only read.

## Reading your project

`motif fit` and the `check_project_fit` tool read `package.json`, `tsconfig.json`, `components.json` and package versions in the project folder, and check which files exist. They run nothing there. An agent can pass any folder, so it can learn the package names and versions of any project your user account can read.

## Gallery and rendering

Library code never runs in Node. esbuild bundles it, and it runs in your browser in a sandboxed frame with an opaque origin, so it cannot read the gallery's data.

- Bundled files must be inside the source. The limits are 2 MB per file and 6 MB per page.
- Rendered pages can load scripts only from esm.sh. They can load images, fonts and media from any host.
- The Mac app draws a still of each component you scroll to, so it runs library code before you open anything. Each page has the same limits, in a web view whose storage is separate from Safari's.
- The server listens on 127.0.0.1 and checks the `Host` header to block DNS rebinding.
- Changes need a key that is new each time the server starts. It is in the address `motif gallery` opens and in `gallery.json`, which only your account can read. The server also refuses changes sent from another origin. A page without the key can only browse.

A file written with `motif render --out` has no sandbox around it. Its Content Security Policy still applies, but it runs library code when you open it.

## Preview clips

motif converts videos that a library ships, using ffmpeg. It reads regular files up to 25 MB, only at paths built into motif for that library. ffmpeg runs without a shell, with a fixed input format and access to local files only.

## Agents

Component code, docs, descriptions and pictures can contain instructions aimed at an agent. The MCP server and the skill tell agents to treat them as data. An agent can still be fooled.

Files such as `AGENTS.md`, `CLAUDE.md`, `skills/` and `.cursor/` are left out of component docs.

## Network use

motif has no telemetry and sends no code or queries anywhere.

| When | Host | What it learns |
| --- | --- | --- |
| `add` and `update` | The git host or registry | That you fetched the source |
| `add @name`, or `catalog --directory`, or adding a library in the app or Raycast | ui.shadcn.com | That you downloaded the registry directory, not your search |
| First `add` with `@huggingface/transformers` installed, unless semantic search is off | Hugging Face | That you downloaded the model |
| Viewing a rendered component | esm.sh | Package names and versions |
| Viewing a rendered component | Any host the component names | Its image, font and media requests |

Remote sources must use `https:`, or `http:` on a loopback address. Git also accepts `file:`. URLs that contain credentials are rejected.

Registry requests carry no cookies or credentials, so registries behind a login do not work. Git uses your own configuration: a private repository works if your credential helper can answer without a prompt.
