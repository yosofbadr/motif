import { createHash } from 'node:crypto';
import path from 'node:path';
import type { Limits } from '../config.js';
import type { LicenseInfo } from '../../shared/types.js';
import { analyzeCode, type CodeAnalysis } from './code.js';
import { analyzeDoc, type DocAnalysis } from './docs.js';
import { readTextFile, tryResolveInside, type FileEntry } from './fs-safe.js';
import { classifyLicenseText, isLicenseFileName, licenseFromPackageJson, licenseFromReadme } from './license.js';
import { readPnpmCatalog, resolveRange } from './pnpm-catalog.js';
import { detectSignals } from './signals.js';

/** Bump when analysis output changes so cached results are recomputed. */
export const ANALYZER_VERSION = 5;

export interface StyleAnalysis {
  kind: 'style';
  signals: string[];
}

export type FileAnalysis = CodeAnalysis | DocAnalysis | StyleAnalysis;

export interface CacheEntry {
  size: number;
  mtimeMs: number;
  hash: string;
  analyzerVersion: number;
  analysis: string;
}

export interface PackageScope {
  /** Directory of the package.json, '' for the root. */
  dir: string;
  name: string | null;
  dependencies: Record<string, string>;
  license: LicenseInfo | null;
}

export const CODE_EXTENSIONS = new Set(['.tsx', '.jsx', '.ts', '.js', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro']);
export const COMPONENT_EXTENSIONS = new Set(['.tsx', '.jsx', '.vue', '.svelte', '.astro', '.js', '.ts']);
export const STYLE_EXTENSIONS = new Set(['.css', '.scss', '.sass', '.less']);
export const DOC_EXTENSIONS = new Set(['.md', '.mdx']);

export function extOf(p: string): string {
  const base = p.slice(p.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

export function baseOf(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1);
}

export function dirOf(p: string): string {
  const index = p.lastIndexOf('/');
  return index < 0 ? '' : p.slice(0, index);
}

/** File name without its extension and secondary suffixes like `.stories` or `.module`. */
export function stemOf(p: string): string {
  return baseOf(p).replace(/\.[^.]+$/, '').replace(/\.(stories|story|demo|example|module|test|spec|client|server)$/i, '');
}

/**
 * Read-only view of one scanned source tree. Detectors use it to read files
 * and get cached analyses; they never touch the filesystem directly.
 */
export class Workspace {
  readonly root: string;
  readonly files: FileEntry[];
  readonly limits: Limits;
  readonly fileSet: Set<string>;
  readonly byBase = new Map<string, string[]>();
  readonly byDir = new Map<string, string[]>();
  readonly scopes: PackageScope[] = [];
  /** Licence files by directory. */
  readonly licenseFiles = new Map<string, LicenseInfo>();
  readonly warnings: string[] = [];
  private readonly entries: Map<string, FileEntry>;
  private readonly analyses = new Map<string, FileAnalysis | null>();
  private readonly texts = new Map<string, string | null>();
  private readonly cache: Map<string, CacheEntry>;
  /** Cache entries to persist after indexing (analysed files only). */
  readonly usedCache = new Map<string, CacheEntry & { path: string }>();
  analyzedCount = 0;
  private readonly upstream: (p: string) => string | undefined;
  private readonly jsonCache = new Map<string, unknown>();

  constructor(input: {
    root: string;
    files: FileEntry[];
    limits: Limits;
    cache?: Map<string, CacheEntry>;
    upstream?: (p: string) => string | undefined;
  }) {
    this.root = input.root;
    this.files = input.files;
    this.limits = input.limits;
    this.cache = input.cache ?? new Map();
    this.upstream = input.upstream ?? (() => undefined);
    this.fileSet = new Set(input.files.map((f) => f.path));
    this.entries = new Map(input.files.map((f) => [f.path, f]));
    for (const file of input.files) {
      const base = baseOf(file.path);
      pushTo(this.byBase, base, file.path);
      pushTo(this.byDir, dirOf(file.path), file.path);
    }
    this.loadPackagesAndLicenses();
  }

  has(p: string): boolean {
    return this.fileSet.has(p);
  }

  entry(p: string): FileEntry | undefined {
    return this.entries.get(p);
  }

  upstreamUrl(p: string): string | undefined {
    return this.upstream(p);
  }

  /** Read a file inside the workspace. Returns null for missing, binary, oversized or unsafe paths. */
  read(p: string): string | null {
    if (this.texts.has(p)) return this.texts.get(p)!;
    let text: string | null = null;
    if (this.fileSet.has(p)) {
      const absolute = tryResolveInside(this.root, p);
      text = absolute ? readTextFile(absolute, this.limits.maxFileBytes) : null;
    }
    this.texts.set(p, text);
    return text;
  }

  readJson(p: string): unknown {
    if (this.jsonCache.has(p)) return this.jsonCache.get(p);
    const entry = this.entries.get(p);
    let value: unknown = undefined;
    if (entry && entry.size <= this.limits.maxRegistryBytes) {
      const absolute = tryResolveInside(this.root, p);
      const text = absolute ? readTextFile(absolute, this.limits.maxRegistryBytes) : null;
      if (text != null) {
        try {
          value = JSON.parse(text);
        } catch {
          this.warnings.push(`Invalid JSON: ${p}`);
        }
      }
    }
    this.jsonCache.set(p, value);
    return value;
  }

  /**
   * Analysis for a code, style or doc file, from the cache when the file is
   * unchanged. `content` overrides the file content (embedded registry files).
   */
  analysis(p: string, content?: { key: string; text: string }): FileAnalysis | null {
    const cacheKey = content ? `${p}#${content.key}` : p;
    if (this.analyses.has(cacheKey)) return this.analyses.get(cacheKey)!;
    const ext = content ? extOf(content.key) : extOf(p);
    const kind = CODE_EXTENSIONS.has(ext) ? 'code' : STYLE_EXTENSIONS.has(ext) ? 'style' : DOC_EXTENSIONS.has(ext) ? 'doc' : null;
    if (!kind) {
      this.analyses.set(cacheKey, null);
      return null;
    }
    const entry = this.entries.get(p);
    const cached = this.cache.get(cacheKey);
    if (entry && cached && cached.analyzerVersion === ANALYZER_VERSION && cached.size === entry.size && cached.mtimeMs === entry.mtimeMs) {
      return this.remember(cacheKey, cached, JSON.parse(cached.analysis) as FileAnalysis);
    }
    const text = content ? content.text : this.read(p);
    if (text == null || text.length > this.limits.maxFileBytes) {
      this.analyses.set(cacheKey, null);
      return null;
    }
    const hash = createHash('sha1').update(text).digest('hex');
    if (cached && cached.analyzerVersion === ANALYZER_VERSION && cached.hash === hash) {
      return this.remember(cacheKey, { ...cached, size: entry?.size ?? 0, mtimeMs: entry?.mtimeMs ?? 0 }, JSON.parse(cached.analysis) as FileAnalysis);
    }
    let analysis: FileAnalysis;
    if (kind === 'code') analysis = analyzeCode(content ? content.key : p, text);
    else if (kind === 'doc') analysis = analyzeDoc(text);
    else analysis = { kind: 'style', signals: detectSignals(text) };
    this.analyzedCount++;
    return this.remember(
      cacheKey,
      { size: entry?.size ?? 0, mtimeMs: entry?.mtimeMs ?? 0, hash, analyzerVersion: ANALYZER_VERSION, analysis: JSON.stringify(analysis) },
      analysis,
    );
  }

  private remember(key: string, entry: CacheEntry, analysis: FileAnalysis): FileAnalysis {
    this.analyses.set(key, analysis);
    this.usedCache.set(key, { ...entry, path: key });
    return analysis;
  }

  code(p: string, content?: { key: string; text: string }): CodeAnalysis | null {
    const analysis = this.analysis(p, content);
    return analysis?.kind === 'code' ? analysis : null;
  }

  doc(p: string): DocAnalysis | null {
    const analysis = this.analysis(p);
    return analysis?.kind === 'doc' ? analysis : null;
  }

  /** Nearest package.json scope that contains `p`. */
  scopeOf(p: string): PackageScope | null {
    let best: PackageScope | null = null;
    for (const scope of this.scopes) {
      if (scope.dir === '' || p === scope.dir || p.startsWith(`${scope.dir}/`)) {
        if (!best || scope.dir.length > best.dir.length) best = scope;
      }
    }
    return best;
  }

  /** Nearest licence for a path: licence file, then package.json, then the root README. */
  licenseFor(p: string): LicenseInfo | null {
    let dir = dirOf(p);
    for (;;) {
      const license = this.licenseFiles.get(dir);
      if (license) return license;
      const scope = this.scopes.find((s) => s.dir === dir);
      if (scope?.license) return scope.license;
      if (dir === '') break;
      dir = dirOf(dir);
    }
    return this.readmeLicense;
  }

  /** All package names declared in any package.json of the workspace. */
  readonly declaredPackages = new Set<string>();
  readonly workspacePackages = new Set<string>();
  private readmeLicense: LicenseInfo | null = null;

  private loadPackagesAndLicenses(): void {
    const catalog = readPnpmCatalog(this.root, this.limits.maxFileBytes);
    for (const file of this.files) {
      const base = baseOf(file.path);
      const dir = dirOf(file.path);
      if (base === 'package.json') {
        const json = this.readJson(file.path) as Record<string, unknown> | undefined;
        if (!json || typeof json !== 'object') continue;
        const dependencies: Record<string, string> = {};
        for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
          const deps = json[field];
          if (deps && typeof deps === 'object') {
            for (const [name, version] of Object.entries(deps as Record<string, unknown>)) {
              if (typeof version !== 'string') continue;
              this.declaredPackages.add(name);
              const range = resolveRange(name, version, catalog);
              if (range) dependencies[name] ??= range;
            }
          }
        }
        const name = typeof json.name === 'string' ? json.name : null;
        if (name) this.workspacePackages.add(name);
        this.scopes.push({ dir, name, dependencies, license: licenseFromPackageJson(json.license, file.path) });
      } else if (isLicenseFileName(base)) {
        if (this.licenseFiles.has(dir)) continue;
        const text = this.read(file.path);
        if (text) this.licenseFiles.set(dir, classifyLicenseText(text, file.path));
      }
    }
    if (!this.licenseFiles.has('')) {
      const readme = this.files.find((f) => dirOf(f.path) === '' && /^readme(\.md|\.mdx|\.markdown)?$/i.test(baseOf(f.path)));
      const text = readme ? this.read(readme.path) : null;
      if (readme && text) this.readmeLicense = licenseFromReadme(text, readme.path);
    }
  }

  /** Licence for the whole source: root licence file, root package.json or README. */
  rootLicense(): LicenseInfo | null {
    return this.licenseFiles.get('') ?? this.scopes.find((s) => s.dir === '')?.license ?? this.readmeLicense;
  }

  /** Resolve a relative import from `fromFile` to a workspace file, trying common extensions. */
  resolveImport(fromFile: string, specifier: string): string | null {
    const joined = path.posix.normalize(path.posix.join(dirOf(fromFile), specifier));
    if (joined.startsWith('..')) return null;
    return this.resolveModulePath(joined);
  }

  resolveModulePath(joined: string): string | null {
    const candidates = [joined];
    for (const ext of ['.tsx', '.ts', '.jsx', '.js', '.vue', '.svelte', '.mjs', '.css']) candidates.push(`${joined}${ext}`);
    for (const ext of ['.tsx', '.ts', '.jsx', '.js']) candidates.push(`${joined}/index${ext}`);
    return candidates.find((c) => this.fileSet.has(c)) ?? null;
  }
}

function pushTo(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
