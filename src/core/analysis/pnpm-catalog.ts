import path from 'node:path';
import YAML from 'yaml';
import { readTextFile } from './fs-safe.js';

/** Version ranges by package. Named catalogs are keyed `name:package`. */
export type PnpmCatalog = Map<string, string>;

/** The versions pnpm-workspace.yaml declares for the whole workspace. */
export function readPnpmCatalog(root: string, maxBytes: number): PnpmCatalog {
  const versions: PnpmCatalog = new Map();
  const text = readTextFile(path.join(root, 'pnpm-workspace.yaml'), maxBytes);
  if (!text) return versions;
  const add = (block: unknown, prefix: string) => {
    if (!block || typeof block !== 'object') return;
    for (const [name, range] of Object.entries(block)) if (typeof range === 'string') versions.set(prefix + name, range);
  };
  try {
    const doc = YAML.parse(text) as { catalog?: unknown; catalogs?: Record<string, unknown> } | null;
    add(doc?.catalog, '');
    for (const [name, block] of Object.entries(doc?.catalogs ?? {})) add(block, name === 'default' ? '' : `${name}:`);
  } catch {
    // A broken workspace file only costs versions.
  }
  return versions;
}

/** The range behind `catalog:` or `catalog:react19`. Any other range is returned as it is. */
export function resolveRange(name: string, range: string, catalog: PnpmCatalog): string | undefined {
  if (!range.startsWith('catalog:')) return range;
  const from = range.slice('catalog:'.length).trim();
  return catalog.get(from && from !== 'default' ? `${from}:${name}` : name);
}
