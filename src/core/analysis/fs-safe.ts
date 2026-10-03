import fs from 'node:fs';
import path from 'node:path';
import picomatch from 'picomatch';
import { MotifError } from '../../shared/errors.js';
import type { Limits } from '../config.js';

export interface FileEntry {
  /** POSIX path relative to the scan root. */
  path: string;
  size: number;
  mtimeMs: number;
}

export interface WalkResult {
  files: FileEntry[];
  /** True when the walk stopped early because a limit was reached. */
  truncated: boolean;
  /** Symlinks that were skipped. They are never followed. */
  skippedSymlinks: number;
  warnings: string[];
}

/** Directory names that never contain source worth indexing. */
export const ALWAYS_IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.turbo',
  '.vercel',
  '.netlify',
  '.cache',
  '.parcel-cache',
  'coverage',
  '.idea',
  '.vscode',
  '__pycache__',
  'bower_components',
  'jspm_packages',
  '.shadcn',
]);

const INDEXED_EXTENSIONS = new Set([
  '.tsx',
  '.jsx',
  '.ts',
  '.js',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  '.vue',
  '.svelte',
  '.astro',
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.md',
  '.mdx',
  '.json',
  '.glsl',
  '.frag',
  '.vert',
]);

const LICENSE_NAME = /^(licen[cs]e|copying|notice)([.-].*)?$/i;

export function isIndexedFileName(name: string): boolean {
  if (LICENSE_NAME.test(name)) return true;
  if (name.endsWith('.min.js') || name.endsWith('.min.css') || name.endsWith('.map')) return false;
  if (name === 'package-lock.json' || name === 'pnpm-lock.yaml' || name === 'yarn.lock') return false;
  return INDEXED_EXTENSIONS.has(path.extname(name).toLowerCase());
}

export interface WalkOptions {
  limits: Limits;
  exclude?: string[];
  include?: string[];
}

/**
 * Walk a directory tree without following symlinks.
 *
 * Only files with indexable extensions are returned. Binary assets, lock
 * files and well-known build or dependency directories are skipped.
 */
export function walkTree(root: string, options: WalkOptions): WalkResult {
  const { limits } = options;
  const excludeMatch = options.exclude?.length ? picomatch(options.exclude, { dot: true }) : null;
  const includeMatch = options.include?.length ? picomatch(options.include, { dot: true }) : null;
  const result: WalkResult = { files: [], truncated: false, skippedSymlinks: 0, warnings: [] };

  const stack: { abs: string; rel: string; depth: number }[] = [{ abs: root, rel: '', depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current.abs, { withFileTypes: true });
    } catch (error) {
      result.warnings.push(`Cannot read directory ${current.rel || '.'}: ${(error as Error).message}`);
      continue;
    }
    // Sort for deterministic output regardless of filesystem order.
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const subdirs: { abs: string; rel: string; depth: number }[] = [];
    for (const entry of entries) {
      const rel = current.rel ? `${current.rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        result.skippedSymlinks++;
        continue;
      }
      if (entry.isDirectory()) {
        if (ALWAYS_IGNORED_DIRS.has(entry.name)) continue;
        if (excludeMatch && (excludeMatch(rel) || excludeMatch(`${rel}/`))) continue;
        if (current.depth + 1 > limits.maxDepth) {
          result.warnings.push(`Skipped ${rel}: deeper than ${limits.maxDepth} levels`);
          continue;
        }
        subdirs.push({ abs: path.join(current.abs, entry.name), rel, depth: current.depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      if (!isIndexedFileName(entry.name)) continue;
      if (excludeMatch?.(rel)) continue;
      if (includeMatch && !includeMatch(rel) && !LICENSE_NAME.test(entry.name)) continue;
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(path.join(current.abs, entry.name));
      } catch {
        continue;
      }
      result.files.push({ path: rel, size: stat.size, mtimeMs: Math.trunc(stat.mtimeMs) });
      if (result.files.length >= limits.maxFiles) {
        result.truncated = true;
        result.warnings.push(`Stopped after ${limits.maxFiles} files. Use --exclude or --subdir to narrow the source.`);
        return finish(result);
      }
    }
    // Push in reverse so the stack pops directories in sorted order.
    for (let i = subdirs.length - 1; i >= 0; i--) stack.push(subdirs[i]!);
  }
  return finish(result);
}

function finish(result: WalkResult): WalkResult {
  result.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return result;
}

/**
 * Validate a source-relative path that came from untrusted metadata
 * (registry `path` fields, CLI arguments) and return its absolute location.
 * Rejects absolute paths, `..` segments, NUL bytes and anything whose real
 * path leaves `root`, including through symlinks.
 */
export function resolveInside(root: string, relative: string): string {
  if (relative.includes('\0')) throw new MotifError('UNSAFE_PATH', 'Path contains a NUL byte.');
  const normalized = relative.replace(/\\/g, '/');
  if (path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized) || normalized.startsWith('/')) {
    throw new MotifError('UNSAFE_PATH', `Absolute paths are not allowed: ${relative}`);
  }
  const segments = normalized.split('/');
  if (segments.includes('..')) throw new MotifError('UNSAFE_PATH', `Path escapes the source root: ${relative}`);
  const absolute = path.resolve(root, ...segments.filter((segment) => segment && segment !== '.'));
  const rootReal = fs.realpathSync(root);
  let targetReal: string;
  try {
    targetReal = fs.realpathSync(absolute);
  } catch {
    // Not existing yet: check the lexical location instead.
    targetReal = absolute;
    if (!isWithin(path.resolve(root), targetReal)) {
      throw new MotifError('UNSAFE_PATH', `Path escapes the source root: ${relative}`);
    }
    return absolute;
  }
  if (!isWithin(rootReal, targetReal)) {
    throw new MotifError('UNSAFE_PATH', `Path resolves outside the source root: ${relative}`);
  }
  return absolute;
}

/** Like `resolveInside`, but returns null instead of throwing. */
export function tryResolveInside(root: string, relative: string): string | null {
  try {
    return resolveInside(root, relative);
  } catch {
    return null;
  }
}

export function isWithin(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Read a text file that is known to be inside the root, enforcing a size cap. */
export function readTextFile(absolute: string, maxBytes: number): string | null {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(absolute);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size > maxBytes) return null;
  const buffer = fs.readFileSync(absolute);
  // Treat files with NUL bytes in the first 8 KB as binary.
  if (buffer.subarray(0, 8192).includes(0)) return null;
  return buffer.toString('utf8');
}
