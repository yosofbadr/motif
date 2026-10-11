import type { SQLInputValue } from 'node:sqlite';
import { isPermissive } from '../analysis/license.js';
import { enginesForPackages } from '../analysis/signals.js';
import type { SearchFilters, SearchResponse, SearchResult, StoredComponent } from '../../shared/types.js';
import { IndexCache } from '../storage/index-cache.js';
import type { Store } from '../storage/store.js';
import { fromBlob } from './embeddings.js';
import { containsAll, parseQuery, queryFromTerms, stemTokens, type ParsedQuery, type QueryConcept } from './query.js';

/**
 * Keyword search: FTS5 retrieves candidates ranked by bm25 with column
 * weights, then a small reranker combines bm25 with how many query concepts
 * each candidate covers and where (name beats tags beats docs).
 *
 * With a query vector (see search/embeddings.ts), components whose vectors
 * are close to the query's join the candidates even when they share no word
 * with it, and the reranker weighs that closeness equally with the keyword
 * score. Without one, search is keyword-only.
 */
export interface Candidate {
  rowid: number;
  /** Provider-specific relevance. Higher is better, normalised to 0..1 within one query. */
  relevance: number;
}

export interface CandidateProvider {
  readonly name: string;
  candidates(query: ParsedQuery, where: SqlFilter, limit: number): Candidate[];
}

export interface SqlFilter {
  clauses: string[];
  params: SQLInputValue[];
}

/** FTS column weights: name, keywords, description, tags, category, dependencies, docs, path. */
export const COLUMN_WEIGHTS = [10, 5, 4, 3, 3, 1.5, 1, 1.5] as const;

export class Fts5Provider implements CandidateProvider {
  readonly name = 'fts5-bm25';
  constructor(private readonly store: Store) {}

  candidates(query: ParsedQuery, where: SqlFilter, limit: number): Candidate[] {
    if (!query.match) return [];
    const sql = `
      SELECT f.rowid AS rowid, bm25(components_fts, ${COLUMN_WEIGHTS.join(', ')}) AS rank
      FROM components_fts f JOIN components c ON c.rowid = f.rowid
      WHERE components_fts MATCH ? ${where.clauses.map((c) => `AND ${c}`).join(' ')}
      ORDER BY rank LIMIT ?`;
    const rows = this.store.db.prepare(sql).all(query.match, ...where.params, limit) as { rowid: number; rank: number }[];
    if (rows.length === 0) return [];
    const best = Math.min(...rows.map((r) => r.rank));
    return rows.map((row) => ({ rowid: Number(row.rowid), relevance: best < 0 ? row.rank / best : 0 }));
  }
}

export interface SearchOptions {
  limit?: number;
  offset?: number;
  /** Component IDs to leave out (used by find-similar). */
  exclude?: string[];
  /** List every copy as its own result instead of merging copies into one. */
  allCopies?: boolean;
  /** Which copy represents a group: the highest rank wins, then the best match. Motif ranks favourites, then copies with a clip. */
  rank?: (id: string) => number;
  /** Without a query, list groups with one of these IDs first. Motif passes favourites and components with a clip. */
  featured?: () => string[];
  /** Only these component IDs. Motif uses it for the `hasPreview` filter. */
  only?: string[];
  /** The query's vector, for semantic matching against component vectors of the same model. */
  semantic?: { model: string; vector: Float32Array };
}

/** Semantic candidates are within this distance of the best similarity... */
const SEMANTIC_WINDOW = 0.1;
/** ...and at least this similar. Tuned for bge-small, whose similarities sit between 0.4 and 0.9. */
const SEMANTIC_MIN = 0.6;
/** Similarities this far below the best count for nothing in the score. */
const SEMANTIC_SPAN = 0.15;

/**
 * Copies are records from one source with the same name and framework, such
 * as a library's v1 and v2 apps or its Radix and Base UI builds. Search lists
 * one of them and names the rest in `copies`.
 */
