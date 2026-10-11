import fs from 'node:fs';
import path from 'node:path';
import { MotifError, toMotifError } from '../shared/errors.js';
import type {
  ComponentFile,
  ComponentRecord,
  DetectionStrategy,
  LicenseInfo,
  SearchFilters,
  SearchResponse,
  Source,
  SourceOptions,
  SourceType,
  StoredComponent,
} from '../shared/types.js';
import { DEFAULT_LIMITS, resolvePaths, type AppPaths, type Limits } from './config.js';
import { isWithin, tryResolveInside } from './analysis/fs-safe.js';
import { isPermissive } from './analysis/license.js';
import { indexSource, scanRootOf, type IndexStats } from './indexer/indexer.js';
import { COPY_KEY_SQL, SearchEngine, copyKey, type SearchOptions } from './search/engine.js';
import { MODEL, embeddingText, fromBlob, openLocalEmbedder, semanticEnabled, textHash, toBlob, type Embedder } from './search/embeddings.js';
import { Previews } from './previews.js';
import { IndexCache } from './storage/index-cache.js';
import { deleteRendered, entriesOf, renderComponent, type RenderEntry, type RenderResult } from './render/index.js';
import { Shortlists } from './shortlists.js';
import { Favourites } from './favourites.js';
import type { DirectoryLibrary } from './sources/directory.js';
import { CATALOG, dyeOf, knownLibrary, sourceFilters, type CatalogEntry } from './catalog.js';
import type { Dye } from './dyes.js';
import { Demos, repositoryOf, type DemoPage } from './demos.js';
import { FFMPEG_HINT, encodeClip, findTool, makePoster, type ClipInput } from './clips.js';
import { hasShippedClips, shippedVideo } from './shipped-clips.js';
import { SCHEMA_VERSION, schemaVersion } from './storage/database.js';
import { Store } from './storage/store.js';
import { assertSafeRef, assertSafeSubdir, isValidSourceId, resolveOrigin, uniqueSourceId } from './sources/origin.js';
import { providerFor, type ProviderContext } from './sources/providers.js';

export interface ClipTarget {
  componentId: string;
  /** The video's path in the repository. */
  video: string;
  input: ClipInput;
}

export interface ClipQueue {
  targets: ClipTarget[];
  /** Copy groups that already have a clip. */
  skipped: number;
  /** Copy groups the library ships no video for. */
  withoutVideo: number;
}

export type ClipOutcome =
  | { ok: true; componentId: string; video: string; file: string; bytes: number }
  | { ok: false; componentId: string; video: string; error: { code: string; message: string } };

/** Component counts with copies counted once. */
export interface CategoryCounts {
  sources: { id: string; name: string; dye: Dye; count: number }[];
  categories: { sourceId: string; category: string; count: number }[];
  /** Every framework in the index, largest first. The `framework` option does not narrow this. */
  frameworks: { framework: string; count: number }[];
}

/** Clips made from a library's own videos after `add` or `update`. */
export interface ClipSummary {
  made: number;
  failed: number;
}

export interface AddSourceInput {
  type?: SourceType;
  /** Source id. Defaults to a slug of the repository, host or folder name. */
  name?: string;
  ref?: string;
  subdir?: string;
  exclude?: string[];
  include?: string[];
  strategy?: DetectionStrategy;
  /** Register and download only; skip indexing. */
  noIndex?: boolean;
  /** Make clips from preview videos the library ships. Default true. */
  clips?: boolean;
  cwd?: string;
}

export interface AddSourceResult {
  source: Source;
  detectedBy: string;
  index: IndexStats | null;
  clips?: ClipSummary;
  warnings: string[];
}

export interface SourceListing extends Source {
  /** The library's colour in every front end. */
  dye: Dye;
}

export interface DirectoryListing extends DirectoryLibrary {
  installed: boolean;
}

export interface CatalogListing extends CatalogEntry {
  installed: { sourceId: string; components: number } | null;
}

export interface UpdateResult {
  sourceId: string;
  ok: boolean;
  changed?: boolean;
  revision?: string | null;
  index?: IndexStats;
  clips?: ClipSummary;
  warnings: string[];
  error?: { code: string; message: string; hint?: string };
}

export interface SourceFileContent {
  path: string;
  label?: string;
  role: ComponentFile['role'];
  size: number;
  truncated: boolean;
  content: string | null;
  /** Why content is null, if it is. */
  unavailable?: string;
  license?: string;
  upstreamUrl?: string;
}

export interface ComponentSource {
  id: string;
  library: string;
  license: LicenseInfo | null;
  licenseGuidance: string;
  variant: string | null;
  files: SourceFileContent[];
  /** Files of the component that were not returned (use `all` or `file`). */
  omitted: { path: string; role: string; label?: string }[];
  notice: string;
}

export interface MotifOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  limits?: Partial<Limits>;
  /** Embedder for semantic search. Defaults to the local model (null turns semantic search off). */
  embedder?: Embedder | null;
}

export interface EmbeddingSummary {
  model: string;
  /** Components whose vector was computed in this run. */
  embedded: number;
  /** Components with a vector after the run. */
  total: number;
}

/** Recent query vectors kept. */
const QUERY_VECTOR_CACHE = 500;

