import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { isWithin, readTextFile } from '../analysis/fs-safe.js';

/**
 * npm packages a rendered component imports. They are never installed: the
 * page loads them from esm.sh through an import map, at the version the
 * library's package.json asks for.
 */

export const ESM_CDN = 'https://esm.sh';
const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const SUBPATH = /^(?:\/[A-Za-z0-9._~@+-]+)*$/;
const VERSION = /^[0-9A-Za-z.^~*<>=| -]{1,64}$/;
/** React and React DOM default to this when the library does not say. */
const REACT_FALLBACK = '19';

/** `motion/react` → { name: 'motion', subpath: '/react' }; null for anything that is not an npm specifier. */
export function parseSpecifier(spec: string): { name: string; subpath: string } | null {
  const parts = spec.split('/');
  const nameParts = spec.startsWith('@') ? parts.slice(0, 2) : parts.slice(0, 1);
  const name = nameParts.join('/');
  const subpath = spec.slice(name.length);
  if (!NPM_NAME.test(name) || !SUBPATH.test(subpath)) return null;
  return { name, subpath };
}

/** A bare import: not relative, not absolute, not an alias such as `@/x` or `~/x`. */
export function isBareSpecifier(spec: string): boolean {
  return !/^(\.|\/|@\/|~\/|#)/.test(spec) && !/^[a-z]+:/i.test(spec);
}

/**
 * Versions from every package.json between the entry file and the source
 * root, nearest first, plus a pnpm catalog. Workspace and catalog references
 * resolve through the catalog when possible, else they carry no version.
 */
export function packageVersions(root: string, fromDir: string, maxBytes: number): Map<string, string> {
  const versions = new Map<string, string>();
  let catalog: Record<string, string> = {};
  const workspace = readTextFile(path.join(root, 'pnpm-workspace.yaml'), maxBytes);
  if (workspace) {
    try {
      const doc = YAML.parse(workspace) as { catalog?: Record<string, unknown> } | null;
      if (doc?.catalog && typeof doc.catalog === 'object') {
        catalog = Object.fromEntries(Object.entries(doc.catalog).filter((e): e is [string, string] => typeof e[1] === 'string'));
      }
    } catch {
      // A broken workspace file only costs versions.
    }
  }
  let dir = fromDir;
  for (let depth = 0; depth < 16 && isWithin(root, dir); depth++) {
    const text = readTextFile(path.join(dir, 'package.json'), maxBytes);
    if (text) {
      try {
        const pkg = JSON.parse(text) as Record<string, unknown>;
        for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
          const deps = pkg[field];
          if (!deps || typeof deps !== 'object') continue;
          for (const [name, raw] of Object.entries(deps as Record<string, unknown>)) {
            if (versions.has(name) || typeof raw !== 'string') continue;
            const version = raw.startsWith('catalog:') ? catalog[name] : raw;
            if (version && VERSION.test(version) && !/^(workspace|file|link|git|http)/.test(version)) versions.set(name, version.trim());
          }
        }
      } catch {
        // Ignore malformed package.json files.
      }
    }
    if (dir === root) break;
    dir = path.dirname(dir);
  }
  return versions;
}

/**
 * The import map for a page. React and React DOM are shared: every other
 * package marks them external so all modules use one React.
 */
export function importMap(specifiers: Iterable<string>, versions: Map<string, string>): Record<string, string> {
  const at = (name: string) => {
    const version = versions.get(name) ?? (name === 'react' || name === 'react-dom' ? versions.get('react') ?? REACT_FALLBACK : undefined);
    return version ? `@${encodeURIComponent(version)}` : '';
  };
  const imports: Record<string, string> = {};
  const all = new Set([...specifiers, 'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client']);
  for (const spec of all) {
    const parsed = parseSpecifier(spec);
    if (!parsed) continue;
    const { name, subpath } = parsed;
    const external = name === 'react' ? '' : name === 'react-dom' ? '?external=react' : '?external=react,react-dom';
    imports[spec] = `${ESM_CDN}/${name}${at(name)}${subpath}${external}`;
  }
  return imports;
}

/** Nearest directory at or above `fromDir` (inside `root`) that has one of `names`. */
export function nearestWith(root: string, fromDir: string, names: string[]): string | null {
  let dir = fromDir;
  for (let depth = 0; depth < 16 && isWithin(root, dir); depth++) {
    if (names.some((n) => fs.existsSync(path.join(dir, n)))) return dir;
    if (dir === root) break;
    dir = path.dirname(dir);
  }
  return null;
}

export interface WorkspacePackage {
  dir: string;
  exports: unknown;
}

