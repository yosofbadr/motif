# Using motif from coding agents

## Setup

```sh
motif setup claude-code      # or codex, cursor, opencode
```

This adds the MCP server and [the skill](#the-skill) for all your projects. It uses the client's own command where there is one, prints each change before it makes it, and can be run again at any time. Run it again after you move motif or upgrade Node.

| Option | Effect |
| --- | --- |
| `--dry-run` | Print the changes and stop. |
| `--undo` | Remove what an earlier run added. The rest of your config stays. |
| `--force` | Replace, or with `--undo` remove, a `motif` entry or skill that setup did not add. The old one is not kept. |

If you set `MOTIF_HOME` or pass `--home`, the server gets that data directory too.

### Claude Code plugin

The plugin holds the same server and skill, and updates with this repository. It starts `motif` from your PATH, so install the CLI first. Use the plugin or `motif setup`, not both.

```sh
claude plugin marketplace add yosofbadr/motif
claude plugin install motif@motif
```

### By hand

`motif mcp` is an MCP server on stdio.

| Client | Setup |
| --- | --- |
| Claude Code, one project | Commit [claude-code.mcp.json](../examples/claude-code.mcp.json) as `.mcp.json` |
| Codex | Add [codex.config.toml](../examples/codex.config.toml) to `~/.codex/config.toml` |
| OpenCode 2 | Merge [opencode.json](../examples/opencode.json) into your `opencode.json` |
| VS Code | `code --add-mcp '{"name":"motif","command":"motif","args":["mcp"]}'` |
| Others | Start `motif mcp` as a stdio server |

For another data directory, put `"--home", "/path"` before `"mcp"` in the arguments, or set `MOTIF_HOME`. An agent without MCP can run the CLI with [`--json`](cli.md#output-and-exit-codes).

## Tools

| Tool | Purpose |
| --- | --- |
| `search_components` | Ranked search, with most of the CLI's filters. Agents are told to pass the project's framework every time, because some libraries ship React and Vue versions of one component. |
| `look_at_components` | Pictures of up to 6 components, so the agent can compare them. `frames` shows one component's clip as 9 frames in one picture. |
| `check_project_fit` | What a component [needs in the project](cli.md#project-fit), read-only. |
| `inspect_component` | Metadata, dependencies, API, licence and what the licence allows. |
| `get_component_source` | The main files, one file, one variant or everything. Returns 60,000 characters unless `max_bytes` says otherwise. |
| `find_similar_components` | Components that share words with this one. |
| `list_sources` | Sources and their status. |
| `propose_options` | Put candidates on a shortlist for the user. |
| `get_shortlist` | Read a shortlist and the user's decision. |
| `list_shortlists` | Recent shortlists. |

Results leave out empty fields and local file paths, to save the agent's context. A misspelled argument is an error, so a filter never goes missing unnoticed.

Shortlists are the only thing these tools write. Sources and favourites change through the CLI, so an agent cannot download code through MCP.

A component the user starred has `favourite: true`. Agents are told to prefer it when candidates fit equally.

### What the agent sees

`look_at_components` returns the stills that motif already has on disk: the poster of a [preview clip](architecture.md#clips), or a still the Mac app made. It never renders or downloads one. Each picture is at most 1 MB and one answer at most 3 MB. A component without a picture says so, and gives its demo page if it has one. `frames` needs ffmpeg and a clip.

The client decides what happens to a picture. One that does not pass MCP images to its model shows the agent only the text.

## Shortlists

### The agent asks

When the choice is a matter of taste, the agent calls `propose_options` with the task and 2 to 5 candidates. It gives the user the shortlist number and stops. The user [picks or rejects](cli.md#shortlists), and the agent reads the answer with `get_shortlist`.

Without MCP:

```sh
motif shortlist new "pricing page hero" magicui/marquee react-bits/tilted-card --agent my-agent --json
```

### The agent chooses alone

motif records each component whose source the agent reads, once per session, unless it is already on a shortlist the agent has used. If the component came from the last search, up to 4 other results are saved as alternatives. The user can review these with `motif shortlist list --agent` and pick a different one.

motif keeps the newest 500 of these records, plus any the user changed. `motif mcp --no-record` turns recording off.

## The skill

[SKILL.md](../skills/motif/SKILL.md) gives the agent a workflow: check the project first, search, look, check the fit, let the user choose, read the source, then reuse it if the licence permits. `motif setup` and the plugin install it. To do it by hand:

- Claude Code: copy `skills/motif` to `~/.claude/skills/motif`, or to `.claude/skills/motif` for one project.
- Codex, Cursor and OpenCode: copy it to `~/.agents/skills/motif`.
- Agents that read `AGENTS.md`: add the snippet in [examples/AGENTS.md](../examples/AGENTS.md) and keep `SKILL.md` where the agent can read it.
