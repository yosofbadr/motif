# CLI reference

`motif <command> --help` lists every option. This page covers what the help text leaves out.

## Commands

| Command | What it does |
| --- | --- |
| `add`, `remove`, `sources`, `catalog` | Manage [sources](#sources). `catalog` lists libraries known to index well, and `catalog --directory calendar` finds others in the shadcn registry directory. |
| `update [ids...]` | Fetch, then reindex what changed. |
| `index [ids...]` | Reindex from disk without fetching. |
| `search`, `similar` | [Find components](#search). |
| `inspect <id>` | Metadata, dependencies, licence and API. |
| `fit <id>` | What a component [needs in your project](#project-fit). |
| `source <id>` | The code. Takes `--file`, `--variant` and `--all`. |
| `shortlist`, `fav`, `demo` | [Shortlists](#shortlists), [favourites](#favourites) and [demo pages](#demo-pages). |
| `gallery [id]` | Browse, shortlist and manage libraries in a browser. `--detach` runs it in the background until it is idle for 30 minutes. |
| `render <id>` | One component's page as HTML. `--list` shows which files can be rendered. |
| `clips [sources...]` | Make missing [preview clips](architecture.md#clips). |
| `embed` | Build missing vectors for semantic search. `add` and `update` also do this. |
| `setup <client>` | Add the MCP server and the skill to [a coding agent](agents.md#setup). |
| `mcp` | The [MCP server](agents.md). |
| `init`, `stats`, `categories` | Create the data directory, or print counts. |

A component `<id>` is a full id such as `magicui/marquee`, or a slug or name that only one component has. If several match, the error hint lists their full ids.

With no ids, `update` and `index` cover every source. Nothing updates on its own.

## Sources

```sh
motif add ibelick/motion-primitives                              # GitHub
motif add https://github.com/DavidHDev/react-bits/tree/main/src  # ref and subdirectory
motif add https://animate-ui.com/r/registry.json                 # shadcn registry
motif add @magicui                                               # name in the shadcn directory
motif add ./my-app --name my-app                                 # local folder
```

motif picks the type from the input and prints the rule that matched. `--type git|registry|local` overrides it.

| Type | Matches | Storage |
| --- | --- | --- |
| local | An existing path | Read in place, never changed or deleted. |
| registry | A URL ending in `.json` | `registry.json` and each `<item>.json` beside it are downloaded. |
| git | `owner/repo`, or any other URL | Shallow clone of one branch or tag. |

`@name` is looked up in the [shadcn registry directory](https://ui.shadcn.com/docs/directory). When the [catalog](architecture.md) knows the library, motif adds its Git repository, which also has the licence, the docs and every variant. `--type registry` adds the registry itself. For a folder whose name starts with `@`, write `./@name`.

`--name` sets the source id, which starts every component id. `--subdir`, `--include` and `--exclude` limit what is scanned. Passing any of them replaces the filters some catalog libraries come with.

`remove` deletes the index entries and the download. Local folders and preview clips stay.

## Search

```sh
motif search "collapsible sidebar with smooth animation"
motif search marquee --library magicui --engine motion
motif search "" --category overlay --license MIT
motif search "tilt card" --framework react
```

Some libraries ship a component for React and for Vue. Each version is its own result, and `--framework` keeps one. Without the filter, a framework named in the query ("vue tilt card") puts its version first.

`--engine` also takes a package name: `framer-motion` finds what is indexed as `motion`. A filter value that no component has gives a note with the values that exist. `motif categories --framework vue` counts what one framework has.

An empty query browses with filters only. `--license unknown` finds components with no licence. Copies of a component in one library are [merged](architecture.md#search) unless you pass `--all-copies`. `total` is a minimum when `totalIsLowerBound` is true.

## Project fit

```sh
motif fit magicui/marquee                      # for the current folder
motif fit magicui/marquee --project ../shop
```

The answer is `fits`, `needs-changes` or `does-not-fit`, with the reasons:

- npm packages that are missing or on another major version, and the command that installs them
- local files the component imports, whether your project has them, and the import path to use
- the React, Tailwind and TypeScript versions it expects
- another animation library that your project already has
- CSS variables and keyframes it needs
- its licence

`fit` reads `package.json`, `tsconfig.json`, `components.json` and the versions in `node_modules`, and checks which files exist. It writes nothing and runs nothing.

## Shortlists

A shortlist is a task and up to 8 components. Agents use one to [ask you to choose](agents.md#shortlists), and motif uses one to record what an agent chose alone.

```sh
motif shortlist                          # recent ones
motif shortlist list --agent             # choices an agent made alone
motif shortlist show 2
motif shortlist pick 2 1 --note "thinner line"
motif shortlist pick 2 react-bits/line-sidebar   # also works for a component not on the list
motif shortlist reject 2 --note "nothing with a dark background"
motif shortlist new "pricing page hero" magicui/marquee react-bits/tilted-card
```

## Favourites

```sh
motif fav add react-bits/tilted-card --note "for product cards"
motif fav
motif search "" --favourites
motif fav rm react-bits/tilted-card
```

Favourites and shortlists stay readable after a component leaves the index.

## Demo pages

`demoUrl` in results is the page where a component runs. motif has URL rules for most catalog libraries. Add your own for the rest:

```sh
motif demo add-rule my-lib 'https://my-lib.dev/docs/{slug}' --match 'src/components/*'
motif demo rules my-lib
motif demo set my-lib/card https://my-lib.dev/card
```

A URL set for one component wins, then your rules, then the built-in ones. `{slug}` and `{name}` come from the component. `{path:N}` is segment N of its main file path, and negative numbers count from the end.

## Output and exit codes

Results go to stdout and progress to stderr. motif never prompts. With `--json`, stdout holds one object:

```json
{ "ok": true, "data": {} }
{ "ok": false, "error": { "code": "NOT_FOUND", "message": "...", "hint": "..." } }
```

| Exit code | Meaning | Error codes |
| --- | --- | --- |
| 0 | Success | |
| 1 | Internal, storage, rendering or missing tool | `INDEX`, `STORAGE`, `MISSING_TOOL`, `CLIP`, `RENDER`, `INTERNAL` |
| 2 | Bad input | `USAGE`, `INVALID_SOURCE`, `UNSAFE_PATH`, `ALREADY_EXISTS` |
| 3 | Not found | `NOT_FOUND` |
| 4 | Network or git | `NETWORK`, `GIT` |
| 5 | Some items in `index`, `update` or `clips` failed, or `setup` left something of yours in place | |

If every item fails, `index` and `update` exit with the first error's code, and `clips` exits with 1.

## Data directory

motif uses `--home`, then `MOTIF_HOME`, then the platform default:

| Platform | Default |
| --- | --- |
| macOS | `~/Library/Application Support/motif` |
| Linux | `$XDG_DATA_HOME/motif`, or `~/.local/share/motif` |
| Windows | `%LOCALAPPDATA%\motif` |

It holds `motif.db`, downloads in `sources/`, clips in `previews/`, cached pages in `renders/`, the embedding model in `models/` and what `setup` added in `setup.json`.

## Environment variables

| Variable | Effect |
| --- | --- |
| `MOTIF_HOME` | Data directory. |
| `MOTIF_CWD` | Project directory for shortlists and `fit`, and for relative paths in `add`. |
| `MOTIF_SEMANTIC=off` | Search by keywords only. |
| `MOTIF_DIRECTORY_URL` | Another registry directory for `add @name`, in the same format. |
| `MOTIF_DEBUG` | Print a stack trace for internal errors. |
| `NO_COLOR` | Turn colours off. |
