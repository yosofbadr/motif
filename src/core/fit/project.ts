import fs from 'node:fs';
import path from 'node:path';
import { MotifError } from '../../shared/errors.js';
import { parseJsonc } from '../../shared/jsonc.js';
import { isWithin, readTextFile } from '../analysis/fs-safe.js';
import { enginesForPackages } from '../analysis/signals.js';

/**
 * Reads what a project already has. Only a short list of manifest files is
 * opened, never through a link to a file, and nothing in the project is run
 * or written.
 */

const MAX_BYTES = 1024 * 1024;
const MAX_LEVELS = 12;
const LOCKFILES = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
] as const;
/** Checked in order, so a meta-framework's own package does not hide the one it is built on. */
const FRAMEWORKS = [
  ['svelte', 'svelte'],
  ['vue', 'vue'],
  ['nuxt', 'vue'],
  ['solid-js', 'solid'],
  ['@angular/core', 'angular'],
  ['react', 'react'],
  ['next', 'react'],
] as const;
const SOURCE_FILE = ['.tsx', '.ts', '.jsx', '.js', '.vue', '.svelte', '.css', ''];

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface ShadcnAliases {
  components?: string;
  ui?: string;
  utils?: string;
  lib?: string;
  hooks?: string;
}

export interface Project {
  /** Folder of the nearest package.json. */
  dir: string;
  /** Top of the workspace, or `dir`. Aliases may point anywhere below it. */
  root: string;
  name: string | null;
  packageManager: PackageManager | null;
  frameworks: string[];
  typescript: boolean;
  engines: string[];
  /** Aliases from components.json, when the project uses shadcn. */
  shadcn: ShadcnAliases | null;
  /** Import patterns from tsconfig or jsconfig, such as `@/*`, with absolute targets. */
  paths: { pattern: string; targets: string[] }[];
  /** Declared packages with their ranges. */
  declared: Map<string, string>;
  notes: string[];
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function readObject(file: string, notes?: string[]): Json | null {
  const text = readTextFile(file, MAX_BYTES);
  if (text === null) return null;
  try {
    const value = parseJsonc(text);
    if (isObject(value)) return value;
  } catch {
    // Reported below.
  }
  notes?.push(`${path.basename(file)} is not valid JSON, so it was ignored.`);
  return null;
}

function dependenciesOf(manifest: Json): Map<string, string> {
  const all = new Map<string, string>();
  for (const field of ['peerDependencies', 'devDependencies', 'dependencies']) {
    const block = manifest[field];
    if (!isObject(block)) continue;
    for (const [name, range] of Object.entries(block)) if (typeof range === 'string') all.set(name, range);
  }
  return all;
}

const frameworksOf = (declared: Map<string, string>): string[] => [...new Set(FRAMEWORKS.filter(([pkg]) => declared.has(pkg)).map(([, framework]) => framework))];

function ancestors(start: string): string[] {
  const dirs = [start];
  while (dirs.length < MAX_LEVELS && path.dirname(dirs.at(-1)!) !== dirs.at(-1)) dirs.push(path.dirname(dirs.at(-1)!));
  return dirs;
}

const has = (dir: string, name: string): boolean => fs.existsSync(path.join(dir, name));

/** The workspace this package belongs to: the nearest folder upwards that declares one, or holds the lockfile. */
function workspaceRoot(dir: string): string {
  for (const candidate of ancestors(dir)) {
    if (has(candidate, 'pnpm-workspace.yaml') || LOCKFILES.some(([name]) => has(candidate, name))) return candidate;
    if (readObject(path.join(candidate, 'package.json'))?.workspaces || has(candidate, '.git')) return candidate;
  }
  return dir;
}

/** Folders of a workspace that hold an app, to point at when only the root was given. */
function appsIn(root: string): string[] {
  const found: string[] = [];
  for (const group of ['apps', 'packages']) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(path.join(root, group)).sort().slice(0, 100);
    } catch {
      continue;
    }
    for (const name of names) {
      const manifest = readObject(path.join(root, group, name, 'package.json'));
      if (manifest && frameworksOf(dependenciesOf(manifest)).length) found.push(`${group}/${name}`);
    }
  }
  return found;
}

