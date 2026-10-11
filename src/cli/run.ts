import path from 'node:path';
import { Argument, Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { Motif, type ClipOutcome, type UpdateResult } from '../core/motif.js';
import type { DirectoryMatch } from '../core/sources/directory.js';
import { recordEngine } from './engine-file.js';
import type { ClientId } from './setup/clients.js';
import { acquireLock, lockHolder, queuePending, takePending } from './background.js';
import { ExitCode, MotifError, toMotifError } from '../shared/errors.js';
import type { DetectionStrategy, SearchFilters, ShortlistOrigin, ShortlistStatus, SourceType } from '../shared/types.js';
import { VERSION } from '../version.js';
import { conciseInspect } from '../core/present.js';
import { presetRules } from '../core/demos.js';
import { colors, formatIndexStats, formatInspect, formatSearch, formatShortlist, formatShortlistList, formatFavourites, formatDemoRules, formatClipPlan, formatClipOutcomes, formatClipSummary, formatCategories, formatCatalog,
  formatDirectory, DEMO_BASIS, formatSource, formatSources, formatUpdateResults, plural, type Colors } from './format.js';

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** Colour output when the caller does not decide. */
  isTTY: boolean;
}

interface GlobalOptions {
  json?: boolean;
  home?: string;
  quiet?: boolean;
  color?: boolean;
}

class CliContext {
  private motif: Motif | null = null;
  constructor(
    readonly io: CliIO,
    readonly opts: GlobalOptions,
  ) {}

  get json(): boolean {
    return Boolean(this.opts.json);
  }

  get c(): Colors {
    const enabled = this.opts.color !== false && !this.json && this.io.isTTY && !this.io.env.NO_COLOR;
    return colors(enabled);
  }

  app(): Motif {
    this.motif ??= Motif.open({ home: this.opts.home, env: this.io.env });
    return this.motif;
  }

  /** Progress for humans on stderr. Silent in JSON and quiet mode. */
  progress(message: string): void {
    if (!this.json && !this.opts.quiet) this.io.stderr(`${this.c.dim(message)}\n`);
  }

  ok(data: unknown, human: () => string): void {
    if (this.json) this.io.stdout(`${JSON.stringify({ ok: true, data }, null, 2)}\n`);
    else {
      const text = human();
      if (text) this.io.stdout(`${this.io.isTTY ? withoutControls(text) : text}\n`);
    }
  }

  close(): void {
    this.motif?.close();
    this.motif = null;
  }
}

const collect = (value: string, previous: string[] = []) => [...previous, ...value.split(',').map((v) => v.trim()).filter(Boolean)];

/** Like `collect`, but the commas in `**\/*.{ts,tsx}` belong to the pattern. */
const collectGlobs = (value: string, previous: string[] = []) => [...previous, ...(value.match(/(?:\{[^}]*\}|[^,])+/g) ?? []).map((v) => v.trim()).filter(Boolean)];

/** Library text is untrusted. Keep our colours and drop anything else that could drive the terminal. */
const withoutControls = (text: string): string => text.replace(/\x1b\[[0-9;]*m|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (match) => (match.length > 1 ? match : ''));

function parseIntOption(name: string, min: number, max: number) {
  return (value: string) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new InvalidArgumentError(`${name} must be an integer between ${min} and ${max}.`);
    return n;
  };
}

function parseConfidence(value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw new InvalidArgumentError('must be a number between 0 and 1.');
  return n;
}

function filterOptions(command: Command): Command {
  return command
    .option('-l, --library <id>', 'only components from this source id or library name (repeatable, comma-separated)', collect)
    .option('-c, --category <name>', 'filter by category, e.g. navigation, overlay, text (repeatable)', collect)
    .option('--exclude-category <name>', 'leave out this category, e.g. sound (repeatable)', collect)
    .option('-f, --framework <name>', 'filter by framework: react, vue, svelte, … (repeatable)', collect)
    .option('--license <spdx>', 'filter by licence SPDX id or name; "unknown" for unknown (repeatable)', collect)
    .option('-e, --engine <name>', 'filter by animation engine: motion, gsap, three.js, … (repeatable)', collect)
    .option('--min-confidence <n>', 'minimum detection confidence 0..1', parseConfidence)
    .option('-n, --limit <n>', 'number of results (1-100)', parseIntOption('limit', 1, 100), 10)
    .option('--offset <n>', 'skip this many results', parseIntOption('offset', 0, 10000), 0)
    .option('--all-copies', 'list every copy of a component separately (same library, name and framework)')
    .option('--favourites', 'only components you starred with `motif fav add`')
    .option('--with-clips', 'only components that have a preview clip');
}

