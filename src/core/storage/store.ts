import type { DatabaseSync } from 'node:sqlite';
import { MotifError } from '../../shared/errors.js';
import type {
  ComponentRecord,
  LicenseInfo,
  Source,
  SourceOptions,
  SourceStatus,
  SourceType,
  StoredComponent,
} from '../../shared/types.js';
import { openDatabase, transaction } from './database.js';

/** Columns written to the FTS5 table for one component. */
export interface SearchDocument {
  name: string;
  keywords: string;
  description: string;
  tags: string;
  category: string;
  dependencies: string;
  docs: string;
  path: string;
}

export interface ComponentRow {
  id: string;
  key: string;
  recordHash: string;
}

export interface CachedFile {
  path: string;
  size: number;
  mtimeMs: number;
  hash: string;
  analyzerVersion: number;
  analysis: string;
}

type Row = Record<string, unknown>;

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value === '') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowToSource(row: Row): Source {
  return {
    id: String(row.id),
    type: row.type as SourceType,
    origin: String(row.origin),
    name: String(row.name),
    location: String(row.location),
    options: parseJson<SourceOptions>(row.options, {}),
    revision: (row.revision as string | null) ?? null,
    status: row.status as SourceStatus,
    statusMessage: (row.status_message as string | null) ?? null,
    license: parseJson<LicenseInfo | null>(row.license, null),
    componentCount: Number(row.component_count ?? 0),
    addedAt: String(row.added_at),
    fetchedAt: (row.fetched_at as string | null) ?? null,
    indexedAt: (row.indexed_at as string | null) ?? null,
    indexFingerprint: (row.index_fingerprint as string | null) ?? null,
  };
}

/**
 * Thin data-access layer over SQLite. It knows nothing about scanning or
 * ranking; the indexer and search engine call it.
 */
export class Store {
  readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  static open(file: string): Store {
    return new Store(openDatabase(file));
  }

  close(): void {
    this.db.close();
  }

  /** Differs after any change to the database, by this process or another one. */
  version(): string {
    const others = this.db.prepare('PRAGMA data_version').get() as { data_version: number };
    const own = this.db.prepare('SELECT total_changes() AS n').get() as { n: number };
    return `${others.data_version}.${own.n}`;
  }

  transaction<T>(fn: () => T): T {
    return transaction(this.db, fn);
  }

  // ---------------------------------------------------------------- sources

  listSources(): Source[] {
    return (this.db.prepare('SELECT * FROM sources ORDER BY id').all() as Row[]).map(rowToSource);
  }