export function copyKey(c: { sourceId: string; framework: string; name: string }): string {
  return `${c.sourceId}|${c.framework}|${c.name.toLowerCase().replace(/[ ._-]/g, '')}`;
}

/** copyKey in SQL, for browsing. SQLite's lower() folds ASCII only, which is all a component name needs here. */
export const COPY_KEY_SQL = `c.source_id || '|' || c.framework || '|' || replace(replace(replace(replace(lower(c.name), ' ', ''), '.', ''), '_', ''), '-', '')`;

/** Results are in rank order. Each group keeps the rank of its best copy. */
function mergeCopies(results: SearchResult[], rank?: (id: string) => number): SearchResult[] {
  const groups = new Map<string, SearchResult[]>();
  for (const result of results) {
    const key = copyKey({ sourceId: result.sourceId, framework: result.framework, name: result.name });
    const group = groups.get(key);
    if (group) group.push(result);
    else groups.set(key, [result]);
  }
  return [...groups.values()].map((group) => representative(group, rank));
}

/** `group` is in match order. The copy shown takes the best score, which is what the group is ranked by. */
function representative(group: SearchResult[], rank?: (id: string) => number): SearchResult {
  let chosen = group[0]!;
  if (rank) for (const r of group) if (rank(r.id) > rank(chosen.id)) chosen = r;
  return { ...chosen, score: group[0]!.score, copies: group.filter((r) => r !== chosen).map((r) => r.id) };
}

interface ConceptHit {
  score: number;
  label: string;
}

interface FieldTokens {
  name: Set<string>;
  strong: Set<string>;
  weak: Set<string>;
}

function fieldTokens(c: StoredComponent): FieldTokens {
  return {
    name: stemTokens(`${c.name} ${c.title} ${c.slug}`),
    strong: stemTokens(
      [c.description ?? '', c.keywords.join(' '), c.tags.map((t) => t.value).join(' '), c.category?.value ?? '', c.animation?.engines.join(' ') ?? '', ...c.docs.map((d) => d.description ?? '')].join(' '),
    ),
    weak: stemTokens(
      [c.searchText, c.files.map((f) => f.label ?? f.path).join(' '), c.dependencies.runtime.map((d) => d.name).join(' '), c.dependencies.registry.join(' '), c.api.props.flatMap((g) => g.props.map((p) => p.name)).join(' ')].join(' '),
    ),
  };
}

/** What ranking needs of a component. The whole record is ten times the size. */
interface Ranked {
  result: SearchResult;
  fields: FieldTokens;
}

/** The vectors of one model, end to end in one array, with reusable scratch buffers for scoring. */
interface VectorTable {
  rowids: Int32Array;
  values: Float32Array;
  scores: Float32Array;
  posByRowid: Int32Array;
  maxRowid: number;
}

/** A query concept with its words stemmed once, not once per candidate. */
interface StemmedConcept {
  term: string;
  stems: Set<string>;
  related: { term: string; stems: Set<string> }[];
}

function stemConcept({ term, related }: QueryConcept): StemmedConcept {
  return { term, stems: stemTokens(term), related: related.map((r) => ({ term: r, stems: stemTokens(r) })) };
}

function conceptHit(fields: FieldTokens, { term, stems, related }: StemmedConcept): ConceptHit {
  if (containsAll(fields.name, stems)) return { score: 1, label: `${term} (name)` };
  if (containsAll(fields.strong, stems)) return { score: 0.85, label: `${term} (metadata)` };
  const relatedStrong = related.find((r) => containsAll(fields.name, r.stems) || containsAll(fields.strong, r.stems));
  if (relatedStrong) return { score: 0.6, label: `${term} ~ ${relatedStrong.term}` };
  if (containsAll(fields.weak, stems)) return { score: 0.4, label: `${term} (docs/code)` };
  const relatedWeak = related.find((r) => containsAll(fields.weak, r.stems));
  if (relatedWeak) return { score: 0.25, label: `${term} ~ ${relatedWeak.term} (docs/code)` };
  return { score: 0, label: '' };
}

