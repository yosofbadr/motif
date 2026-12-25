# Architecture

One engine, `src/core/motif.ts`, sits behind the CLI, the MCP server and the gallery server. It keeps its index in SQLite, using Node's built-in `node:sqlite`.

| Path | Contents |
| --- | --- |
| `src/core/sources` | Git, registry and local providers, URL validation |
| `src/core/analysis` | File walking, detectors, code and docs parsing, licences |
| `src/core/indexer` | Incremental indexing, component ids |
| `src/core/storage` | Schema, migrations, queries |
| `src/core/search` | Query parsing, FTS5, embeddings, ranking |
| `src/core/render` | Component pages for the gallery |
| `src/cli`, `src/mcp`, `src/gallery` | Front ends |
| `raycast` | Raycast extension, which searches through the gallery server and calls the CLI for the rest |
| `app` | Native Mac app |

## Indexing

Four detectors run in order. Each claims the files it explains, so a later one cannot index them twice.

| Detector | Finds |
| --- | --- |
| Adapter | Repositories with their own layout. Only transitions.dev has one, which reads the free transitions from its JSON file. |
| Registry | shadcn `registry.json` and `registry-item.json`. Items with the same title and description become variants of one component. |
| meta.json | A folder with a titled `meta.json` beside the code, as in Animate UI. |
| Convention | A folder with an `index` file or a file named after it, or a single file that exports a component. Skips tests, stories and pages. |

Categories and behaviour tags such as `uses-aria` are guesses from names and code patterns. `inspect` marks them `provenance: "inferred"` and gives the `basis`.

A source is skipped when its revision, options, file sizes and modification times are unchanged. Otherwise only changed files are parsed again. Each source is written in one transaction, so a failed run keeps the old index.

### Licences

motif walks up from the component's folder and takes the first licence it finds. In each folder, a licence file wins over `package.json`. If it finds neither, it uses the README's licence section, marked low confidence.

Added terms such as the Commons Clause are listed in `restrictions`. A file whose SPDX header differs from the component's licence has its own `license`.

### Component ids

An id is `<source-id>/<slug>`, such as `magicui/marquee`. When two components in a source share a slug, one gets part of its path (`animate-ui/v1-sidebar`), then a short hash if that is taken too. Ids survive reindexing and are never given to another component.

## Search

1. The query is split into concepts. Common words are dropped, phrases such as "command palette" stay whole, and a small vocabulary adds related words (`modal` adds `dialog`).
2. SQLite FTS5 finds candidates with BM25. A match in the name counts most, then keywords, description, tags and category.
3. Candidates are ranked by how much of the query they cover, name matches, BM25 and detection confidence. Rare words count more. Icons and sounds rank lower unless asked for.
4. With semantic search on, components close in meaning join the candidates. Closeness counts for up to half of the score, and less when the best match is weak.

Every search uses this: `motif search`, `search_components`, the app, Raycast and the gallery. `similar` uses keywords only.