/**
 * Packages of the monorepo around `fromDir`, by name. Monorepos import their
 * own packages by name (`@workspace/ui/lib/utils`); those are local files,
 * not npm packages. Reads the nearest `pnpm-workspace.yaml` or `workspaces`
 * field and expands simple globs (`packages/*`) one level deep.
 */
export function workspacePackages(root: string, fromDir: string, maxBytes: number): Map<string, WorkspacePackage> {
  const found = new Map<string, WorkspacePackage>();
  let dir = fromDir;
  for (let depth = 0; depth < 16 && isWithin(root, dir); depth++) {
    let globs: string[] = [];
    const pnpm = readTextFile(path.join(dir, 'pnpm-workspace.yaml'), maxBytes);
    if (pnpm) {
      try {
        const doc = YAML.parse(pnpm) as { packages?: unknown } | null;
        if (Array.isArray(doc?.packages)) globs = doc.packages.filter((g): g is string => typeof g === 'string');
      } catch {
        // Ignore a broken workspace file.
      }
    }
    if (!globs.length) {
      const text = readTextFile(path.join(dir, 'package.json'), maxBytes);
      try {
        const ws = text ? (JSON.parse(text) as { workspaces?: unknown }).workspaces : undefined;
        const list = Array.isArray(ws) ? ws : ws && typeof ws === 'object' ? (ws as { packages?: unknown }).packages : undefined;
        if (Array.isArray(list)) globs = list.filter((g): g is string => typeof g === 'string');
      } catch {
        // Ignore malformed package.json files.
      }
    }
    for (const glob of globs.slice(0, 50)) {
      if (glob.startsWith('!') || glob.includes('..')) continue;
      const clean = glob.replace(/\/\*\*?$/, '');
      const wildcard = clean !== glob;
      const base = path.join(dir, clean);
      if (!isWithin(root, base)) continue;
      let dirs: string[] = [];
      if (wildcard) {
        try {
          dirs = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).slice(0, 200).map((e) => path.join(base, e.name));
        } catch {
          continue;
        }
      } else dirs = [base];
      for (const pkgDir of dirs) {
        const text = readTextFile(path.join(pkgDir, 'package.json'), maxBytes);
        if (!text) continue;
        try {
          const pkg = JSON.parse(text) as { name?: unknown; exports?: unknown };
          if (typeof pkg.name === 'string' && !found.has(pkg.name)) found.set(pkg.name, { dir: pkgDir, exports: pkg.exports });
        } catch {
          // Ignore malformed package.json files.
        }
      }
    }
    if (dir === root) break;
    dir = path.dirname(dir);
  }
  return found;
}

/** A condition-object target: prefer source-like conditions, never `types`. */
function pickTarget(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(pickTarget).find((v) => v) ?? null;
  if (value && typeof value === 'object') {
    const map = value as Record<string, unknown>;
    for (const key of ['source', 'browser', 'import', 'module', 'style', 'default', 'require']) {
      if (key in map) {
        const picked = pickTarget(map[key]);
        if (picked) return picked;
      }
    }
  }
  return null;
}

/** Files to try, relative to the package directory, for `subpath` (`''` or `/lib/utils`). */
export function workspaceTargets(pkg: WorkspacePackage, subpath: string): string[] {
  const key = '.' + subpath;
  const out: string[] = [];
  const exp = pkg.exports;
  if (typeof exp === 'string' || Array.isArray(exp)) {
    if (!subpath) out.push(pickTarget(exp) ?? '');
  } else if (exp && typeof exp === 'object') {
    const map = exp as Record<string, unknown>;
    const isConditions = !Object.keys(map).some((k) => k.startsWith('.'));
    if (isConditions && !subpath) out.push(pickTarget(map) ?? '');
    else if (key in map) out.push(pickTarget(map[key]) ?? '');
    else {
      for (const [pattern, target] of Object.entries(map)) {
        const star = pattern.indexOf('*');
        if (star < 0) continue;
        const prefix = pattern.slice(0, star);
        const suffix = pattern.slice(star + 1);
        if (key.startsWith(prefix) && key.endsWith(suffix) && key.length >= prefix.length + suffix.length) {
          const match = key.slice(prefix.length, key.length - suffix.length);
          const picked = pickTarget(target);
          if (picked) out.push(picked.replace('*', match));
        }
      }
    }
  }
  out.push('.' + (subpath || '/index'), './src' + (subpath || '/index'));
  return out.filter((t) => t && !t.split('/').includes('..')).map((t) => (t.startsWith('./') ? t : './' + t.replace(/^\/+/, '')));
}
