import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, test } from 'vitest';
import { migrate, MIGRATIONS, openDatabase, schemaVersion, SCHEMA_VERSION } from '../../src/core/storage/database.js';
import { cleanupTempDirs, tempDir } from '../helpers/fixtures.js';

afterEach(cleanupTempDirs);

describe('migrations', () => {
  test('a new database reaches the latest schema with WAL and FTS5', () => {
    const db = openDatabase(path.join(tempDir(), 'm.db'));
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('wal');
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')").all() as { name: string }[]).map((r) => r.name);
    expect(tables).toEqual(expect.arrayContaining(['sources', 'components', 'components_fts']));
    db.close();
  });

  test('reopening does not re-run migrations', () => {
    const file = path.join(tempDir(), 'm.db');
    openDatabase(file).close();
    const db = openDatabase(file);
    db.exec("INSERT INTO sources (id, name, type, origin, location, status, added_at) VALUES ('keep', 'keep', 'local', '/x', '/x', 'ready', '2026-01-01')");
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(db.prepare("SELECT id FROM sources").all()).toHaveLength(1);
    db.close();
  });

  test('applies only pending migrations, in order', () => {
    const db = new DatabaseSync(':memory:');
    expect(migrate(db, MIGRATIONS.slice(0, 1))).toBe(1);
    expect(schemaVersion(db)).toBe(1);
    expect(migrate(db, [...MIGRATIONS.slice(0, 1), 'CREATE TABLE extra_test (x INTEGER);'])).toBe(2);
    expect(schemaVersion(db)).toBe(2);
    db.close();
  });

  test('a failing migration rolls back and keeps the old version', () => {
    const db = new DatabaseSync(':memory:');
    expect(() => migrate(db, ['CREATE TABLE a (x INTEGER);', 'CREATE TABLE b (; nonsense'])).toThrow();
    expect(schemaVersion(db)).toBe(1);
    db.close();
  });

  test('refuses a database from a newer version', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    expect(() => migrate(db)).toThrow(/newer/);
    db.close();
  });
});