export class SearchEngine {
  private readonly providers: CandidateProvider[];
  /** Stemming a component's text is the slowest part of ranking, so a server that answers every keystroke does it once per component. */
  private readonly fields = new Map<string, { indexedAt: string; tokens: FieldTokens }>();
  private readonly ranked: IndexCache<number, Ranked>;
  private readonly vectors: IndexCache<string, VectorTable>;
  private readonly termCounts: IndexCache<string, number>;
  private readonly componentTotal: IndexCache<string, number>;
  private readonly filterValues: IndexCache<string, string[]>;

  constructor(private readonly store: Store, providers?: CandidateProvider[]) {
    this.providers = providers ?? [new Fts5Provider(store)];
    this.ranked = new IndexCache(store);
    this.vectors = new IndexCache(store);
    this.termCounts = new IndexCache(store);
    this.componentTotal = new IndexCache(store);
    this.filterValues = new IndexCache(store);
  }

  search(rawQuery: string, filters: SearchFilters = {}, options: SearchOptions = {}): SearchResponse {
    return this.run(parseQuery(rawQuery), filters, options);
  }

  /**
   * Components that share words, behaviour tags, category and animation
   * engine with the given one. This is keyword overlap, not visual or
   * semantic similarity.
   */
  similar(target: StoredComponent, filters: SearchFilters = {}, options: SearchOptions = {}): SearchResponse {
    const tagTerms = target.tags.filter((t) => !['uses-aria', 'css-transition', 'keyboard-interaction'].includes(t.value)).map((t) => t.value.replaceAll('-', ' '));
    const terms = [
      ...target.name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/\s+/),
      target.category?.value ?? '',
      ...tagTerms,
      ...target.keywords.slice(0, 8),
      ...(target.animation?.engines ?? []),
    ].filter((t) => t && t.length > 1);
    const query = queryFromTerms(terms);
    const copies = this.store.db.prepare(`SELECT c.id AS id FROM components c WHERE ${COPY_KEY_SQL} = ?`).all(copyKey({ sourceId: target.sourceId, framework: target.framework.value, name: target.name })) as { id: string }[];
    const response = this.run(query, filters, { ...options, exclude: [...(options.exclude ?? []), target.id, ...copies.map((c) => c.id)] });
    return { ...response, query: `similar to ${target.id}` };
  }

  private run(query: ParsedQuery, filters: SearchFilters, options: SearchOptions): SearchResponse {
    const limit = clamp(options.limit ?? 10, 1, 100);
    const offset = clamp(options.offset ?? 0, 0, 10_000);
    const notes: string[] = [];
    const where = this.buildFilter(filters, notes);
    if (options.exclude?.length) {
      where.clauses.push(`c.id NOT IN (${options.exclude.map(() => '?').join(',')})`);
      where.params.push(...options.exclude);
    }
    if (options.only) {
      where.clauses.push('c.id IN (SELECT value FROM json_each(?))');
      where.params.push(JSON.stringify(options.only));
    }
    if (!this.componentTotal.get('all', () => this.store.countComponents())) notes.push('The index is empty. Add a library with `motif add <url-or-path>`; `motif catalog` lists some that work well.');
    const named = query.raw.trim().toLowerCase();
    if (named && !filters.library?.length && this.store.listSources().some((s) => s.id === named)) notes.push(`"${named}" is a library. To see its components, search with an empty query and the library filter set to ${named}.`);
    const terms = [...new Set(query.concepts.flatMap((c) => [c.term, ...c.related]))];

    if (!query.match) {
      if (query.raw.trim()) notes.push('The query contained only common words; listing components that match the filters instead.');
      return { query: query.raw, terms, notes, totalIsLowerBound: false, ...this.browse(where, limit, offset, options) };
    }

    const pool = clamp((limit + offset) * 15, 200, 1500);
    const merged = new Map<number, number>();
    for (const provider of this.providers) {
      for (const candidate of provider.candidates(query, where, pool)) {
        merged.set(candidate.rowid, Math.max(merged.get(candidate.rowid) ?? 0, candidate.relevance));
      }
    }
    const similarity = options.semantic ? this.similarities(where, options.semantic, pool) : null;
    const best = similarity?.best ?? 0;
    // Weight of closeness in the score: none when even the best match is weak (the model does not know the word, as with "cta"), half from SEMANTIC_MIN + 0.1 up.
    const semanticWeight = similarity?.hasAny ? 0.5 * Math.min(1, Math.max(0, (best - SEMANTIC_MIN) / 0.1)) : 0;
    if (similarity) {
      for (const rowid of similarity.admitted) if (!merged.has(rowid)) merged.set(rowid, 0);
    }
    const components = this.rankedByRowids([...merged.keys()]);
    const weights = this.conceptWeights(query);
    const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
    const concepts = query.concepts.map(stemConcept);
    const scored: SearchResult[] = [];
    for (const [rowid, relevance] of merged) {
      const component = components.get(rowid);
      if (!component) continue;
      const { result, fields } = component;
      const hits = concepts.map((concept) => conceptHit(fields, concept));
      const coverage = hits.reduce((sum, hit, i) => sum + hit.score * weights[i]!, 0) / weightSum;
      // Words found in the component's own name are the strongest signal of what it is.
      const nameCoverage = hits.reduce((sum, hit, i) => sum + (hit.score === 1 ? weights[i]! : 0), 0) / weightSum;
      const allInName = query.concepts.length > 0 && hits.every((h) => h.score === 1) ? 1 : 0;
      let score = 0.45 * coverage + 0.25 * relevance + 0.15 * nameCoverage + 0.05 * allInName + 0.1 * result.confidence;
      if (semanticWeight) score = (1 - semanticWeight) * score + semanticWeight * Math.min(1, Math.max(0, (similarity!.scoreOf(rowid) - (best - SEMANTIC_SPAN)) / SEMANTIC_SPAN));
      if (result.category === 'icon' && !query.wantsIcons) score *= 0.6;
      if (result.category === 'sound' && !query.wantsSounds) score *= 0.5;
      if (query.frameworks.length && !filters.framework?.length && !isNeutral(result.framework) && !query.frameworks.includes(result.framework)) score *= 0.6;
      scored.push({ ...result, score: Math.round(score * 1000) / 1000, matched: hits.filter((h) => h.score > 0).map((h) => h.label) });
    }
    scored.sort((a, b) => b.score - a.score || b.confidence - a.confidence || a.id.localeCompare(b.id));
    const listed = options.allCopies ? scored : mergeCopies(scored, options.rank);
    return { query: query.raw, terms, total: listed.length, totalIsLowerBound: merged.size >= pool, results: listed.slice(offset, offset + limit), notes };
  }

  private rankedByRowids(rowids: number[]): Map<number, Ranked> {
    const known = this.ranked.current();
    for (const [rowid, component] of this.store.getComponentsByRowids(rowids.filter((id) => !known.has(id)))) {
      known.set(rowid, { result: toResult(component, 0, []), fields: this.fieldsOf(component) });
    }
    return known;
  }

  private fieldsOf(component: StoredComponent): FieldTokens {
    const known = this.fields.get(component.id);
    if (known?.indexedAt === component.indexedAt) return known.tokens;
    const tokens = fieldTokens(component);
    this.fields.set(component.id, { indexedAt: component.indexedAt, tokens });
    return tokens;
  }

  /** Cosine similarity of every filtered component that has a vector from the query's model. */
  private similarities(where: SqlFilter, semantic: NonNullable<SearchOptions['semantic']>, pool: number): {
    hasAny: boolean;
    best: number;
    admitted: number[];
    scoreOf: (rowid: number) => number;
  } {
    const table = this.vectorsOf(semantic);
    const count = table.rowids.length;
    if (count === 0) return { hasAny: false, best: 0, admitted: [], scoreOf: () => 0 };
    let allowed: Uint8Array | null = null;
    if (where.clauses.length > 0) {
      allowed = new Uint8Array(table.maxRowid + 1);
      const rows = this.store.db.prepare(`SELECT c.rowid AS rowid FROM components c WHERE ${where.clauses.join(' AND ')}`).all(...where.params) as { rowid: number }[];
      for (let i = 0; i < rows.length; i++) {
        const rid = Number(rows[i]!.rowid);
        if (rid >= 0 && rid <= table.maxRowid) allowed[rid] = 1;
      }
    }
    const { rowids, values, scores, posByRowid, maxRowid } = table;
    const qv = semantic.vector;
    const size = qv.length;
    let best = -Infinity;
    let hasAny = false;
    for (let i = 0; i < count; i++) {
      const rid = rowids[i]!;
      if (allowed && !allowed[rid]) {
        scores[i] = -Infinity;
        continue;
      }
      const base = i * size;
      let sum = 0;
      let d = 0;
      for (; d + 3 < size; d += 4) {
        sum +=
          values[base + d]! * qv[d]! +
          values[base + d + 1]! * qv[d + 1]! +
          values[base + d + 2]! * qv[d + 2]! +
          values[base + d + 3]! * qv[d + 3]!;
      }
      for (; d < size; d++) sum += values[base + d]! * qv[d]!;
      scores[i] = sum;
      if (sum > best) best = sum;
      hasAny = true;
    }
    if (!hasAny) return { hasAny: false, best: 0, admitted: [], scoreOf: () => 0 };
    const threshold = Math.max(best - SEMANTIC_WINDOW, SEMANTIC_MIN);
    const pairs: [number, number][] = [];
    for (let i = 0; i < count; i++) {
      const sim = scores[i]!;
      if (sim >= threshold) pairs.push([rowids[i]!, sim]);
    }
    pairs.sort((a, b) => b[1] - a[1]);
    return {
      hasAny: true,
      best,
      admitted: pairs.slice(0, pool).map(([rid]) => rid),
      scoreOf: (rowid: number) => {
        if (rowid < 0 || rowid > maxRowid) return 0;
        const pos = posByRowid[rowid]!;
        if (pos < 0) return 0;
        const score = scores[pos]!;
        return score === -Infinity ? 0 : score;
      },
    };
  }

  private vectorsOf({ model, vector: { length } }: NonNullable<SearchOptions['semantic']>): VectorTable {
    return this.vectors.get(`${model}/${length}`, () => {
      const byteLength = length * Float32Array.BYTES_PER_ELEMENT;
      const rows = (
        this.store.db.prepare('SELECT c.rowid AS rowid, e.vector AS vector FROM embeddings e JOIN components c ON c.id = e.component_id WHERE e.model = ?').all(model) as { rowid: number; vector: Uint8Array }[]
      ).filter((row) => row.vector.byteLength === byteLength);
      const rowids = new Int32Array(rows.length);
      const values = new Float32Array(rows.length * length);
      let maxRowid = 0;
      for (let i = 0; i < rows.length; i++) {
        const rid = Number(rows[i]!.rowid);
        rowids[i] = rid;
        if (rid > maxRowid) maxRowid = rid;
        values.set(fromBlob(rows[i]!.vector), i * length);
      }
      const posByRowid = new Int32Array(maxRowid + 1);
      posByRowid.fill(-1);
      for (let i = 0; i < rowids.length; i++) posByRowid[rowids[i]!] = i;
      return { rowids, values, scores: new Float32Array(rows.length), posByRowid, maxRowid };
    });
  }

  /**
   * Inverse document frequency per query concept: a word that appears in few
   * components ("sidebar") counts for more than a common one ("smooth").
   */
  private conceptWeights(query: ParsedQuery): number[] {
    const total = this.componentTotal.get('all', () => this.store.countComponents());
    let count: ReturnType<Store['db']['prepare']> | null = null;
    return query.concepts.map((concept) => {
      const df = this.termCounts.get(concept.term, () => {
        count ??= this.store.db.prepare('SELECT COUNT(*) AS n FROM components_fts WHERE components_fts MATCH ?');
        try {
          return Number((count.get(`"${concept.term.replaceAll('"', '""')}"`) as { n: number }).n);
        } catch {
          return 0;
        }
      });
      return Math.log(1 + total / (1 + df));
    });
  }

  /**
   * Lists components without a query: featured groups first (favourites and
   * clips), then likely components, icons last, then by name. Copies are grouped in SQL so paging counts groups.
   */
  private browse(where: SqlFilter, limit: number, offset: number, options: SearchOptions): { total: number; results: SearchResult[] } {
    const clause = where.clauses.length ? `WHERE ${where.clauses.join(' AND ')}` : '';
    const key = options.allCopies ? 'c.rowid' : COPY_KEY_SQL;
    const total = Number((this.store.db.prepare(`SELECT COUNT(DISTINCT ${key}) AS n FROM components c ${clause}`).get(...where.params) as { n: number }).n);
    const groups = this.store.db
      .prepare(
        `SELECT group_concat(c.rowid) AS rowids FROM components c ${clause} GROUP BY ${key}
         ORDER BY max(c.id IN (SELECT value FROM json_each(?))) DESC, max(coalesce(c.category, '') = 'icon'), max(c.confidence) DESC, min(c.name COLLATE NOCASE), min(c.id) LIMIT ? OFFSET ?`,
      )
      .all(...where.params, JSON.stringify(options.featured?.() ?? []), limit, offset) as { rowids: string }[];
    const rowids = groups.map((g) => g.rowids.split(',').map(Number));
    const components = this.rankedByRowids(rowids.flat());
    const results = rowids.map((ids) => {
      const group = ids
        .map((id) => components.get(id)?.result)
        .filter((r): r is SearchResult => Boolean(r))
        .map((r) => ({ ...r, score: 0, matched: [] as string[], copies: [] as string[] }))
        .sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id));
      return representative(group, options.rank);
    });
    return { total, results };
  }

  private buildFilter(filters: SearchFilters, notes: string[]): SqlFilter {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    const list = (values: string[] | undefined) => (values ?? []).map((v) => v.trim()).filter(Boolean);

    const libraries = list(filters.library);
    if (libraries.length) {
      const sources = this.store.listSources();
      const ids = new Set<string>();
      for (const wanted of libraries) {
        const match = sources.filter((s) => s.id === wanted.toLowerCase() || s.name.toLowerCase() === wanted.toLowerCase());
        if (match.length === 0) notes.push(`No source matches library "${wanted}".${sources.length ? ` The index has: ${sources.map((s) => s.id).join(', ')}.` : ''}`);
        for (const s of match) ids.add(s.id);
      }
      clauses.push(ids.size ? `c.source_id IN (${[...ids].map(() => '?').join(',')})` : '0');
      params.push(...ids);
    }
    const categories = list(filters.category).map((c) => c.toLowerCase());
    if (categories.length) {
      this.noteUnknown('category', list(filters.category), notes);
      clauses.push(`c.category IN (${categories.map(() => '?').join(',')})`);
      params.push(...categories);
    }
    const excluded = list(filters.excludeCategory).map((c) => c.toLowerCase());
    if (excluded.length) {
      clauses.push(`coalesce(c.category, '') NOT IN (${excluded.map(() => '?').join(',')})`);
      params.push(...excluded);
    }
    const frameworks = list(filters.framework).map((f) => f.toLowerCase());
    if (frameworks.length) {
      this.noteUnknown('framework', list(filters.framework), notes);
      clauses.push(`c.framework IN (${frameworks.map(() => '?').join(',')})`);
      params.push(...frameworks);
    }
    const licenses = list(filters.license);
    if (licenses.length) {
      this.noteUnknown('licence', licenses.filter((l) => l.toLowerCase() !== 'unknown'), notes);
      const parts: string[] = [];
      for (const license of licenses) {
        if (license.toLowerCase() === 'unknown') {
          parts.push(`(c.license_spdx IS NULL AND (c.license_name IS NULL OR c.license_name = 'Unknown'))`);
        } else {
          parts.push('(lower(c.license_spdx) = lower(?) OR lower(c.license_name) = lower(?))');
          params.push(license, license);
        }
      }
      clauses.push(`(${parts.join(' OR ')})`);
    }
    // A package name stands for its engine: `framer-motion` is indexed as `motion`, `three` as `three.js`.
    const engines = list(filters.engine).map((e) => e.toLowerCase()).map((e) => enginesForPackages([e])[0] ?? e);
    if (engines.length) {
      this.noteUnknown('engine', engines, notes);
      clauses.push(`(${engines.map(() => `instr(' ' || c.engines || ' ', ' ' || ? || ' ') > 0`).join(' OR ')})`);
      params.push(...engines);
    }
    if (filters.favourites) clauses.push('c.id IN (SELECT component_id FROM favourites)');
    if (filters.minConfidence != null && Number.isFinite(filters.minConfidence)) {
      clauses.push('c.confidence >= ?');
      params.push(filters.minConfidence);
    }
    return { clauses, params };
  }

  /** A filter value that no component has is usually a slip, so name the values that exist. */
  private noteUnknown(filter: keyof typeof FILTER_COLUMNS, wanted: string[], notes: string[]): void {
    const known = this.filterValues.get(filter, () => {
      const counts = new Map<string, number>();
      for (const column of FILTER_COLUMNS[filter]) {
        const rows = this.store.db.prepare(`SELECT ${column} AS value, COUNT(*) AS n FROM components WHERE ${column} <> '' GROUP BY 1`).all() as { value: string; n: number }[];
        for (const { value, n } of rows) {
          for (const one of filter === 'engine' ? value.split(' ') : [value]) counts.set(one, (counts.get(one) ?? 0) + Number(n));
        }
      }
      return [...counts].sort((a, b) => b[1] - a[1]).map(([value]) => value);
    });
    if (!known.length) return;
    const names = new Set(known.map((v) => v.toLowerCase()));
    for (const value of wanted) {
      if (!names.has(value.toLowerCase())) notes.push(`No component has the ${filter} "${value}". The index has: ${known.slice(0, 20).join(', ')}.`);
    }
  }
}

/** Components without a framework of their own work in any project. */
const isNeutral = (framework: string): boolean => framework === 'html' || framework === 'unknown';

const FILTER_COLUMNS = { category: ['category'], framework: ['framework'], licence: ['license_spdx', 'license_name'], engine: ['engines'] };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function toResult(c: StoredComponent, score: number, matched: string[]): SearchResult {
  return {
    id: c.id,
    name: c.name,
    library: c.library,
    sourceId: c.sourceId,
    description: c.description,
    category: c.category?.value ?? null,
    framework: c.framework.value,
    engines: c.animation?.engines ?? [],
    license: c.license ? (c.license.spdx ?? c.license.name) : null,
    licenseRestricted: c.license != null && !isPermissive(c.license),
    tags: c.tags.map((t) => t.value).slice(0, 12),
    score,
    matched,
    confidence: c.detection.confidence,
    upstreamUrl: c.upstreamUrl,
    preview: null,
    poster: null,
    copies: [],
    favourite: false,
    demoUrl: null,
  };
}