/** Short reuse guidance for a licence. It describes the licence; it is not legal advice. */
export function licenseGuidance(license: LicenseInfo | null): string {
  if (!license || (license.spdx == null && !license.restrictions?.length && license.basis === 'none')) {
    return 'Licence unknown. Treat the code as all rights reserved: do not copy it without permission from the author.';
  }
  if (license.restrictions?.length) {
    return `${license.name}: the licence adds restrictions (${license.restrictions.join('; ')}). Read ${license.path ?? 'the licence'} before reuse.`;
  }
  const where = license.path ? ` (${license.path})` : license.basis === 'package-json' ? ' (package.json)' : '';
  const weak = license.confidence === 'low' ? ' Detected from a weak signal; confirm it in the repository.' : '';
  if (isPermissive(license)) {
    const apache = license.spdx === 'Apache-2.0' ? ' and the NOTICE file, if any' : '';
    return `${license.spdx}${where}: permissive. Keep the copyright and licence notice${apache} when you copy code.${weak}`;
  }
  return `${license.spdx ?? license.name}${where}: check the licence terms before reuse.${weak}`;
}

/**
 * Application core shared by the CLI and the MCP server. It owns the store,
 * source providers, indexer and search engine. All public methods return
 * plain data that both front ends serialise.
 */
export class Motif {
  readonly paths: AppPaths;
  readonly limits: Limits;
  readonly store: Store;
  /** Candidate lists shared between the user and coding agents. */
  readonly shortlists: Shortlists;
  /** Preview clips and thumbnails. */
  readonly previews: Previews;
  /** Components the user starred. */
  readonly favourites: Favourites;
  /** Demo page URLs: built-in rules, your rules and per-component URLs. */
  readonly demos: Demos;
  private readonly engine: SearchEngine;
  private readonly env: NodeJS.ProcessEnv;
  private readonly embedderOption: Embedder | null | undefined;
  private localEmbedder: Promise<Embedder | null> | null = null;
  private warmUp: Promise<void> | null = null;
  private modelLoaded = false;
  /** Vectors of recent searches as you type, so going back a letter or loading a page does not run the model. */
  private readonly typedVectors = new Map<string, Float32Array>();
  private readonly demoPages: IndexCache<string, DemoPage | null>;
  private readonly categoryCounts: IndexCache<string, CategoryCounts>;
  private readonly modelHasVectors: IndexCache<string, boolean>;

  private constructor(paths: AppPaths, limits: Limits, store: Store, env: NodeJS.ProcessEnv, embedder?: Embedder | null) {
    this.paths = paths;
    this.env = env;
    this.embedderOption = embedder;
    this.limits = limits;
    this.store = store;
    this.engine = new SearchEngine(store);
    this.previews = new Previews(paths.previewsDir, paths.thumbnailsDir);
    this.shortlists = new Shortlists(store, (ref) => this.getComponent(ref), () => this.previews.lookup());
    this.favourites = new Favourites(store, (ref) => this.getComponent(ref), () => this.previews.lookup());
    this.demos = new Demos(store);
    this.demoPages = new IndexCache(store);
    this.categoryCounts = new IndexCache(store);
    this.modelHasVectors = new IndexCache(store);
  }

  static open(options: MotifOptions = {}): Motif {
    const paths = resolvePaths(options.home, options.env ?? process.env);
    fs.mkdirSync(paths.sourcesDir, { recursive: true });
    const store = Store.open(paths.database);
    return new Motif(paths, { ...DEFAULT_LIMITS, ...options.limits }, store, options.env ?? process.env, options.embedder);
  }

  close(): void {
    this.store.close();
  }

  private get ctx(): ProviderContext {
    return { limits: this.limits, sourcesDir: this.paths.sourcesDir };
  }

  info() {
    const dbSize = fs.existsSync(this.paths.database) ? fs.statSync(this.paths.database).size : 0;
    return {
      home: this.paths.home,
      database: this.paths.database,
      sourcesDir: this.paths.sourcesDir,
      previewsDir: this.paths.previewsDir,
      schemaVersion: schemaVersion(this.store.db),
      latestSchemaVersion: SCHEMA_VERSION,
      sources: this.store.listSources().length,
      components: this.store.countComponents(),
      databaseBytes: dbSize,
    };
  }

  // ---------------------------------------------------------------- sources

  listSources(): SourceListing[] {
    return this.store.listSources().map((source) => ({ ...source, dye: dyeOf(source) }));
  }

  getSource(id: string): Source {
    return this.store.requireSource(id);
  }