function filtersFrom(options: Record<string, unknown>): SearchFilters {
  return {
    library: options.library as string[] | undefined,
    category: options.category as string[] | undefined,
    excludeCategory: options.excludeCategory as string[] | undefined,
    framework: options.framework as string[] | undefined,
    license: options.license as string[] | undefined,
    engine: options.engine as string[] | undefined,
    minConfidence: options.minConfidence as number | undefined,
    favourites: Boolean(options.favourites),
    hasPreview: Boolean(options.withClips),
  };
}

/** Exit code for a batch: 0 when all succeeded, Partial when some failed, the error's code when all failed. */
function batchExit(results: UpdateResult[]): number {
  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) return ExitCode.Ok;
  if (failed.length < results.length) return ExitCode.Partial;
  const code = failed[0]?.error?.code;
  return code === 'NOT_FOUND' ? ExitCode.NotFound : code === 'NETWORK' || code === 'GIT' ? ExitCode.Network : ExitCode.General;
}

/** `@name` looks the library up in shadcn's directory. A folder of that name needs `./@name` or `--type local`. */
async function fromDirectory(ctx: CliContext, input: string, type: SourceType | undefined): Promise<DirectoryMatch | null> {
  if (!input.trim().startsWith('@') || type === 'local') return null;
  const { isNamespace, resolveNamespace } = await import('../core/sources/directory.js');
  if (!isNamespace(input)) return null;
  return resolveNamespace(input, ctx.app().limits, { registryOnly: type === 'registry', url: ctx.io.env.MOTIF_DIRECTORY_URL });
}

