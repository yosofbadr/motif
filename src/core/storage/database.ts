import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MotifError } from '../../shared/errors.js';

/**
 * Ordered schema migrations. Each entry moves the schema from version
 * `index` to `index + 1`. Never edit a released migration; append a new one.
 */
export const MIGRATIONS: string[] = [
  /* v1: initial schema */ `
  CREATE TABLE sources (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('git', 'local', 'registry')),
    origin TEXT NOT NULL,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '{}',
    revision TEXT,
    status TEXT NOT NULL,
    status_message TEXT,
    license TEXT,
    component_count INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    fetched_at TEXT,
    indexed_at TEXT,
    index_fingerprint TEXT
  );
  CREATE UNIQUE INDEX sources_origin ON sources(origin);

  CREATE TABLE components (
    rowid INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    category TEXT,
    framework TEXT NOT NULL,
    language TEXT NOT NULL,
    license_spdx TEXT,
    license_name TEXT,
    engines TEXT NOT NULL DEFAULT '',
    confidence REAL NOT NULL,
    detection_method TEXT NOT NULL,
    record TEXT NOT NULL,
    record_hash TEXT NOT NULL,
    indexed_at TEXT NOT NULL,
    UNIQUE (source_id, key)
  );
  CREATE INDEX components_source ON components(source_id);
  CREATE INDEX components_category ON components(category);
  CREATE INDEX components_framework ON components(framework);

  -- Full-text index. rowid matches components.rowid.
  CREATE VIRTUAL TABLE components_fts USING fts5(
    name, keywords, description, tags, category, dependencies, docs, path,
    tokenize = 'porter unicode61 remove_diacritics 2'
  );

  CREATE TRIGGER components_fts_delete AFTER DELETE ON components BEGIN
    DELETE FROM components_fts WHERE rowid = old.rowid;
  END;

  -- Assigned component IDs. Kept after a component disappears so the same
  -- natural key always gets the same ID back.
  CREATE TABLE component_ids (
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    id TEXT NOT NULL,
    PRIMARY KEY (source_id, key)
  );
  CREATE UNIQUE INDEX component_ids_id ON component_ids(id);

  -- Per-file analysis cache used for incremental reindexing.
  CREATE TABLE file_cache (
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime_ms INTEGER NOT NULL,
    hash TEXT NOT NULL,
    analyzer_version INTEGER NOT NULL,
    analysis TEXT NOT NULL,
    PRIMARY KEY (source_id, path)
  );
  `,
  /* v2: shortlists shared between the user and coding agents */ `
  -- A task plus candidate components. Agents propose them for the user to
  -- pick from; agent choices and user picks are recorded the same way.
  CREATE TABLE shortlists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT,
    created_by TEXT NOT NULL CHECK (created_by IN ('agent', 'user')),
    origin TEXT NOT NULL CHECK (origin IN ('proposal', 'agent-choice', 'user')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'picked', 'rejected')),
    picked_component_id TEXT,
    decided_by TEXT CHECK (decided_by IN ('agent', 'user')),
    note TEXT,
    agent TEXT,
    project TEXT,
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE INDEX shortlists_status ON shortlists(status, id);

  -- Items keep a snapshot of name and library, so a shortlist stays readable
  -- after its components are reindexed away. component_id is not a foreign key.
  CREATE TABLE shortlist_items (
    shortlist_id INTEGER NOT NULL REFERENCES shortlists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    component_id TEXT NOT NULL,
    name TEXT NOT NULL,
    library TEXT NOT NULL,
    reason TEXT,
    PRIMARY KEY (shortlist_id, position),
    UNIQUE (shortlist_id, component_id)
  );
  `,
  /* v3: favourites */ `
  -- Components the user starred. Like shortlist items, a favourite keeps a
  -- snapshot of name and library and is not a foreign key, so it survives a
  -- reindex that drops the component.
  CREATE TABLE favourites (
    component_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    library TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL
  );
  `,
  /* v4: demo pages for preview capture */ `
  -- Rules that turn a component into the URL of its demo page. Rules of one
  -- source are tried in position order; built-in presets come after them.
  CREATE TABLE demo_rules (
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    url TEXT NOT NULL,
    match TEXT,
    preview TEXT,
    hide TEXT,
    PRIMARY KEY (source_id, position)
  );

  -- A demo URL set for one component. Wins over every rule.
  CREATE TABLE demo_urls (
    component_id TEXT PRIMARY KEY,
    url TEXT NOT NULL
  );
  `,
  /* v5: semantic search */ `
  -- One vector per component from a local text embedding model. Keyed by
  -- component id, not rowid, so a reindex that keeps the text keeps the
  -- vector. \`hash\` is the hash of the embedded text.
  CREATE TABLE embeddings (
    component_id TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    hash TEXT NOT NULL,
    vector BLOB NOT NULL
  );

  -- Vectors of recent queries, so paging through results and repeating a
  -- search do not load the model again.
  CREATE TABLE query_vectors (
    model TEXT NOT NULL,
    query TEXT NOT NULL,
    vector BLOB NOT NULL,
    used_at TEXT NOT NULL,
    PRIMARY KEY (model, query)
  );
  `,
  /* v6: failed clip recordings */ `
  -- Components whose demo page could not be recorded. Automatic recording
  -- skips them, so a broken page is not retried on every run; naming the
  -- component or --force records it again.
  CREATE TABLE clip_failures (
    component_id TEXT PRIMARY KEY,
    message TEXT NOT NULL,
    failed_at TEXT NOT NULL
  );
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export function openDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(file);
  } catch (error) {
    throw new MotifError('STORAGE', `Cannot open database at ${file}`, { cause: error });
  }
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  migrate(db);
  return db;
}

export function schemaVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  return row?.user_version ?? 0;
}

export function migrate(db: DatabaseSync, migrations: string[] = MIGRATIONS): number {
  const current = schemaVersion(db);
  if (current > migrations.length) {
    throw new MotifError(
      'STORAGE',
      `Database schema version ${current} is newer than this version of motif supports (${migrations.length}).`,
      { hint: 'Upgrade motif, or point MOTIF_HOME at a different directory.' },
    );
  }
  for (let version = current; version < migrations.length; version++) {
    db.exec('BEGIN');
    try {
      db.exec(migrations[version]!);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new MotifError('STORAGE', `Migration to schema v${version + 1} failed`, { cause: error });
    }
  }
  return schemaVersion(db);
}

/** Run `fn` inside a transaction. Nested calls join the outer transaction. */
const openTransactions = new WeakSet<DatabaseSync>();

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  if (openTransactions.has(db)) return fn();
  db.exec('BEGIN IMMEDIATE');
  openTransactions.add(db);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    openTransactions.delete(db);
  }
}