/** `compilerOptions.paths` of a config, or of the config it extends. */
function pathsOf(file: string, root: string, depth = 0): Project['paths'] {
  const config = readObject(file);
  if (!config) return [];
  const options = isObject(config.compilerOptions) ? config.compilerOptions : {};
  if (isObject(options.paths)) {
    const base = path.resolve(path.dirname(file), typeof options.baseUrl === 'string' ? options.baseUrl : '.');
    return Object.entries(options.paths).flatMap(([pattern, targets]) => {
      const inside = (Array.isArray(targets) ? targets : []).filter((t): t is string => typeof t === 'string' && !t.includes('\0')).map((t) => path.resolve(base, t)).filter((t) => isWithin(root, t));
      return inside.length ? [{ pattern, targets: inside }] : [];
    });
  }
  const parents = [config.extends].flat().filter((e): e is string => typeof e === 'string' && /^\.{1,2}\//.test(e));
  for (const parent of parents.reverse()) {
    const target = path.resolve(path.dirname(file), parent.endsWith('.json') ? parent : `${parent}.json`);
    if (depth >= 4 || !isWithin(root, target)) continue;
    const paths = pathsOf(target, root, depth + 1);
    if (paths.length) return paths;
  }
  return [];
}

export function readProject(start: string): Project {
  let from: string;
  try {
    from = fs.realpathSync(start);
  } catch {
    throw new MotifError('NOT_FOUND', `Project folder not found: ${start}`, { hint: 'Pass the folder of the app that will use the component.' });
  }
  const dir = ancestors(from).find((d) => fs.existsSync(path.join(d, 'package.json')));
  if (!dir) throw new MotifError('NOT_FOUND', `No package.json in ${from} or above it.`, { hint: 'Pass the folder of the app that will use the component.' });

  const notes: string[] = [];
  const manifest = readObject(path.join(dir, 'package.json'), notes) ?? {};
  const declared = dependenciesOf(manifest);
  const root = workspaceRoot(dir);
  const frameworks = frameworksOf(declared);
  if (!frameworks.length) {
    const apps = appsIn(dir);
    if (apps.length) notes.push(`This is the top of a workspace. Check one of its packages instead: ${apps.slice(0, 8).join(', ')}.`);
  }

  const pinned = typeof manifest.packageManager === 'string' ? /^(npm|pnpm|yarn|bun)@/.exec(manifest.packageManager)?.[1] : undefined;
  const lock = LOCKFILES.find(([name]) => has(dir, name)) ?? LOCKFILES.find(([name]) => has(root, name));
  const components = readObject(path.join(dir, 'components.json'), notes);
  const aliases = isObject(components?.aliases) ? components.aliases : {};
  const paths = ['tsconfig.json', 'tsconfig.app.json', 'jsconfig.json'].map((name) => pathsOf(path.join(dir, name), root)).find((p) => p.length) ?? [];

  return {
    dir,
    root,
    name: typeof manifest.name === 'string' ? manifest.name : null,
    packageManager: (pinned as PackageManager | undefined) ?? lock?.[1] ?? null,
    frameworks,
    typescript: declared.has('typescript') || has(dir, 'tsconfig.json'),
    engines: enginesForPackages(declared.keys()),
    shadcn: components ? (Object.fromEntries(Object.entries(aliases).filter(([, v]) => typeof v === 'string')) as ShadcnAliases) : null,
    paths,
    declared,
    notes,
  };
}

const PACKAGE_NAME = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
export const isPackageName = (name: string): boolean => name.length <= 214 && PACKAGE_NAME.test(name);

/** The version in node_modules, else the declared range, else null. */
export function versionIn(project: Project, name: string): { version: string; installed: boolean } | null {
  if (!isPackageName(name)) return null;
  for (const dir of ancestors(project.dir)) {
    if (!isWithin(project.root, dir)) break;
    const version = readObject(path.join(dir, 'node_modules', ...name.split('/'), 'package.json'))?.version;
    if (typeof version === 'string' && /^\d[\w.+-]{0,60}$/.test(version)) return { version, installed: true };
  }
  const range = project.declared.get(name);
  return range === undefined ? null : { version: range, installed: false };
}

/** The installed version of a framework the project does not declare itself, as when React comes with another package. */
export function undeclaredFramework(project: Project, framework: string): string | null {
  for (const [name, of] of FRAMEWORKS) {
    const found = of === framework ? versionIn(project, name) : null;
    if (found) return `${name} ${found.version}`;
  }
  return null;
}

/** Where an aliased import points in this project. `known` is false when no alias covers it. */
export function findImport(project: Project, specifier: string): { known: boolean; file: string | null } {
  let known = false;
  const matches = project.paths
    .map(({ pattern, targets }) => ({ prefix: pattern.replace(/\*$/, ''), wild: pattern.endsWith('*'), targets }))
    .filter(({ prefix, wild }) => (wild ? specifier.startsWith(prefix) : specifier === prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length);
  for (const { prefix, wild, targets } of matches) {
    known = true;
    for (const target of targets) {
      const base = wild ? path.resolve(target.replace(/\*$/, ''), specifier.slice(prefix.length)) : target;
      if (!isWithin(project.root, base)) continue;
      for (const candidate of [base, path.join(base, 'index')]) {
        for (const ext of SOURCE_FILE) {
          if (fs.statSync(candidate + ext, { throwIfNoEntry: false })?.isFile()) return { known, file: candidate + ext };
        }
      }
    }
  }
  return { known, file: null };
}