The model is [bge-small-en-v1.5](https://huggingface.co/Xenova/bge-small-en-v1.5), run locally through `@huggingface/transformers` (about 480 MB installed, plus a 34 MB model). A clone installs that package. With the npm install you add it yourself: `npm install -g @huggingface/transformers`, then `motif embed`. It reads each component's name, category, description and tags, not what it looks like. If the package, model or vectors are missing, search falls back to keywords.

Results from one source with the same name and framework are merged as copies. A favourite represents the group first, then a copy with a clip, then the best match. Two different components that share a name are merged too, so check `copies`.

## Rendering

The gallery and `motif render` build a page for one React component:

1. Take its best demo or example file, or the component itself.
2. Bundle that file and its local imports with esbuild.
3. Load npm packages from esm.sh, at the library's versions, with one shared React.
4. Compile the classes with Tailwind CSS 4 and the library's theme, or the shadcn default. Tailwind plugins are not loaded.
5. Replace Next.js modules with small browser versions.

A registry keeps code inside JSON, so motif first writes it out to `renders/registries/`, in the folders `shadcn add` would use. shadcn/ui parts that the items build on are downloaded with the registry.

A component without a demo gets sample props, chosen from the declared type and name of each one: text, a few list items, an image. If it throws with them, it runs without any.

Pages are cached in `renders/`. Vue, Svelte and Astro components do not render. A component that needs a parent, a trigger or data of an unknown type can come out blank, and one whose registry leaves out a file it imports fails with that file's name.

Pages run in a [sandbox](security.md#gallery-and-rendering).

## Clips

React Bits and Animate UI keep preview videos in their repositories. `add` and `update` convert them to GIFs of up to 5 seconds with a still poster, using `ffmpeg`. Without it, they warn and carry on.

Clips live in `previews/`, named after the id with `/` written as `__`:

```
previews/magicui__number-ticker.gif
previews/magicui__number-ticker.poster.png
```

You can add a `.gif` or `.webp` by hand under that name, then run `motif clips` to make its poster. When a library replaces a video, `motif clips <source> --force` makes its clips again.

## Thumbnails

A component without a clip can have a still image in `thumbnails/`, named the same way (`magicui__marquee.png`, 960 by 600). The Mac app renders it from source the first time the component scrolls into view. The engine only reads these files, and deletes one when its component changes or is removed. `poster` in results is the clip's poster, else the thumbnail, else `null`.

## The app and the engine

`motif init` and `motif gallery` write `engine.json` to the data directory, with the paths of Node and the command. The app and the Raycast extension use it to find the engine.

The app starts `motif gallery --detach` and reads JSON from that server (`src/gallery/server.ts`), and makes changes, such as adding a library or picking from a shortlist, by running the command with `--json`.

The browser gallery makes the same changes through POST routes on that server (`src/gallery/actions.ts`). Adding, updating or removing a library starts the command in a separate process, one at a time, and the page asks `/api/job` how it is going.

Links open the app at one place:

| Link | Opens |
| --- | --- |
| `motif://component/magicui/marquee` | A component |
| `motif://search?q=tilt&library=react-bits` | A search. `library` is optional. |
| `motif://shortlist/12` | A shortlist |
| `motif://library/magicui` | A library |
| `motif://add` | Add Library |

## Extending

| To add | Change |
| --- | --- |
| A repository layout | A `ComponentDetector` (`src/core/analysis/candidate.ts`), with a fixture test |
| A source type | A `SourceProvider` (`src/core/sources/providers.ts`) |
| A way to find candidates | A `CandidateProvider` (`src/core/search/engine.ts`) |
| Another embedding model | An `Embedder` (`src/core/search/embeddings.ts`) |
| A catalog library or its demo pages | `src/core/catalog.ts` |
| A library that ships videos | `src/core/shipped-clips.ts` |

- Bump `ANALYZER_VERSION` when analysis output changes, so existing indexes rebuild.
- Append schema changes to `MIGRATIONS`. Never edit an existing entry.
- Keep `src/version.ts` in step with `package.json`. A test checks it.

## Benchmark

`npm run bench` indexes four libraries and runs 24 labelled queries. This is one run on an Apple Silicon laptop with Node 25 and local clones:

| | React Bits | Motion Primitives | Magic UI | Animate UI |
| --- | --- | --- | --- | --- |
| Components | 420 | 33 | 79 | 2,287 |
| Files scanned | 4,053 | 349 | 942 | 7,969 |
| First index | 0.87 s | 0.04 s | 0.08 s | 1.26 s |
| Reindex, no changes | 36 ms | 3 ms | 4 ms | 77 ms |
| Forced reindex | 226 ms | 9 ms | 18 ms | 443 ms |

| Search over all four | |
| --- | --- |
| Database | 23.3 MiB |
| Latency, p50 and p95 | 21 ms and 35 ms |
| hit@1 and hit@5 | 0.96 and 1.00 |
| MRR@10 | 0.97 |
| P@5 and R@10 | 0.68 and 0.78 |

The benchmark searches by keywords only, so it says nothing about semantic search. The labels in `scripts/bench.ts` were written for this project, so use the scores to catch regressions, not to compare tools. P@5 is a lower bound: unlabelled results count as wrong.