  getSource(id: string): Source | null {
    const row = this.db.prepare('SELECT * FROM sources WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToSource(row) : null;
  }

  findSourceByOrigin(origin: string): Source | null {
    const row = this.db.prepare('SELECT * FROM sources WHERE origin = ?').get(origin) as Row | undefined;
    return row ? rowToSource(row) : null;
  }

  requireSource(id: string): Source {
    const source = this.getSource(id);
    if (!source) {
      throw new MotifError('NOT_FOUND', `No source with id "${id}".`, {
        hint: 'Run `motif sources` to list registered sources.',
      });
    }
    return source;
  }

  insertSource(source: Source): void {
    this.db
      .prepare(
        `INSERT INTO sources (id, type, origin, name, location, options, revision, status, status_message,
           license, component_count, added_at, fetched_at, indexed_at, index_fingerprint)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        source.id,
        source.type,
        source.origin,
        source.name,
        source.location,
        JSON.stringify(source.options),
        source.revision,
        source.status,
        source.statusMessage,
        source.license ? JSON.stringify(source.license) : null,
        source.componentCount,
        source.addedAt,
        source.fetchedAt,
        source.indexedAt,
        source.indexFingerprint,
      );
  }

  updateSource(id: string, patch: Partial<Omit<Source, 'id' | 'type' | 'origin' | 'addedAt'>>): void {
    const columns: Record<string, string> = {
      name: 'name',
      location: 'location',
      options: 'options',
      revision: 'revision',
      status: 'status',
      statusMessage: 'status_message',
      license: 'license',
      componentCount: 'component_count',
      fetchedAt: 'fetched_at',
      indexedAt: 'indexed_at',
      indexFingerprint: 'index_fingerprint',
    };
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    for (const [field, value] of Object.entries(patch)) {
      const column = columns[field];
      if (!column) continue;
      sets.push(`${column} = ?`);
      if (field === 'options' || field === 'license') values.push(value == null ? null : JSON.stringify(value));
      else values.push((value as string | number | null) ?? null);
    }
    if (sets.length === 0) return;
    this.db.prepare(`UPDATE sources SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
  }

  deleteSource(id: string): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM components WHERE source_id = ?').run(id);
      this.db.prepare('DELETE FROM sources WHERE id = ?').run(id);
    });
  }

  // ------------------------------------------------------------- components

  listComponentRows(sourceId: string): ComponentRow[] {
    return (
      this.db.prepare('SELECT id, key, record_hash FROM components WHERE source_id = ?').all(sourceId) as Row[]
    ).map((row) => ({ id: String(row.id), key: String(row.key), recordHash: String(row.record_hash) }));
  }

  /** Previously assigned IDs for a source, keyed by natural key. */
  assignedIds(sourceId: string): Map<string, string> {
    const rows = this.db.prepare('SELECT key, id FROM component_ids WHERE source_id = ?').all(sourceId) as Row[];
    return new Map(rows.map((row) => [String(row.key), String(row.id)]));
  }

  allAssignedIds(): Set<string> {
    const rows = this.db.prepare('SELECT id FROM component_ids').all() as Row[];
    return new Set(rows.map((row) => String(row.id)));
  }

  assignId(sourceId: string, key: string, id: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO component_ids (source_id, key, id) VALUES (?, ?, ?)')
      .run(sourceId, key, id);
  }

  upsertComponent(input: {
    id: string;
    sourceId: string;
    record: ComponentRecord;
    recordHash: string;
    document: SearchDocument;
    indexedAt: string;
  }): void {
    const { id, sourceId, record, recordHash, document, indexedAt } = input;
    const existing = this.db.prepare('SELECT rowid FROM components WHERE id = ?').get(id) as Row | undefined;
    const values = [
      sourceId,
      record.key,
      record.slug,
      record.name,
      record.description,
      record.category?.value ?? null,
      record.framework.value,
      record.language,
      record.license?.spdx ?? null,
      record.license?.name ?? null,
      (record.animation?.engines ?? []).join(' '),
      record.detection.confidence,
      record.detection.method,
      JSON.stringify(record),
      recordHash,
      indexedAt,
    ];
    let rowid: number | bigint;
    if (existing) {
      rowid = existing.rowid as number;
      this.db
        .prepare(
          `UPDATE components SET source_id = ?, key = ?, slug = ?, name = ?, description = ?, category = ?,
             framework = ?, language = ?, license_spdx = ?, license_name = ?, engines = ?, confidence = ?,
             detection_method = ?, record = ?, record_hash = ?, indexed_at = ?
           WHERE rowid = ?`,
        )
        .run(...values, rowid);
      this.db.prepare('DELETE FROM components_fts WHERE rowid = ?').run(rowid);
    } else {
      const result = this.db
        .prepare(
          `INSERT INTO components (id, source_id, key, slug, name, description, category, framework, language,
             license_spdx, license_name, engines, confidence, detection_method, record, record_hash, indexed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, ...values);
      rowid = result.lastInsertRowid;
    }
    this.db
      .prepare(
        `INSERT INTO components_fts (rowid, name, keywords, description, tags, category, dependencies, docs, path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rowid,
        document.name,
        document.keywords,
        document.description,
        document.tags,
        document.category,
        document.dependencies,
        document.docs,
        document.path,
      );
  }

  deleteComponent(id: string): void {
    this.db.prepare('DELETE FROM components WHERE id = ?').run(id);
  }

  getComponent(id: string): StoredComponent | null {
    const row = this.db
      .prepare(
        `SELECT c.id, c.source_id, c.record, c.indexed_at, s.name AS library, s.revision, s.origin, s.type
         FROM components c JOIN sources s ON s.id = c.source_id WHERE c.id = ?`,
      )
      .get(id) as Row | undefined;
    return row ? rowToComponent(row) : null;
  }

  getComponentsByRowids(rowids: number[]): Map<number, StoredComponent> {
    const result = new Map<number, StoredComponent>();
    if (rowids.length === 0) return result;
    const placeholders = rowids.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT c.rowid, c.id, c.source_id, c.record, c.indexed_at, s.name AS library, s.revision, s.origin, s.type
         FROM components c JOIN sources s ON s.id = c.source_id WHERE c.rowid IN (${placeholders})`,
      )
      .all(...rowids) as Row[];
    for (const row of rows) result.set(Number(row.rowid), rowToComponent(row));
    return result;
  }

  countComponents(sourceId?: string): number {
    const row = (
      sourceId
        ? this.db.prepare('SELECT COUNT(*) AS n FROM components WHERE source_id = ?').get(sourceId)
        : this.db.prepare('SELECT COUNT(*) AS n FROM components').get()
    ) as Row;
    return Number(row.n);
  }

  // ------------------------------------------------------------- file cache

  cachedFiles(sourceId: string): Map<string, CachedFile> {
    const rows = this.db
      .prepare('SELECT path, size, mtime_ms, hash, analyzer_version, analysis FROM file_cache WHERE source_id = ?')
      .all(sourceId) as Row[];
    return new Map(
      rows.map((row) => [
        String(row.path),
        {
          path: String(row.path),
          size: Number(row.size),
          mtimeMs: Number(row.mtime_ms),
          hash: String(row.hash),
          analyzerVersion: Number(row.analyzer_version),
          analysis: String(row.analysis),
        },
      ]),
    );
  }

  replaceFileCache(sourceId: string, files: CachedFile[]): void {
    this.transaction(() => {
      this.db.prepare('DELETE FROM file_cache WHERE source_id = ?').run(sourceId);
      const insert = this.db.prepare(
        `INSERT INTO file_cache (source_id, path, size, mtime_ms, hash, analyzer_version, analysis)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const file of files) {
        insert.run(sourceId, file.path, file.size, Math.trunc(file.mtimeMs), file.hash, file.analyzerVersion, file.analysis);
      }
    });
  }
}

function rowToComponent(row: Row): StoredComponent {
  const record = JSON.parse(String(row.record)) as ComponentRecord;
  return {
    ...record,
    id: String(row.id),
    sourceId: String(row.source_id),
    library: String(row.library),
    revision: (row.revision as string | null) ?? null,
    upstreamUrl: record.files.find((file) => file.upstreamUrl)?.upstreamUrl ?? null,
    indexedAt: String(row.indexed_at),
  };
}