export function buildProgram(io: CliIO, state: { exitCode: number; ctx: CliContext | null }): Command {
  const program = new Command();
  program
    .name('motif')
    .description('Local-first search for UI components and animations in git repos, shadcn registries and local folders.')
    .version(VERSION, '-v, --version')
    .option('--json', 'machine-readable JSON output on stdout')
    .option('--home <dir>', 'data directory (default: $MOTIF_HOME or the platform data dir)')
    .option('-q, --quiet', 'no progress messages')
    .option('--no-color', 'disable colours')
    .showHelpAfterError('(run `motif --help` for usage)')
    .exitOverride()
    .configureOutput({ writeOut: (s) => io.stdout(s), writeErr: (s) => io.stderr(s) });

  const ctxFor = (command: Command): CliContext => {
    state.ctx ??= new CliContext(io, command.optsWithGlobals() as GlobalOptions);
    return state.ctx;
  };

  program
    .command('init')
    .description('create the data directory and database')
    .action((_opts, command: Command) => {
      const ctx = ctxFor(command);
      const info = ctx.app().info();
      recordEngine(info.home);
      ctx.ok(info, () => `Motif data directory: ${info.home}\nDatabase: ${info.database} (schema v${info.schemaVersion})`);
    });

  program
    .command('add')
    .description('register a source (git URL, owner/repo, @name from the shadcn directory, registry.json URL or local folder) and index it')
    .argument('<source>', 'URL, owner/repo shorthand, @name, or path')
    .addOption(new Option('-t, --type <type>', 'override type detection').choices(['git', 'registry', 'local']))
    .option('--name <id>', 'source id (default: derived from the repo, host or folder name)')
    .option('--ref <ref>', 'git branch or tag')
    .option('--subdir <path>', 'only scan this subdirectory')
    .option('--exclude <glob>', 'glob of paths to skip (repeatable)', collectGlobs)
    .option('--include <glob>', 'only scan paths matching this glob (repeatable)', collectGlobs)
    .addOption(new Option('--strategy <name>', 'detection strategy').choices(['auto', 'registry', 'convention']).default('auto'))
    .option('--no-index', 'download only; index later with `motif index`')
    .option('--no-clips', 'skip making preview clips from videos the library ships')
    .action(async (input: string, opts, command: Command) => {
      const ctx = ctxFor(command);
      ctx.progress(`Adding ${input} …`);
      const named = await fromDirectory(ctx, input, opts.type as SourceType | undefined);
      if (named) ctx.progress(`Found ${named.detectedBy}: ${named.origin}`);
      const result = await ctx.app().addSource(named?.origin ?? input, {
        type: named?.type ?? (opts.type as SourceType | undefined),
        name: opts.name ?? named?.id,
        ref: opts.ref,
        subdir: opts.subdir,
        exclude: opts.exclude,
        include: opts.include,
        strategy: opts.strategy as DetectionStrategy,
        noIndex: opts.index === false,
        clips: opts.clips !== false,
        cwd: io.env.MOTIF_CWD ?? io.cwd,
      });
      if (named) {
        result.detectedBy = named.detectedBy;
        result.warnings.unshift(...named.warnings);
      }
      ctx.ok(result, () => {
        const c = ctx.c;
        const lines = [`Added ${c.bold(result.source.id)} (${result.source.type}, ${result.detectedBy})`];
        for (const w of result.warnings) lines.push(c.yellow(`warning: ${w}`));
        if (result.index) lines.push(formatIndexStats(result.index, c));
        if (result.clips) lines.push(formatClipSummary(result.clips, c));
        if (result.source.license) {
          const l = result.source.license;
          lines.push(`Licence: ${l.spdx ?? l.name}${l.restrictions?.length ? c.yellow(` (restrictions: ${l.restrictions.join('; ')})`) : ''}`);
        }
        return lines.join('\n');
      });
    });

  program
    .command('catalog')
    .description('list popular animation libraries motif knows, and which you have added')
    .argument('[words...]', 'only libraries whose name or description has these words')
    .option('--directory', "list the libraries in shadcn's public registry directory instead")
    .action(async (words: string[], opts: { directory?: boolean }, command: Command) => {
      const ctx = ctxFor(command);
      const wanted = words.join(' ').toLowerCase().split(/\s+/).filter(Boolean);
      const matches = (e: { name: string; description: string }) => wanted.every((word) => `${e.name} ${e.description}`.toLowerCase().includes(word));
      if (opts.directory) {
        const libraries = (await ctx.app().directory()).filter(matches);
        ctx.ok(libraries, () => formatDirectory(libraries, ctx.c));
        return;
      }
      const entries = ctx.app().catalog().filter(matches);
      ctx.ok(entries, () => formatCatalog(entries, ctx.c));
    });

  program
    .command('sources')
    .alias('list')
    .description('list registered sources')
    .action((_opts, command: Command) => {
      const ctx = ctxFor(command);
      const sources = ctx.app().listSources();
      ctx.ok(sources, () => formatSources(sources, ctx.c));
    });

  program
    .command('index')
    .description('index sources from the files on disk (incremental; all sources when no id is given)')
    .argument('[ids...]', 'source ids')
    .option('--force', 'reindex even if nothing changed')
    .action((ids: string[], opts, command: Command) => {
      const ctx = ctxFor(command);
      const results = ctx.app().indexMany(ids.length ? ids : 'all', { force: opts.force });
      ctx.ok(results, () => (results.length ? formatUpdateResults(results, ctx.c) : 'No sources registered.'));
      state.exitCode = batchExit(results);
    });

  program
    .command('update')
    .description('fetch new commits or registry content, then reindex (all sources when no id is given)')
    .argument('[ids...]', 'source ids')
    .option('--force', 'reindex even if nothing changed')
    .option('--no-clips', 'skip making preview clips from videos the library ships')
    .action(async (ids: string[], opts, command: Command) => {
      const ctx = ctxFor(command);
      ctx.progress('Updating …');
      const results = await ctx.app().updateMany(ids.length ? ids : 'all', { force: opts.force, clips: opts.clips !== false });
      ctx.ok(results, () => (results.length ? formatUpdateResults(results, ctx.c) : 'No sources registered.'));
      state.exitCode = batchExit(results);
    });

  filterOptions(
    program
      .command('search')
      .description('search components by keywords or a short description of the behaviour you need')
      .argument('[query...]', 'search text; may be empty when filters are given'),
  ).action(async (words: string[], opts, command: Command) => {
    const ctx = ctxFor(command);
    const query = words.join(' ');
    const semantic = await ctx.app().embedQuery(query);
    const response = ctx.app().search(query, filtersFrom(opts), { limit: opts.limit, offset: opts.offset, allCopies: Boolean(opts.allCopies), semantic });
    ctx.ok(response, () => formatSearch(response, ctx.c));
  });

  program
    .command('inspect')
    .description('show metadata, files, dependencies, licence and API of a component')
    .argument('<id>', 'component id (or an unambiguous slug)')
    .option('--full', 'include all tags, props, examples and detection evidence')
    .action((id: string, opts, command: Command) => {
      const ctx = ctxFor(command);
      const data = ctx.app().inspect(id);
      ctx.ok(ctx.json && !opts.full ? conciseInspect(data) : data, () => formatInspect(data, ctx.c, Boolean(opts.full)));
    });

  program
    .command('fit')
    .description('what a component needs in your project: packages, local files, versions and CSS (reads only)')
    .argument('<id>', 'component id')
    .option('-p, --project <dir>', 'folder of the app that will use it (default: the current folder)')
    .action(async (id: string, opts: { project?: string }, command: Command) => {
      const ctx = ctxFor(command);
      const [{ checkFit }, { formatFit }] = await Promise.all([import('../core/fit/index.js'), import('./format-fit.js')]);
      const fit = checkFit(ctx.app(), id, path.resolve(io.env.MOTIF_CWD ?? io.cwd, opts.project ?? '.'));
      ctx.ok(fit, () => formatFit(fit, ctx.c));
    });

  program
    .command('source')
    .description('print the source code of a component (read-only; nothing is copied into your project)')
    .argument('<id>', 'component id')
    .option('--file <path>', 'one specific file (path or registry label)')
    .option('--all', 'include every file, including examples')
    .option('--variant <label>', 'variant to show, e.g. ts-tailwind')
    .option('--max-bytes <n>', 'maximum total characters returned', parseIntOption('max-bytes', 1000, 2_000_000), 200_000)
    .action((id: string, opts, command: Command) => {
      const ctx = ctxFor(command);
      const data = ctx.app().readSource(id, { file: opts.file, all: opts.all, variant: opts.variant, maxBytes: opts.maxBytes });
      ctx.ok(data, () => formatSource(data, ctx.c));
    });

  filterOptions(
    program
      .command('similar')
      .description('find components that share words, behaviour tags, category and animation engine (keyword overlap, not visual similarity)')
      .argument('<id>', 'component id'),
  ).action((id: string, opts, command: Command) => {
    const ctx = ctxFor(command);
    const response = ctx.app().similar(id, filtersFrom(opts), { limit: opts.limit, offset: opts.offset, allCopies: Boolean(opts.allCopies) });
    ctx.ok(response, () => formatSearch(response, ctx.c));
  });

  program
    .command('remove')
    .alias('rm')
    .description('unregister a source and delete its index (local folders are never deleted)')
    .argument('<id>', 'source id')
    .action((id: string, _opts, command: Command) => {
      const ctx = ctxFor(command);
      const result = ctx.app().removeSource(id);
      ctx.ok(result, () => `Removed ${result.id} (${result.removedComponents} components)${result.deletedFiles ? `; deleted ${result.deletedFiles}` : ''}`);
    });

  program
    .command('stats')
    .description('index statistics')
    .action((_opts, command: Command) => {
      const ctx = ctxFor(command);
      const stats = ctx.app().stats();
      ctx.ok(stats, () => {
        const c = ctx.c;
        const fmt = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ');
        return [
          `${c.bold(String(stats.components))} components in ${plural(stats.sources, 'source')}${stats.componentsWithoutCopies < stats.components ? ` (${stats.componentsWithoutCopies} with copies counted once)` : ''} · database ${(stats.databaseBytes / 1024 / 1024).toFixed(1)} MB (${stats.database})`,
          `${c.dim('sources    ')} ${stats.bySource.map((s) => `${s.id} ${s.components}`).join(', ')}`,
          `${c.dim('categories ')} ${fmt(stats.byCategory)}`,
          `${c.dim('frameworks ')} ${fmt(stats.byFramework)}`,
          `${c.dim('licences   ')} ${fmt(stats.byLicense)}`,
        ].join('\n');
      });
    });

  program
    .command('categories')
    .description('components per library, category and framework, with copies counted once')
    .option('--exclude-category <name>', 'leave out this category, e.g. sound (repeatable)', collect)
    .option('-f, --framework <name>', 'count only this framework, e.g. vue (repeatable)', collect)
    .action((options: { excludeCategory?: string[]; framework?: string[] }, command: Command) => {
      const ctx = ctxFor(command);
      const counts = ctx.app().categories(options);
      ctx.ok(counts, () => formatCategories(counts, ctx.c));
    });

  const shortlist = program
    .command('shortlist')
    .alias('sl')
    .description('candidate lists shared with your coding agent: see what it proposed or chose, and pick');

  shortlist
    .command('list', { isDefault: true })
    .description('recent shortlists, newest first')
    .addOption(new Option('-s, --status <status>', 'only this status (repeatable)').choices(['pending', 'picked', 'rejected']).argParser((v: string, prev: string[] = []) => [...prev, v]))
    .option('--agent', 'only choices the agent made on its own')
    .option('--proposals', 'only options proposed to you and your own shortlists')
    .option('-n, --limit <n>', 'number of shortlists (1-200)', parseIntOption('limit', 1, 200), 20)
    .action((opts, command: Command) => {
      const ctx = ctxFor(command);
      const origin: ShortlistOrigin[] = [...(opts.agent ? (['agent-choice'] as const) : []), ...(opts.proposals ? (['proposal', 'user'] as const) : [])];
      const list = ctx.app().shortlists.list({ status: opts.status as ShortlistStatus[] | undefined, origin, limit: opts.limit });
      ctx.ok(list, () => formatShortlistList(list, ctx.c));
    });

  shortlist
    .command('show')
    .description('show the options on a shortlist')
    .argument('<id>', 'shortlist number')
    .action((id: string, _opts, command: Command) => {
      const ctx = ctxFor(command);
      const data = ctx.app().shortlists.get(id);
      ctx.ok(data, () => formatShortlist(data, ctx.c));
    });

  shortlist
    .command('pick')
    .description('pick an option by number, or any component by id (it is added to the shortlist)')
    .argument('<id>', 'shortlist number')
    .argument('<choice>', 'option number or component id')
    .option('--note <text>', 'a note for the agent, e.g. what to change')
    .action((id: string, choice: string, opts, command: Command) => {
      const ctx = ctxFor(command);
      const data = ctx.app().shortlists.pick(id, choice, { note: opts.note });
      ctx.ok(data, () => formatShortlist(data, ctx.c));
    });

  shortlist
    .command('reject')
    .description('reject every option; the agent reads your note and waits for you')
    .argument('<id>', 'shortlist number')
    .option('--note <text>', 'what you want instead')
    .action((id: string, opts, command: Command) => {
      const ctx = ctxFor(command);
      const data = ctx.app().shortlists.reject(id, { note: opts.note });
      ctx.ok(data, () => formatShortlist(data, ctx.c));
    });

  shortlist
    .command('new')
    .description('make your own shortlist, for example to hand an agent the components you chose')
    .argument('<task>', 'what the components are for')
    .argument('<ids...>', 'component ids (up to 8)')
    .option('--agent <name>', 'propose the options as this coding agent, for agents without MCP; the shortlist waits for your pick')
    .action((task: string, ids: string[], opts: { agent?: string }, command: Command) => {
      const ctx = ctxFor(command);
      const options = ids.map((id) => ({ id }));
      const data = opts.agent
        ? ctx.app().shortlists.create({ task, createdBy: 'agent', origin: 'proposal', agent: opts.agent, project: io.env.MOTIF_CWD ?? io.cwd, options })
        : ctx.app().shortlists.create({ task, createdBy: 'user', origin: 'user', options });
      ctx.ok(data, () => formatShortlist(data, ctx.c));
    });

  shortlist
    .command('remove')
    .alias('rm')
    .description('delete a shortlist')
    .argument('<id>', 'shortlist number')
    .action((id: string, _opts, command: Command) => {
      const ctx = ctxFor(command);
      const data = ctx.app().shortlists.remove(id);
      ctx.ok(data, () => `Deleted shortlist #${data.id}`);
    });

  const fav = program
    .command('fav')
    .aliases(['favourites', 'favorites'])
    .description('components you starred; agents see them as `favourite` in search results');

  fav
    .command('list', { isDefault: true })
    .description('your favourites, newest first')
    .action((_opts, command: Command) => {
      const ctx = ctxFor(command);
      const list = ctx.app().favourites.list();
      ctx.ok(list, () => formatFavourites(list, ctx.c));
    });

  fav
    .command('add')
    .description('star a component; starring it again with --note replaces the note')
    .argument('<id>', 'component id')
    .option('--note <text>', 'a note for yourself and your agent, e.g. "use on pricing pages"')
    .action((id: string, opts, command: Command) => {
      const ctx = ctxFor(command);
      const data = ctx.app().favourites.add(id, { note: opts.note });
      ctx.ok(data, () => `★ ${data.name}  ${ctx.c.cyan(data.componentId)}${data.note ? `  ${ctx.c.dim(data.note)}` : ''}`);
    });

  fav
    .command('remove')
    .alias('rm')
    .description('unstar a component')
    .argument('<id>', 'component id')
    .action((id: string, _opts, command: Command) => {
      const ctx = ctxFor(command);
      const data = ctx.app().favourites.remove(id);
      ctx.ok(data, () => `Removed ${data.componentId} from favourites`);
    });

  const demo = program
    .command('demo')
    .description('demo pages: where a component runs, for Open Demo in the Raycast extension');

  demo
    .command('show', { isDefault: true })
    .description("show a component's demo page and where it comes from")
    .argument('<id>', 'component id')
    .action((id: string, _opts, command: Command) => {
      const ctx = ctxFor(command);
      const app = ctx.app();
      const component = app.getComponent(id);
      const page = app.demoPage(component);
      ctx.ok({ componentId: component.id, demo: page }, () =>
        page
          ? `${page.url}\n${ctx.c.dim(DEMO_BASIS[page.basis])}`
          : `No demo page known for ${component.id}.\n${ctx.c.dim(`Set one with \`motif demo set ${component.id} <url>\`, or add a rule for ${component.sourceId} with \`motif demo add-rule\`.`)}`,
      );
    });

  demo
    .command('set')
    .description('set the demo page of one component; it takes precedence over rules')
    .argument('<id>', 'component id')
    .argument('<url>', 'https URL (or http on localhost)')
    .action((id: string, url: string, _opts, command: Command) => {
      const ctx = ctxFor(command);
      const app = ctx.app();
      const component = app.getComponent(id);
      app.demos.setUrl(component.id, url);
      const page = app.demoPage(component);
      ctx.ok({ componentId: component.id, demo: page }, () => `${component.id} → ${page?.url}`);
    });

  demo
    .command('unset')
    .description('remove the demo page set for one component; rules apply again')
    .argument('<id>', 'component id')
    .action((id: string, _opts, command: Command) => {
      const ctx = ctxFor(command);
      const app = ctx.app();
      const component = app.getComponent(id);
      const removed = app.demos.clearUrl(component.id);
      ctx.ok({ componentId: component.id, removed }, () => (removed ? `Removed the demo page set for ${component.id}` : `${component.id} had no demo page set`));
    });

  demo
    .command('rules')
    .description('list demo rules: yours, then those built into motif')
    .argument('[source]', 'source id')
    .action((sourceId: string | undefined, _opts, command: Command) => {
      const ctx = ctxFor(command);
      const app = ctx.app();
      const sources = sourceId ? [app.store.requireSource(sourceId)] : app.store.listSources();
      const data = sources.map((source) => ({ sourceId: source.id, rules: app.demos.rules(source.id), presets: presetRules(source) }));
      ctx.ok(data, () => formatDemoRules(data, ctx.c));
    });

  demo
    .command('add-rule')
    .description('add a URL pattern for a source; your rules are tried before built-in ones, in order')
    .argument('<source>', 'source id')
    .argument('<url>', 'URL template with {slug}, {name} or {path:N}, e.g. https://example.com/docs/{slug}')
    .option('--match <glob>', "only components whose main file matches, e.g. 'src/components/*/*.tsx'")
    .action((sourceId: string, url: string, opts, command: Command) => {
      const ctx = ctxFor(command);
      const rule = ctx.app().demos.addRule(sourceId, { url, match: opts.match ?? null });
      ctx.ok(rule, () => `Added rule ${rule.position} for ${rule.sourceId}: ${rule.url}`);
    });

  demo
    .command('remove-rule')
    .description('remove one of your rules (see `motif demo rules`)')
    .argument('<source>', 'source id')
    .argument('<position>', 'rule number', parseIntOption('position', 1, 100000))
    .action((sourceId: string, position: number, _opts, command: Command) => {
      const ctx = ctxFor(command);
      ctx.app().demos.removeRule(sourceId, position);
      ctx.ok({ sourceId, position }, () => `Removed rule ${position} for ${sourceId}`);
    });

  program
    .command('clips')
    .description('make preview clips from the videos libraries ship, and posters for grids (needs ffmpeg)')
    .argument('[sources...]', 'source ids (all sources when none are given)')
    .option('--force', 'also replace clips that already exist')
    .option('--dry-run', 'list what would be made without converting')
    .action(async (sources: string[], opts, command: Command) => {
      const ctx = ctxFor(command);
      const app = ctx.app();
      const force = Boolean(opts.force);
      if (opts.dryRun) {
        const queue = app.shippedClipQueue({ sources, force });
        const plan = { shipped: { targets: queue.targets.map(({ componentId, video }) => ({ componentId, video })), skipped: queue.skipped, withoutVideo: queue.withoutVideo } };
        ctx.ok(plan, () => formatClipPlan(queue, ctx.c));
        return;
      }

      // One run at a time converts; a second run leaves its sources for the first.
      const lockFile = path.join(app.paths.home, 'clips.lock');
      const pendingFile = path.join(app.paths.home, 'clips.pending');
      const lock = acquireLock(lockFile);
      if (!lock) {
        queuePending(pendingFile, sources);
        const pid = lockHolder(lockFile);
        ctx.ok({ queued: true, pid }, () => `Another motif clips run (pid ${pid ?? '?'}) is making clips; it will do ${sources.length ? sources.join(', ') : 'all sources'} next.`);
        return;
      }
      const shipped = { made: [] as ClipOutcome[], failed: [] as ClipOutcome[], skipped: 0, withoutVideo: 0 };
      const lines: string[] = [];
      let posters = { made: 0, failed: 0 };
      try {
        let batch: string[] | null = sources;
        while (batch) {
          const queue = app.shippedClipQueue({ sources: batch, force });
          shipped.skipped += queue.skipped;
          shipped.withoutVideo += queue.withoutVideo;
          if (queue.targets.length) {
            const outcomes = await app.importShippedClips(queue.targets, (done, total) => {
              if (done % 25 === 0 || done === total) ctx.progress(`[${done}/${total}] converted`);
            });
            for (const o of outcomes) (o.ok ? shipped.made : shipped.failed).push(o);
            lines.push(formatClipOutcomes(outcomes, queue, ctx.c));
          }
          batch = takePending(pendingFile);
        }
        // Clips made before posters existed get one here.
        posters = await app.makePosters((done, total) => {
          if (done % 50 === 0 || done === total) ctx.progress(`[${done}/${total}] posters`);
        }).catch((error) => {
          if (toMotifError(error).code !== 'MISSING_TOOL') throw error;
          return { made: 0, failed: 0 };
        });
        if (posters.made || posters.failed) lines.push(`Made ${posters.made} posters${posters.failed ? ctx.c.yellow(`, ${posters.failed} failed`) : ''}.`);
      } finally {
        lock.release();
      }
      const total = shipped.made.length + shipped.failed.length;
      ctx.ok({ shipped, posters }, () => (lines.length ? lines.join('\n\n') : `Nothing to make. ${shipped.withoutVideo ? 'Components without a clip have no video in their repository.' : 'Every component has a clip.'}`));
      const failed = shipped.failed.length;
      if (failed) state.exitCode = failed < total ? ExitCode.Partial : ExitCode.General;
    });

  program
    .command('embed')
    .description('build the vectors semantic search uses (runs after add and update; the first run downloads a 34 MB model)')
    .action(async (_opts, command: Command) => {
      const ctx = ctxFor(command);
      const summary = await ctx.app().syncEmbeddings((done, total) => {
        if (done === total || done % 1024 === 0) ctx.progress(`[${done}/${total}] embedded`);
      });
      if (!summary) {
        throw new MotifError('MISSING_TOOL', 'Semantic search is off.', {
          hint: 'It needs the optional dependency @huggingface/transformers (`npm install -g @huggingface/transformers` next to motif), and MOTIF_SEMANTIC must not be "off".',
        });
      }
      ctx.ok(summary, () => `${summary.embedded ? `Embedded ${summary.embedded} components. ` : 'Every component has a vector. '}${summary.total} vectors from ${summary.model}.`);
    });

  program
    .command('gallery')
    .description('browse and preview the components of your libraries live in the browser (local server on 127.0.0.1)')
    .argument('[id]', 'open this component')
    .option('--port <n>', 'port to listen on (default: any free port)', parseIntOption('port', 1, 65535))
    .option('--no-open', 'do not open the browser')
    .option('--detach', 'run the server in the background and return (stops after 30 idle minutes)')
    .addOption(new Option('--serve', 'run the server in this process (used by --detach)').hideHelp())
    .action(async (id: string | undefined, opts: { port?: number; open: boolean; detach?: boolean; serve?: boolean }, command: Command) => {
      const ctx = ctxFor(command);
      const { runningGallery, serveGallery, spawnGallery, openInBrowser, pageUrl, IDLE_MS } = await import('../gallery/launch.js');
      const motif = ctx.app();
      if (id) motif.getComponent(id);
      const home = motif.info().home;
      recordEngine(home);
      if (opts.serve) {
        await serveGallery(motif, { port: opts.port, idleMs: IDLE_MS });
        return;
      }
      const running = await runningGallery(home);
      if (running || opts.detach) {
        const state = running ?? (await spawnGallery(home, opts.port));
        const page = pageUrl(state, id);
        if (opts.open) await openInBrowser(page);
        ctx.ok({ url: state.url, page, port: state.port, pid: state.pid, reused: Boolean(running) }, () => `Gallery: ${page}`);
        return;
      }
      await serveGallery(motif, {
        port: opts.port,
        onListening: (state) => {
          const page = pageUrl(state, id);
          ctx.ok({ url: state.url, page, port: state.port, pid: state.pid, reused: false }, () => `Gallery: ${page}\nPress Ctrl+C to stop.`);
          if (opts.open) openInBrowser(page).catch((error: Error) => ctx.progress(error.message));
        },
      });
    });

  program
    .command('render')
    .description('render a component as a standalone HTML page (what the gallery shows)')
    .argument('<id>', 'component id')
    .option('--entry <n>', 'which demo or file to render (see --list)', parseIntOption('entry', 0, 100), 0)
    .option('--list', 'list the files that can be rendered')
    .option('-o, --out <file>', 'write the page to this file instead of stdout')
    .option('--force', 'rebuild even when a cached page exists')
    .action(async (id: string, opts: { entry: number; list?: boolean; out?: string; force?: boolean }, command: Command) => {
      const ctx = ctxFor(command);
      if (opts.list) {
        const entries = ctx.app().renderEntries(id);
        ctx.ok(entries, () => (entries.length ? entries.map((e) => `${e.index}  ${e.label}  ${ctx.c.dim(e.path)}`).join('\n') : 'Nothing to render: the gallery renders React components with a file on disk.'));
        return;
      }
      const result = await ctx.app().render(id, { entry: opts.entry, force: opts.force });
      if (opts.out) {
        const out = path.resolve(io.cwd, opts.out);
        if (!out.endsWith('.html')) throw new MotifError('USAGE', 'The output file must end in .html.');
        const { writeFileSync } = await import('node:fs');
        writeFileSync(out, result.html);
      }
      const summary = { entry: result.entry, cached: result.cached, bytes: result.html.length, packages: result.packages, notes: result.notes, out: opts.out ? path.resolve(io.cwd, opts.out) : null };
      if (!opts.out && !ctx.json) {
        io.stdout(result.html);
        return;
      }
      ctx.ok(summary, () => [`Rendered ${result.entry.label} (${(result.html.length / 1024).toFixed(0)} KB${result.cached ? ', cached' : ''}) to ${summary.out}`, ...result.notes.map((n) => ctx.c.dim(n))].join('\n'));
    });

  program
    .command('setup')
    .description('add the MCP server and the skill to a coding agent, for all your projects')
    .addArgument(new Argument('<client>', 'coding agent').choices(['claude-code', 'codex', 'cursor', 'opencode']))
    .option('--dry-run', 'show what would change and stop')
    .option('--undo', 'remove what an earlier run added')
    .option('--force', 'also replace, or remove, an entry or a skill that motif did not add')
    .action(async (client: ClientId, opts: { dryRun?: boolean; undo?: boolean; force?: boolean }, command: Command) => {
      const ctx = ctxFor(command);
      const [{ setup }, { formatSetup }, { resolvePaths }] = await Promise.all([import('./setup/index.js'), import('./setup/format.js'), import('../core/config.js')]);
      const { home } = resolvePaths(ctx.opts.home, io.env);
      const result = await setup(client, {
        ...opts,
        env: io.env,
        home,
        // The Mac app always passes --home, so compare the folders.
        customHome: home !== resolvePaths(undefined, { ...io.env, MOTIF_HOME: undefined }).home,
        onPlan: (plan) => {
          if (!plan.dryRun && plan.changes.some((change) => change.steps.length)) ctx.progress(formatSetup(plan, ctx.c, 'plan'));
        },
      });
      ctx.ok(result, () => formatSetup(result, ctx.c, result.dryRun ? 'plan' : 'done'));
      if (result.changes.some((change) => change.action === 'kept')) state.exitCode = ExitCode.Partial;
    });

  program
    .command('mcp')
    .description('run the MCP server on stdio (for Claude Code, Codex, OpenCode and other MCP clients)')
    .option('--no-record', 'do not record the components the agent reads as its choices')
    .action(async (opts, command: Command) => {
      const ctx = ctxFor(command);
      const { runMcpServer } = await import('../mcp/server.js');
      await runMcpServer(ctx.app(), { recordChoices: opts.record !== false, project: io.env.MOTIF_CWD ?? io.cwd });
    });

  return program;
}

/**
 * Run the CLI in-process. Returns the exit code instead of exiting, so tests
 * and embedders can call it directly.
 */
export async function runCli(argv: string[], io: CliIO): Promise<number> {
  const state: { exitCode: number; ctx: CliContext | null } = { exitCode: ExitCode.Ok, ctx: null };
  const program = buildProgram(io, state);
  const wantsJson = argv.includes('--json');
  try {
    await program.parseAsync(argv, { from: 'user' });
    return state.exitCode;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.code === 'commander.helpDisplayed' || error.code === 'commander.version' || error.code === 'commander.help') return ExitCode.Ok;
      if (wantsJson) io.stdout(`${JSON.stringify({ ok: false, error: { code: 'USAGE', message: error.message.replace(/^error: /, '') } }, null, 2)}\n`);
      return error.exitCode === 0 ? ExitCode.Ok : ExitCode.Usage;
    }
    const err = toMotifError(error);
    if (wantsJson) {
      io.stdout(`${JSON.stringify({ ok: false, error: { code: err.code, message: err.message, ...(err.hint ? { hint: err.hint } : {}) } }, null, 2)}\n`);
    } else {
      const c = colors(io.isTTY && !io.env.NO_COLOR && !argv.includes('--no-color'));
      io.stderr(`${c.red('error')} ${err.message}\n`);
      if (err.hint) io.stderr(`${c.dim(err.hint)}\n`);
      if (err.code === 'INTERNAL' && io.env.MOTIF_DEBUG && error instanceof Error) io.stderr(`${error.stack}\n`);
    }
    return err instanceof MotifError ? err.exitCode : ExitCode.General;
  } finally {
    state.ctx?.close();
  }
}