  async addSource(input: string, options: AddSourceInput = {}): Promise<AddSourceResult> {
    const spec = resolveOrigin(input, { type: options.type, cwd: options.cwd });
    const existing = this.store.findSourceByOrigin(spec.origin);
    if (existing) {
      throw new MotifError('ALREADY_EXISTS', `This source is already registered as "${existing.id}".`, {
        hint: `Run \`motif update ${existing.id}\` to refresh it.`,
      });
    }
    // A catalog library brings its file filters, unless you narrow the source yourself.
    const known = spec.type === 'git' ? knownLibrary(spec.origin) : undefined;
    const { include, exclude } = sourceFilters(known, { include: options.include, exclude: options.exclude, subdir: options.subdir ?? spec.subdir });
    const taken = new Set(this.store.listSources().map((s) => s.id));
    let id: string;
    if (options.name) {
      if (!isValidSourceId(options.name)) {
        throw new MotifError('USAGE', `Invalid source id "${options.name}".`, { hint: 'Use lowercase letters, digits and dashes (max 64).' });
      }
      if (taken.has(options.name)) throw new MotifError('ALREADY_EXISTS', `A source with id "${options.name}" already exists.`);
      id = options.name;
    } else {
      id = uniqueSourceId(known?.id ?? spec.suggestedId, taken);
    }

    const sourceOptions: SourceOptions = {};
    const ref = options.ref ?? spec.ref;
    if (ref) {
      if (spec.type !== 'git') throw new MotifError('USAGE', '--ref only applies to git sources.');
      sourceOptions.ref = assertSafeRef(ref);
    }
    const subdir = options.subdir ?? spec.subdir;
    if (subdir) sourceOptions.subdir = assertSafeSubdir(subdir) || undefined;
    if (exclude?.length) sourceOptions.exclude = exclude;
    if (include?.length) sourceOptions.include = include;
    if (options.strategy && options.strategy !== 'auto') sourceOptions.strategy = options.strategy;

    const provider = providerFor(spec.type);
    const now = new Date().toISOString();
    const source: Source = {
      id,
      type: spec.type,
      origin: spec.origin,
      name: options.name ?? spec.displayName,
      location: provider.locationFor(id, spec.origin, this.ctx),
      options: sourceOptions,
      revision: null,
      status: 'fetching',
      statusMessage: null,
      license: null,
      componentCount: 0,
      addedAt: now,
      fetchedAt: null,
      indexedAt: null,
      indexFingerprint: null,
    };
    if (provider.ownsFiles && fs.existsSync(source.location)) {
      throw new MotifError('ALREADY_EXISTS', `Directory ${source.location} already exists.`, { hint: 'Pass a different --name.' });
    }
    this.store.insertSource(source);

    let outcome;
    try {
      outcome = await provider.fetch(source, this.ctx);
    } catch (error) {
      // A failed first download leaves nothing behind.
      this.store.deleteSource(id);
      if (provider.ownsFiles) this.removeOwnedDirectory(source.location);
      throw error;
    }
    const patch: Partial<Source> = { revision: outcome.revision, fetchedAt: new Date().toISOString(), status: 'pending' };
    if (spec.type === 'registry' && outcome.reportedName && !options.name) patch.name = outcome.reportedName;
    this.store.updateSource(id, patch);

    let index: IndexStats | null = null;
    const warnings = [...outcome.warnings];
    let clips: ClipSummary | undefined;
    if (!options.noIndex) {
      index = this.indexOne(id, { force: true });
      if (options.clips !== false) clips = await this.clipsAfterIndex(id, warnings);
      await this.embeddingsAfterIndex(warnings);
    }
    return { source: this.store.requireSource(id), detectedBy: spec.detectedBy, index, ...(clips ? { clips } : {}), warnings };
  }

  removeSource(id: string): { id: string; removedComponents: number; deletedFiles: string | null } {
    const source = this.store.requireSource(id);
    const componentIds = this.store.listComponentRows(id).map((row) => row.id);
    this.store.deleteSource(id);
    this.previews.deleteThumbnails(componentIds);
    deleteRendered(this.paths.rendersDir, id, componentIds);
    const provider = providerFor(source.type);
    let deleted: string | null = null;
    if (provider.ownsFiles && this.removeOwnedDirectory(source.location)) deleted = source.location;
    return { id, removedComponents: componentIds.length, deletedFiles: deleted };
  }

  /** Delete a directory only if it lives inside motif's own sources directory. */
  private removeOwnedDirectory(location: string): boolean {
    const resolved = path.resolve(location);
    if (!isWithin(this.paths.sourcesDir, resolved) || resolved === path.resolve(this.paths.sourcesDir)) return false;
    if (!fs.existsSync(resolved)) return false;
    fs.rmSync(resolved, { recursive: true, force: true });
    return true;
  }

  indexOne(id: string, options: { force?: boolean } = {}): IndexStats {
    const source = this.store.requireSource(id);
    this.store.updateSource(id, { status: 'indexing' });
    try {
      const { stats, touched } = indexSource(this.store, source, { limits: this.limits, upstream: providerFor(source.type).upstream(source) }, options);
      this.previews.deleteThumbnails(touched);
      return stats;
    } catch (error) {
      const err = toMotifError(error);
      this.store.updateSource(id, { status: 'error', statusMessage: err.message });
      throw err;
    } finally {
      const after = this.store.getSource(id);
      if (after?.status === 'indexing') this.store.updateSource(id, { status: after.indexedAt ? 'ready' : 'pending' });
    }
  }

  /** Index several sources. Errors are collected per source instead of stopping the run. */
  indexMany(ids: string[] | 'all', options: { force?: boolean } = {}): UpdateResult[] {
    const targets = ids === 'all' ? this.store.listSources().map((s) => s.id) : ids;
    return targets.map((id) => {
      try {
        const index = this.indexOne(id, options);
        return { sourceId: id, ok: true, index, warnings: index.warnings };
      } catch (error) {
        const err = toMotifError(error);
        return { sourceId: id, ok: false, warnings: [], error: { code: err.code, message: err.message, hint: err.hint } };
      }
    });
  }

  async updateOne(id: string, options: { force?: boolean; clips?: boolean } = {}): Promise<UpdateResult> {
    const source = this.store.requireSource(id);
    const provider = providerFor(source.type);
    this.store.updateSource(id, { status: 'fetching' });
    let outcome;
    try {
      outcome = await provider.update(source, this.ctx);
    } catch (error) {
      const err = toMotifError(error);
      this.store.updateSource(id, { status: source.indexedAt ? 'ready' : 'error', statusMessage: `Update failed: ${err.message}` });
      throw err;
    }
    const patch: Partial<Source> = { revision: outcome.revision, fetchedAt: new Date().toISOString(), status: 'pending' };
    if (source.type === 'registry' && outcome.reportedName) patch.name = outcome.reportedName;
    this.store.updateSource(id, patch);
    const index = this.indexOne(id, options);
    const warnings = [...outcome.warnings, ...index.warnings];
    const clips = options.clips === false ? undefined : await this.clipsAfterIndex(id, warnings);
    await this.embeddingsAfterIndex(warnings);
    return { sourceId: id, ok: true, changed: outcome.changed, revision: outcome.revision, index, ...(clips ? { clips } : {}), warnings };
  }

