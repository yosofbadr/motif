import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { MotifError } from '../../shared/errors.js';
import type { ComponentFile, ComponentRecord, Source } from '../../shared/types.js';
import type { Limits } from '../config.js';
import { analyzeWorkspace, defaultDetectors } from '../analysis/analyze.js';
import { resolveInside, walkTree } from '../analysis/fs-safe.js';
import { ANALYZER_VERSION, Workspace, type CacheEntry } from '../analysis/workspace.js';
import { buildSearchDocument } from '../search/document.js';
import type { Store } from '../storage/store.js';
import { assignIds } from './ids.js';

/** Bump when the stored record shape or search document changes, to force a full reindex. */
export const INDEX_FORMAT_VERSION = 3;

export interface IndexStats {
  sourceId: string;
  /** True when the tree fingerprint matched the last index and nothing was done. */
  skipped: boolean;
  added: number;
  updated: number;
  removed: number;
  unchanged: number;
  total: number;
  filesScanned: number;
  /** Files parsed in this run. The rest came from the analysis cache. */
  filesAnalyzed: number;
  truncated: boolean;
  detectors: Record<string, number>;
  durationMs: number;
  warnings: string[];
}

export interface IndexResult {
  stats: IndexStats;
  /** Components this run added, changed or removed, so a picture of them made earlier is out of date. */
  touched: string[];
}

export interface IndexContext {
  limits: Limits;
  upstream: (relativePath: string) => string | undefined;
}

/** Directory that is scanned: the source location, or its configured subdirectory. */
export function scanRootOf(source: Source): string {
  return source.options.subdir ? resolveInside(source.location, source.options.subdir) : source.location;
}

function hashRecord(record: ComponentRecord): string {
  return createHash('sha1').update(JSON.stringify(record)).digest('hex');
}

/**
 * Scan one source and bring its stored components in line with the files on
 * disk. Work is incremental at two levels: an unchanged tree fingerprint
 * skips the run entirely, and unchanged files reuse cached analyses. Writes
 * happen in a single transaction, so a failed run leaves the previous index.
 */
export function indexSource(store: Store, source: Source, ctx: IndexContext, options: { force?: boolean } = {}): IndexResult {
  const started = performance.now();
  const root = scanRootOf(source);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new MotifError('NOT_FOUND', `Source directory is missing: ${root}`, {
      hint: source.type === 'local' ? 'The local folder was moved or deleted.' : `Run \`motif update ${source.id}\` to download it again.`,
    });
  }

  const walk = walkTree(root, { limits: ctx.limits, exclude: source.options.exclude, include: source.options.include });
  const fingerprint = createHash('sha1')
    .update(`${ANALYZER_VERSION}:${INDEX_FORMAT_VERSION}:${JSON.stringify(source.options)}:${source.revision ?? ''}\n`)
    .update(walk.files.map((f) => `${f.path}\t${f.size}\t${Math.trunc(f.mtimeMs)}`).join('\n'))
    .digest('hex');

  const base: Omit<IndexStats, 'durationMs'> = {
    sourceId: source.id,
    skipped: false,
    added: 0,
    updated: 0,
    removed: 0,
    unchanged: 0,
    total: 0,
    filesScanned: walk.files.length,
    filesAnalyzed: 0,
    truncated: walk.truncated,
    detectors: {},
    warnings: [...walk.warnings],
  };
  if (walk.skippedSymlinks > 0) base.warnings.push(walk.skippedSymlinks === 1 ? '1 symlink was not followed.' : `${walk.skippedSymlinks} symlinks were not followed.`);
  const oversized = walk.files.filter((f) => f.size > ctx.limits.maxFileBytes).length;
  if (oversized > 0) base.warnings.push(`${oversized === 1 ? '1 file' : `${oversized} files`} larger than ${ctx.limits.maxFileBytes} bytes ${oversized === 1 ? 'was' : 'were'} listed but not parsed.`);

  if (!options.force && fingerprint === source.indexFingerprint) {
    const total = store.countComponents(source.id);
    return { stats: { ...base, skipped: true, unchanged: total, total, durationMs: Math.round(performance.now() - started) }, touched: [] };
  }

  const cache = new Map<string, CacheEntry>(store.cachedFiles(source.id));
  const ws = new Workspace({ root, files: walk.files, limits: ctx.limits, cache, upstream: ctx.upstream });
  const analysis = analyzeWorkspace(ws, defaultDetectors(source.options.strategy));
  const records = analysis.records;
  base.detectors = analysis.detectors;
  base.filesAnalyzed = ws.analyzedCount;
  base.warnings.push(...ws.warnings);

  const ids = assignIds(source.id, records, store.assignedIds(source.id));
  const existing = new Map(store.listComponentRows(source.id).map((row) => [row.key, row]));
  const indexedAt = new Date().toISOString();
  const touched = new Set<string>();
  // An edit that keeps a file's size and exports can leave the record as it was, but not the component's looks.
  const fileChanged = (file: ComponentFile) => cache.get(file.path)?.hash !== ws.usedCache.get(file.path)?.hash;

  store.transaction(() => {
    for (const record of records) {
      const id = ids.get(record.key)!;
      store.assignId(source.id, record.key, id);
      const recordHash = hashRecord(record);
      const previous = existing.get(record.key);
      existing.delete(record.key);
      if (previous && previous.recordHash === recordHash && previous.id === id) {
        base.unchanged++;
        if ([...record.files, ...record.examples].some(fileChanged)) touched.add(id);
        continue;
      }
      store.upsertComponent({ id, sourceId: source.id, record, recordHash, document: buildSearchDocument(record), indexedAt });
      touched.add(id);
      if (previous) base.updated++;
      else base.added++;
    }
    for (const stale of existing.values()) {
      store.deleteComponent(stale.id);
      touched.add(stale.id);
      base.removed++;
    }
    store.replaceFileCache(source.id, [...ws.usedCache.values()]);
    store.updateSource(source.id, {
      status: 'ready',
      statusMessage: base.warnings.length > 0 ? base.warnings.slice(0, 3).join(' ') : null,
      componentCount: records.length,
      license: ws.rootLicense(),
      indexedAt,
      indexFingerprint: fingerprint,
    });
  });

  base.total = records.length;
  return { stats: { ...base, durationMs: Math.round(performance.now() - started) }, touched: [...touched] };
}