  async updateMany(ids: string[] | 'all', options: { force?: boolean; clips?: boolean } = {}): Promise<UpdateResult[]> {
    const targets = ids === 'all' ? this.store.listSources().map((s) => s.id) : ids;
    const results: UpdateResult[] = [];
    for (const id of targets) {
      try {
        results.push(await this.updateOne(id, options));
      } catch (error) {
        const err = toMotifError(error);
        results.push({ sourceId: id, ok: false, warnings: [], error: { code: err.code, message: err.message, hint: err.hint } });
      }
    }
    return results;
  }

  // ---------------------------------------------------------------- semantic

  /** The semantic model's name without loading it, or null when semantic search is off. */
  private embeddingModel(): string | null {
    if (this.embedderOption !== undefined) return this.embedderOption?.model ?? null;
    return semanticEnabled(this.env) ? MODEL : null;
  }

  private embedder(): Promise<Embedder | null> {
    if (this.embedderOption !== undefined) return Promise.resolve(this.embedderOption);
    if (!semanticEnabled(this.env)) return Promise.resolve(null);
    return (this.localEmbedder ??= openLocalEmbedder(this.paths.home));
  }

  /**
   * Compute vectors for components that have none or whose text changed, and
   * drop vectors of removed components. Null when semantic search is off or
   * its optional dependency is not installed. The first run downloads the
   * model.
   */
  async syncEmbeddings(onProgress?: (done: number, total: number) => void): Promise<EmbeddingSummary | null> {
    const embedder = await this.embedder();
    if (!embedder) return null;
    const db = this.store.db;
    db.prepare('DELETE FROM embeddings WHERE model != ? OR component_id NOT IN (SELECT id FROM components)').run(embedder.model);
    const known = new Map((db.prepare('SELECT component_id AS id, hash FROM embeddings').all() as { id: string; hash: string }[]).map((r) => [r.id, r.hash]));
    const byHash = new Map<string, { text: string; ids: string[] }>();
    const rows = db.prepare('SELECT id, record FROM components').all() as { id: string; record: string }[];
    for (const row of rows) {
      const text = embeddingText(JSON.parse(row.record) as ComponentRecord);
      const hash = textHash(text);
      if (known.get(row.id) === hash) continue;
      const entry = byHash.get(hash) ?? { text, ids: [] };
      entry.ids.push(row.id);
      byHash.set(hash, entry);
    }
    const work = [...byHash];
    const insert = db.prepare('INSERT OR REPLACE INTO embeddings (component_id, model, hash, vector) VALUES (?, ?, ?, ?)');
    let embedded = 0;
    for (let i = 0; i < work.length; i += 256) {
      const chunk = work.slice(i, i + 256);
      const vectors = await embedder.embed(chunk.map(([, e]) => e.text), 'document');
      this.store.transaction(() => {
        chunk.forEach(([hash, entry], j) => {
          for (const id of entry.ids) insert.run(id, embedder.model, hash, toBlob(vectors[j]!));
          embedded += entry.ids.length;
        });
      });
      onProgress?.(Math.min(i + 256, work.length), work.length);
    }
    const total = Number((db.prepare('SELECT COUNT(*) AS n FROM embeddings').get() as { n: number }).n);
    return { model: embedder.model, embedded, total };
  }

  /** Load the model in the background. A model that fails to load stays unloaded, which leaves keyword search. */
  private startWarmUp(immediate = false): void {
    if (this.warmUp) return;
    const run = () =>
      this.embedder()
        .then((embedder) => embedder?.embed(['warm up'], 'query'))
        .then((vectors) => {
          this.modelLoaded = Boolean(vectors);
        })
        .catch(() => {});
    if (immediate) {
      this.warmUp = run();
      return;
    }
    // Defer briefly so the first browse response flushes before model loading contends with the event loop.
    this.warmUp = new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        run().finally(resolve);
      }, 50);
      timer.unref();
    });
  }

  private rememberTypedVector(text: string, vector: Float32Array): void {
    if (this.typedVectors.has(text)) this.typedVectors.delete(text);
    else if (this.typedVectors.size >= QUERY_VECTOR_CACHE) {
      this.typedVectors.delete(this.typedVectors.keys().next().value!);
    }
    this.typedVectors.set(text, vector);
  }

  /**
   * The query's vector for `search`, or undefined for keyword-only search:
   * semantic search off, no component vectors yet, or the model failed to
   * load. Recent query vectors are cached, so paging does not load the model.
   *
   * With `wait: false`, for search as you type, it never waits for the model
   * to load: until it has, the answer is undefined and loading starts in the
   * background, on an empty query too, so the first word typed is ready for it.
   * `load` waits for that too, for a client that will not ask again.
   */
  async embedQuery(query: string, options: { wait?: boolean; load?: boolean } = {}): Promise<SearchOptions['semantic']> {
    const wait = options.wait ?? true;
    const text = query.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 500);
    const model = this.embeddingModel();
    if (!model || (!text && wait)) return undefined;
    const db = this.store.db;
    const hasVectors = this.modelHasVectors.get(model, () => Boolean(db.prepare('SELECT 1 FROM embeddings WHERE model = ? LIMIT 1').get(model)));
    if (!hasVectors) return undefined;
    if (!wait) this.startWarmUp(Boolean(options.load));
    if (!text) return undefined;
    if (options.load) await this.warmUp;
    const typed = this.typedVectors.get(text);
    if (typed && !wait) return { model, vector: typed };
    const now = new Date().toISOString();
    const cached = db.prepare('SELECT vector FROM query_vectors WHERE model = ? AND query = ?').get(model, text) as { vector: Uint8Array } | undefined;
    if (cached) {
      const vector = fromBlob(cached.vector);
      // Search as you type leaves the database alone: a write tells the macOS app that the index changed.
      if (wait) db.prepare('UPDATE query_vectors SET used_at = ? WHERE model = ? AND query = ?').run(now, model, text);
      else this.rememberTypedVector(text, vector);
      return { model, vector };
    }
    if (!wait && !this.modelLoaded) return undefined;
    let vector: Float32Array | undefined;
    try {
      vector = (await (await this.embedder())?.embed([text], 'query'))?.[0];
    } catch {
      return undefined;
    }
    if (!vector) return undefined;
    // Half-typed words would push real queries out of the cache.
    if (!wait) {
      this.rememberTypedVector(text, vector);
      return { model, vector };
    }
    db.prepare('INSERT OR REPLACE INTO query_vectors (model, query, vector, used_at) VALUES (?, ?, ?, ?)').run(model, text, toBlob(vector), now);
    db.prepare('DELETE FROM query_vectors WHERE rowid NOT IN (SELECT rowid FROM query_vectors ORDER BY used_at DESC LIMIT ?)').run(QUERY_VECTOR_CACHE);
    return { model, vector };
  }

  private async embeddingsAfterIndex(warnings: string[]): Promise<void> {
    try {
      await this.syncEmbeddings();
    } catch (error) {
      warnings.push(`Semantic search vectors were not updated: ${toMotifError(error).message} Run \`motif embed\` to retry.`);
    }
  }

  // ------------------------------------------------------------- components

  search(query: string, filters: SearchFilters = {}, options: SearchOptions = {}): SearchResponse {
    return this.decorate(filters, (extra) => this.engine.search(query, filters, { ...options, ...extra }));
  }

  similar(id: string, filters: SearchFilters = {}, options: SearchOptions = {}): SearchResponse {
    const target = this.getComponent(id);
    return this.decorate(filters, (extra) => this.engine.similar(target, filters, { ...options, ...extra }));
  }

  /**
   * Adds clip paths, favourite flags and demo URLs. A favourite or clipped
   * copy represents its group, and browsing lists favourites and clips first.
   */
  private decorate(filters: SearchFilters, run: (extra: Pick<SearchOptions, 'rank' | 'featured' | 'only'>) => SearchResponse): SearchResponse {
    const { clip: preview, poster } = this.previews.lookup();
    const favourites = this.favourites.ids();
    const demo = this.demos.resolver();
    const clipped = () => (this.store.db.prepare('SELECT id FROM components').all() as { id: string }[]).map((r) => r.id).filter((id) => preview(id));
    const response = run({
      rank: (id) => (favourites.has(id) ? 2 : 0) + (preview(id) ? 1 : 0),
      featured: () => [...favourites, ...clipped()],
      only: filters.hasPreview ? clipped() : undefined,
    });
    for (const result of response.results) {
      result.preview = preview(result.id);
      result.poster = poster(result.id);
      result.favourite = favourites.has(result.id);
      result.demoUrl = this.demoAmong(demo, [result.id, ...result.copies])?.url ?? null;
    }
    return response;
  }

  // ------------------------------------------------------------ demo pages

  /** Where a component runs: its own demo page, or a copy's. */
  demoPage(component: StoredComponent): DemoPage | null {
    return this.demoAmong(this.demos.resolver(), [component.id, ...this.copiesOf(component)]);
  }

  /** A demo URL lookup by component id, for lists: it reads the rules once. Null for components that are gone. */
  demoUrls(): (id: string) => string | null {
    const resolve = this.demos.resolver();
    return (id) => this.demoAmong(resolve, [id])?.url ?? null;
  }

  /** The demo page of the first of these components that has one. */
  private demoAmong(resolve: (component: StoredComponent) => DemoPage | null, ids: string[]): DemoPage | null {
    for (const id of ids) {
      const page = this.demoPages.get(id, () => {
        const component = this.store.getComponent(id);
        return component && resolve(component);
      });
      if (page) return page;
    }
    return null;
  }

  /** Other records in the same source with the same name and framework. */
  copiesOf(component: StoredComponent): string[] {
    const key = copyKey({ sourceId: component.sourceId, framework: component.framework.value, name: component.name });
    const rows = this.store.db.prepare(`SELECT c.id AS id FROM components c WHERE ${COPY_KEY_SQL} = ? AND c.id != ?`).all(key, component.id) as { id: string }[];
    return rows.map((r) => r.id);
  }

  // ---------------------------------------------------------- shipped clips

  /**
   * Plan clips from the videos libraries ship in their repositories, one per
   * copy group. Groups with a clip are skipped unless `force`.
   */
  shippedClipQueue(input: { sources?: string[]; force?: boolean } = {}): ClipQueue {
    const sources = (input.sources?.length ? input.sources.map((id) => this.store.requireSource(id)) : this.store.listSources()).filter(hasShippedClips);
    const { clip } = this.previews.lookup();
    const queue: ClipQueue = { targets: [], skipped: 0, withoutVideo: 0 };
    for (const source of sources) {
      const rows = this.store.db.prepare("SELECT id FROM components WHERE source_id = ? AND coalesce(category, '') != 'icon' ORDER BY id").all(source.id) as { id: string }[];
      const groups = new Map<string, StoredComponent[]>();
      for (const { id } of rows) {
        const component = this.store.getComponent(id);
        if (!component) continue;
        const key = copyKey({ sourceId: component.sourceId, framework: component.framework.value, name: component.name });
        groups.set(key, [...(groups.get(key) ?? []), component]);
      }
      for (const group of groups.values()) {
        if (!input.force && group.some((c) => clip(c.id))) {
          queue.skipped++;
          continue;
        }
        let target: ClipTarget | null = null;
        for (const component of group) {
          const found = shippedVideo(source, component);
          if (found) {
            const { relative, ...clip } = found;
            target = { componentId: component.id, video: relative, input: clip };
            break;
          }
        }
        if (target) queue.targets.push(target);
        else queue.withoutVideo++;
      }
    }
    return queue;
  }

  /** Convert planned videos into clips, four at a time. Throws MISSING_TOOL when ffmpeg is missing. */
  async importShippedClips(targets: ClipTarget[], onProgress?: (done: number, total: number) => void): Promise<ClipOutcome[]> {
    if (targets.length === 0) return [];
    const ffmpeg = findTool('ffmpeg', this.env);
    if (!ffmpeg) throw new MotifError('MISSING_TOOL', 'Making clips needs ffmpeg.', { hint: FFMPEG_HINT });
    fs.mkdirSync(this.paths.previewsDir, { recursive: true });
    const outcomes: ClipOutcome[] = new Array(targets.length);
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < targets.length) {
        const i = next++;
        const target = targets[i]!;
        try {
          const { file, bytes } = await encodeClip(ffmpeg, target.input, this.paths.previewsDir, target.componentId);
          outcomes[i] = { ok: true, componentId: target.componentId, video: target.video, file, bytes };
        } catch (error) {
          const err = toMotifError(error);
          outcomes[i] = { ok: false, componentId: target.componentId, video: target.video, error: { code: err.code, message: err.message } };
        }
        onProgress?.(++done, targets.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));
    return outcomes;
  }

  /**
   * Make posters (one still frame each) for clips that have none, four at a
   * time. Clips made before posters existed need this once. Throws
   * MISSING_TOOL when ffmpeg is missing.
   */
  async makePosters(onProgress?: (done: number, total: number) => void): Promise<{ made: number; failed: number }> {
    const missing = this.previews.withoutPoster();
    if (missing.length === 0) return { made: 0, failed: 0 };
    const ffmpeg = findTool('ffmpeg', this.env);
    if (!ffmpeg) throw new MotifError('MISSING_TOOL', 'Making posters needs ffmpeg.', { hint: FFMPEG_HINT });
    let next = 0;
    let made = 0;
    let done = 0;
    const worker = async () => {
      while (next < missing.length) {
        const { stem, clip } = missing[next++]!;
        if (await makePoster(ffmpeg, clip, this.paths.previewsDir, stem)) made++;
        onProgress?.(++done, missing.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, missing.length) }, worker));
    return { made, failed: missing.length - made };
  }

  /** After indexing, make clips for new components from the library's own videos. Problems become warnings. */
  private async clipsAfterIndex(sourceId: string, warnings: string[]): Promise<ClipSummary | undefined> {
    const source = this.store.requireSource(sourceId);
    if (!hasShippedClips(source)) return undefined;
    const queue = this.shippedClipQueue({ sources: [sourceId] });
    if (queue.targets.length === 0) return undefined;
    if (!findTool('ffmpeg', this.env)) {
      warnings.push(`This library ships preview videos for ${queue.targets.length} components. Install ffmpeg, then run \`motif clips ${sourceId}\`, to use them as clips.`);
      return undefined;
    }
    const outcomes = await this.importShippedClips(queue.targets);
    const failed = outcomes.filter((o) => !o.ok).length;
    if (failed) warnings.push(`${failed} preview videos could not be converted. Run \`motif clips ${sourceId}\` for details.`);
    return { made: outcomes.length - failed, failed };
  }

  /**
   * Look up a component by ID. A bare slug or name is accepted when it
   * matches exactly one component; otherwise the error lists the options.
   */
  getComponent(ref: string): StoredComponent {
    const direct = this.store.getComponent(ref);
    if (direct) return direct;
    const needle = ref.trim().toLowerCase();
    const rows = this.store.db
      .prepare('SELECT id FROM components WHERE slug = ? OR lower(name) = ? ORDER BY confidence DESC, id LIMIT 20')
      .all(needle, needle) as { id: string }[];
    if (rows.length === 1) return this.store.getComponent(rows[0]!.id)!;
    if (rows.length > 1) {
      throw new MotifError('NOT_FOUND', `"${ref}" matches ${rows.length} components.`, {
        hint: `Use a full ID: ${rows.slice(0, 8).map((r) => r.id).join(', ')}`,
      });
    }
    throw new MotifError('NOT_FOUND', `No component with id "${ref}".`, { hint: 'Run `motif search <query>` to find component IDs.' });
  }

  inspect(ref: string) {
    const component = this.getComponent(ref);
    const source = this.store.requireSource(component.sourceId);
    const previews = this.previews.lookup();
    return { component, source, licenseGuidance: licenseGuidance(component.license), preview: previews.clip(component.id), poster: previews.poster(component.id), favourite: this.favourites.has(component.id), demo: this.demoPage(component) };
  }

  /**
   * Read the source of a component. Defaults to the primary source files of
   * the primary variant. Reads are confined to the source directory and
   * capped at `maxBytes` in total. Motif only returns text; it never writes
   * into the caller's project.
   */
  readSource(ref: string, options: { file?: string; all?: boolean; variant?: string; maxBytes?: number } = {}): ComponentSource {
    const component = this.getComponent(ref);
    const source = this.store.requireSource(component.sourceId);
    const root = scanRootOf(source);
    let files = component.files;
    let variant: string | null = null;
    if (options.variant) {
      const match = component.variants.find((v) => v.name === options.variant || v.label === options.variant);
      if (!match) {
        throw new MotifError('NOT_FOUND', `Component ${component.id} has no variant "${options.variant}".`, {
          hint: component.variants.length ? `Variants: ${component.variants.map((v) => v.label).join(', ')}` : 'This component has no variants.',
        });
      }
      files = match.files;
      variant = match.label;
    } else if (component.variants.length) {
      variant = component.variants[0]!.label;
    }
    const pool = options.all ? [...files, ...component.examples] : files;
    let selected: ComponentFile[];
    if (options.file) {
      const wanted = options.file.replaceAll('\\', '/');
      selected = [...files, ...component.examples, ...component.variants.flatMap((v) => v.files)].filter(
        (f) => f.path === wanted || f.label === wanted || f.path.endsWith(`/${wanted}`) || f.label?.endsWith(`/${wanted}`),
      );
      selected = selected.filter((f, i) => selected.findIndex((g) => g.path === f.path && g.label === f.label) === i).slice(0, 1);
      if (selected.length === 0) {
        throw new MotifError('NOT_FOUND', `Component ${component.id} has no file "${options.file}".`, {
          hint: `Files: ${files.slice(0, 12).map((f) => f.label ?? f.path).join(', ')}`,
        });
      }
    } else {
      selected = options.all ? pool : files.filter((f) => f.role === 'source' || f.role === 'style');
      if (selected.length === 0) selected = files.slice(0, 1);
    }
    const maxBytes = Math.max(1000, Math.min(options.maxBytes ?? 200_000, 2_000_000));
    let budget = maxBytes;
    const out: SourceFileContent[] = [];
    const embeddedDocs = new Map<string, unknown>();
    for (const file of selected) {
      const result = this.readComponentFile(root, file, budget, embeddedDocs);
      budget -= result.content?.length ?? 0;
      out.push(result);
    }
    const returned = new Set(selected.map((f) => `${f.path}#${f.label ?? ''}`));
    const omitted = [...files, ...component.examples]
      .filter((f) => !returned.has(`${f.path}#${f.label ?? ''}`))
      .map((f) => ({ path: f.path, role: f.role, label: f.label }));
    return {
      id: component.id,
      library: component.library,
      license: component.license,
      licenseGuidance: licenseGuidance(component.license),
      variant,
      files: out,
      omitted,
      notice: `Source of ${component.name} from ${component.library} at ${source.revision ?? 'local working tree'}. Upstream code, shown for evaluation. Motif has not copied anything into your project. Check the licence before reuse.`,
    };
  }

  /** Files of a component the gallery can render, best first. Empty for components it cannot render. */
  renderEntries(ref: string): RenderEntry[] {
    const component = this.getComponent(ref);
    const source = this.store.requireSource(component.sourceId);
    return entriesOf({ component, source, root: scanRootOf(source), boundary: source.location, cacheDir: this.paths.rendersDir, maxBytes: this.limits.maxFileBytes });
  }

  /**
   * Render a component as a standalone HTML page: its demo (or the component
   * itself) bundled with esbuild, styled with Tailwind compiled from the
   * library's theme, and npm packages loaded from esm.sh. Nothing from the
   * library runs in Node, and nothing is installed. Pages are cached under
   * `<home>/renders` until the source changes.
   */
  render(ref: string, options: { entry?: number; force?: boolean } = {}): Promise<RenderResult> {
    const component = this.getComponent(ref);
    const source = this.store.requireSource(component.sourceId);
    return renderComponent({
      component,
      source,
      root: scanRootOf(source),
      boundary: source.location,
      cacheDir: this.paths.rendersDir,
      entry: options.entry,
      force: options.force,
      maxBytes: this.limits.maxFileBytes,
    });
  }

  private readComponentFile(root: string, file: ComponentFile, budget: number, cache: Map<string, unknown>): SourceFileContent {
    const base = { path: file.path, label: file.label, role: file.role, license: file.license, upstreamUrl: file.upstreamUrl };
    const absolute = tryResolveInside(root, file.path);
    if (!absolute) return { ...base, size: 0, truncated: false, content: null, unavailable: 'path is outside the source or missing' };
    let text: string;
    try {
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile()) return { ...base, size: 0, truncated: false, content: null, unavailable: 'not a regular file' };
      if (file.embedded) {
        if (stat.size > this.limits.maxRegistryBytes) return { ...base, size: stat.size, truncated: false, content: null, unavailable: 'JSON file is too large' };
        let doc = cache.get(absolute);
        if (doc === undefined) {
          doc = JSON.parse(fs.readFileSync(absolute, 'utf8')) as unknown;
          cache.set(absolute, doc);
        }
        const content = file.embedded.pointer
          ? file.embedded.pointer.reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string | number, unknown>)[key] : undefined), doc)
          : (doc as { files?: { content?: unknown }[] })?.files?.[file.embedded.index]?.content;
        if (typeof content !== 'string') return { ...base, size: 0, truncated: false, content: null, unavailable: 'JSON file has no embedded content here' };
        text = content;
      } else {
        if (budget <= 0) return { ...base, size: stat.size, truncated: true, content: null, unavailable: 'output size limit reached' };
        // Read at most `budget` bytes; never load a huge file in full.
        const fd = fs.openSync(absolute, 'r');
        try {
          const buffer = Buffer.alloc(Math.min(stat.size, budget));
          const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
          if (buffer.subarray(0, read).includes(0)) return { ...base, size: stat.size, truncated: false, content: null, unavailable: 'binary file' };
          return { ...base, size: stat.size, truncated: stat.size > read, content: buffer.subarray(0, read).toString('utf8') };
        } finally {
          fs.closeSync(fd);
        }
      }
    } catch (error) {
      return { ...base, size: 0, truncated: false, content: null, unavailable: `read failed: ${(error as Error).message}` };
    }
    const truncated = text.length > budget;
    return { ...base, size: text.length, truncated, content: budget <= 0 ? null : text.slice(0, Math.max(0, budget)), ...(budget <= 0 ? { unavailable: 'output size limit reached' } : {}) };
  }

  /** The built-in library list, with the source each entry is installed as. */
  catalog(): CatalogListing[] {
    const sources = this.store.listSources();
    return CATALOG.map((entry) => {
      const source = sources.find((s) => repositoryOf(s.origin) === repositoryOf(entry.repository));
      return { ...entry, installed: source ? { sourceId: source.id, components: source.componentCount } : null };
    });
  }

  /** Libraries `add` accepts by `@name`, from shadcn's public directory. Downloads the list, never the query. */
  async directory(): Promise<DirectoryListing[]> {
    const added = new Set(this.store.listSources().map((s) => s.origin));
    const { listDirectory } = await import('./sources/directory.js');
    const libraries = await listDirectory(this.limits, this.env.MOTIF_DIRECTORY_URL);
    return libraries.map((library) => ({ ...library, installed: added.has(library.origin) }));
  }

  /**
   * Components per library, and per library and category, counted the way
   * search lists them: copies of one component (same library, name and
   * framework) count once. The category list leaves out uncategorised
   * components; the library totals include them.
   */
  categories(options: { excludeCategory?: string[]; framework?: string[] } = {}): CategoryCounts {
    const clean = (values: string[] = []) => JSON.stringify(values.map((v) => v.trim().toLowerCase()).filter(Boolean));
    const excluded = clean(options.excludeCategory);
    const frameworks = clean(options.framework);
    return this.categoryCounts.get(`${excluded}${frameworks}`, () => {
      const shown = `coalesce(c.category, '') NOT IN (SELECT value FROM json_each(?))`;
      const keep = `${shown} AND (json_array_length(?) = 0 OR c.framework IN (SELECT value FROM json_each(?)))`;
      const filter = [excluded, frameworks, frameworks];
      const totals = new Map(
        (this.store.db.prepare(`SELECT c.source_id AS id, COUNT(DISTINCT ${COPY_KEY_SQL}) AS n FROM components c WHERE ${keep} GROUP BY 1`).all(...filter) as { id: string; n: number }[]).map((r) => [r.id, Number(r.n)]),
      );
      const rows = this.store.db
        .prepare(
          `SELECT c.source_id AS sourceId, c.category AS category, COUNT(DISTINCT ${COPY_KEY_SQL}) AS count FROM components c
           WHERE c.category IS NOT NULL AND ${keep} GROUP BY 1, 2 ORDER BY 1, count DESC, 2`,
        )
        .all(...filter) as { sourceId: string; category: string; count: number }[];
      const perFramework = this.store.db
        .prepare(`SELECT c.framework AS framework, COUNT(DISTINCT ${COPY_KEY_SQL}) AS count FROM components c WHERE ${shown} GROUP BY 1 ORDER BY count DESC, 1`)
        .all(excluded) as { framework: string; count: number }[];
      return {
        sources: this.listSources().map((s) => ({ id: s.id, name: s.name, dye: s.dye, count: totals.get(s.id) ?? 0 })),
        categories: rows.map((r) => ({ sourceId: r.sourceId, category: r.category, count: Number(r.count) })),
        frameworks: perFramework.map((r) => ({ framework: r.framework, count: Number(r.count) })),
      };
    });
  }

  stats() {
    const sources = this.store.listSources().map((s) => ({ id: s.id, type: s.type, status: s.status, components: this.store.countComponents(s.id), indexedAt: s.indexedAt }));
    const categories = this.store.db
      .prepare("SELECT coalesce(category, 'uncategorised') AS category, COUNT(*) AS n FROM components GROUP BY 1 ORDER BY n DESC")
      .all() as { category: string; n: number }[];
    const frameworks = this.store.db.prepare('SELECT framework, COUNT(*) AS n FROM components GROUP BY 1 ORDER BY n DESC').all() as { framework: string; n: number }[];
    const licenses = this.store.db
      .prepare("SELECT coalesce(license_spdx, license_name, 'Unknown') AS license, COUNT(*) AS n FROM components GROUP BY 1 ORDER BY n DESC")
      .all() as { license: string; n: number }[];
    return {
      ...this.info(),
      /** Copies of one component counted once, as in search and `categories()`. */
      componentsWithoutCopies: this.categories().sources.reduce((sum, s) => sum + s.count, 0),
      bySource: sources,
      byCategory: Object.fromEntries(categories.map((r) => [r.category, Number(r.n)])),
      byFramework: Object.fromEntries(frameworks.map((r) => [r.framework, Number(r.n)])),
      byLicense: Object.fromEntries(licenses.map((r) => [r.license, Number(r.n)])),
    };
  }
}
