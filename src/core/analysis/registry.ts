import path from 'node:path';
import type { ComponentFile, ComponentVariant, Dependency, FileRole } from '../../shared/types.js';
import { slugify } from '../../shared/text.js';
import { Claims, embeddedKey, type Candidate, type ComponentDetector } from './candidate.js';
import { isExamplePath } from './conventions.js';
import { baseOf, dirOf, extOf, STYLE_EXTENSIONS, type Workspace } from './workspace.js';

/** Lenient view of a shadcn registry item. Unknown fields are ignored. */
export interface RegistryItem {
  name: string;
  type?: string;
  title?: string;
  description?: string;
  dependencies?: string[];
  devDependencies?: string[];
  registryDependencies?: string[];
  files?: RegistryItemFile[];
  categories?: string[];
  cssVars?: unknown;
  css?: unknown;
  meta?: Record<string, unknown>;
}

export interface RegistryItemFile {
  path: string;
  type?: string;
  target?: string;
  content?: string;
}

const COMPONENT_TYPES = new Set(['registry:ui', 'registry:component', 'registry:block']);
const EXAMPLE_TYPES = new Set(['registry:example', 'registry:demo']);
const MAX_ITEMS = 10_000;

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((v): v is string => typeof v === 'string' && v.length < 300).slice(0, 200);
}

/** `/components/x.tsx` means the registry's root, not the disk's. */
const fromRoot = (file: string) => file.replace(/^\/+/, '');

/** Validate untrusted JSON into a registry item, or null when it is not one. */
export function parseRegistryItem(value: unknown): RegistryItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 200) return null;
  const files: RegistryItemFile[] = [];
  if (Array.isArray(raw.files)) {
    for (const file of raw.files.slice(0, 200)) {
      if (typeof file === 'string') files.push({ path: fromRoot(file) });
      else if (file && typeof file === 'object') {
        const f = file as Record<string, unknown>;
        // Some registries name only the install target.
        const at = typeof f.path === 'string' ? f.path : f.target;
        if (typeof at !== 'string') continue;
        files.push({
          path: fromRoot(at),
          type: typeof f.type === 'string' ? f.type : undefined,
          target: typeof f.target === 'string' ? fromRoot(f.target) : undefined,
          content: typeof f.content === 'string' ? f.content : undefined,
        });
      }
    }
  }
  return {
    name: raw.name.trim(),
    type: typeof raw.type === 'string' ? raw.type : undefined,
    title: typeof raw.title === 'string' ? raw.title.trim() : undefined,
    description: typeof raw.description === 'string' ? raw.description.trim() : undefined,
    dependencies: asStringArray(raw.dependencies),
    devDependencies: asStringArray(raw.devDependencies),
    registryDependencies: asStringArray(raw.registryDependencies),
    files,
    categories: asStringArray(raw.categories),
    cssVars: raw.cssVars,
    css: raw.css,
    meta: raw.meta && typeof raw.meta === 'object' ? (raw.meta as Record<string, unknown>) : undefined,
  };
}

/** Parse a `registry.json` index. Returns null if the document is not a registry. */
export function parseRegistryIndex(value: unknown): { name: string | null; homepage: string | null; items: RegistryItem[] } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.items)) return null;
  const items: RegistryItem[] = [];
  for (const item of raw.items.slice(0, MAX_ITEMS)) {
    const parsed = parseRegistryItem(item);
    if (parsed) items.push(parsed);
  }
  if (items.length === 0 && raw.items.length > 0) return null;
  return {
    name: typeof raw.name === 'string' ? raw.name : null,
    homepage: typeof raw.homepage === 'string' ? raw.homepage : null,
    items,
  };
}

export function parseDependency(spec: string): Dependency {
  const at = spec.lastIndexOf('@');
  if (at > 0) return { name: spec.slice(0, at), version: spec.slice(at + 1) || undefined };
  return { name: spec };
}

/** `@magicui/marquee`, `marquee` or `https://x.dev/r/marquee.json` -> `marquee`. */
export function registryRefName(ref: string): string {
  let name = ref.trim();
  if (/^https?:\/\//.test(name)) name = baseOf(name.split('?')[0]!).replace(/\.json$/, '');
  if (name.startsWith('@') && name.includes('/')) name = name.slice(name.indexOf('/') + 1);
  return name;
}

interface LoadedRegistry {
  path: string;
  dir: string;
  scope: string;
  name: string | null;
  items: RegistryItem[];
  standalone: boolean;
}

interface ResolvedFile {
  file: ComponentFile | null;
  method: 'direct' | 'suffix' | 'content' | 'embedded' | 'ambiguous' | 'missing' | 'unsafe';
  text?: string;
}

function roleFor(file: RegistryItemFile): FileRole {
  const ext = extOf(file.path);
  if (STYLE_EXTENSIONS.has(ext)) return 'style';
  if (file.type === 'registry:example') return 'example';
  if (file.type === 'registry:lib' || file.type === 'registry:hook' || file.type === 'registry:file') return 'related';
  return 'source';
}

function isUnsafeRelative(p: string): boolean {
  const normalized = p.replace(/\\/g, '/');
  return normalized.includes('\0') || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized) || normalized.split('/').includes('..');
}

function normalizeContent(text: string): string {
  return text.replace(/\r\n/g, '\n').trim();
}

export class RegistryDetector implements ComponentDetector {
  readonly name = 'registry';

  detect(ws: Workspace, claims: Claims): Candidate[] {
    const registries = this.loadRegistries(ws);
    if (registries.length === 0) return [];
    for (const registry of registries) {
      if (registry.standalone) claims.claimDir(registry.dir);
      else claims.claimDir(registry.scope);
    }
    const chosen = this.dedupe(ws, registries);
    const candidates: Candidate[] = [];
    const seen = new Set<string>();
    for (const registry of chosen) {
      for (const candidate of this.candidatesFor(ws, registry)) {
        if (seen.has(candidate.key)) continue;
        seen.add(candidate.key);
        candidates.push(candidate);
      }
    }
    return candidates;
  }

  private loadRegistries(ws: Workspace): LoadedRegistry[] {
    const registries: LoadedRegistry[] = [];
    for (const file of ws.byBase.get('registry.json') ?? []) {
      const index = parseRegistryIndex(ws.readJson(file));
      if (!index || index.items.length === 0) continue;
      const dir = dirOf(file);
      registries.push({ path: file, dir, scope: ws.scopeOf(file)?.dir ?? '', name: index.name, items: index.items, standalone: false });
    }
    const indexed = new Set(registries.flatMap((r) => r.items.map((item) => `${r.scope}\u0000${item.name}`)));
    for (const file of ws.byBase.get('registry-item.json') ?? []) {
      const item = parseRegistryItem(ws.readJson(file));
      if (!item) continue;
      const scope = ws.scopeOf(file)?.dir ?? '';
      if (indexed.has(`${scope}\u0000${item.name}`)) continue;
      registries.push({ path: file, dir: dirOf(file), scope, name: null, items: [item], standalone: true });
    }
    return registries;
  }

  /** Several copies of one registry (source + built output) often exist. Keep the copy whose paths resolve best. */
  private dedupe(ws: Workspace, registries: LoadedRegistry[]): LoadedRegistry[] {
    const groups = new Map<string, LoadedRegistry[]>();
    for (const registry of registries) {
      const signature = registry.standalone ? registry.path : registry.items.map((i) => i.name).sort().join('\n');
      const group = groups.get(signature);
      if (group) group.push(registry);
      else groups.set(signature, [registry]);
    }
    const chosen: LoadedRegistry[] = [];
    for (const group of groups.values()) {
      if (group.length === 1) {
        chosen.push(group[0]!);
        continue;
      }
      let best = group[0]!;
      let bestScore = -1;
      for (const registry of group) {
        let score = 0;
        for (const item of registry.items.slice(0, 40)) {
          for (const file of item.files ?? []) {
            if (isUnsafeRelative(file.path)) continue;
            if ([path.posix.join(registry.dir, file.path), path.posix.join(registry.scope, file.path), file.path].some((p) => ws.has(p))) score += 2;
          }
        }
        if (score > bestScore || (score === bestScore && registry.path.length < best.path.length)) {
          best = registry;
          bestScore = score;
        }
      }
      chosen.push(best);
    }
    return chosen.sort((a, b) => a.path.localeCompare(b.path));
  }

  private builtItem(ws: Workspace, registry: LoadedRegistry, name: string): { path: string; item: RegistryItem } | null {
    if (registry.standalone || !/^[\w.@-]+$/.test(name)) return null;
    const candidate = path.posix.join(registry.dir, `${name}.json`);
    if (!ws.has(candidate)) return null;
    const item = parseRegistryItem(ws.readJson(candidate));
    return item && item.name === name ? { path: candidate, item } : null;
  }

  private resolveFile(ws: Workspace, registry: LoadedRegistry, file: RegistryItemFile, built: { path: string; item: RegistryItem } | null, index: number): ResolvedFile {
    const embeddedText = built?.item.files?.[index]?.path === file.path ? built.item.files[index]?.content : file.content;
    const role = roleFor(file);
    const label = file.target || file.path;
    const embeddedFile = (method: ResolvedFile['method']): ResolvedFile => ({
      file: { path: built?.path ?? registry.path, role, label, embedded: { index }, upstreamUrl: ws.upstreamUrl(built?.path ?? registry.path) },
      method,
      text: embeddedText,
    });
    if (isUnsafeRelative(file.path)) {
      return embeddedText != null ? embeddedFile('embedded') : { file: null, method: 'unsafe' };
    }
    const real = (p: string, method: ResolvedFile['method']): ResolvedFile => ({
      file: { path: p, role, label: file.target ?? (p === file.path ? undefined : file.path), size: ws.entry(p)?.size, upstreamUrl: ws.upstreamUrl(p) },
      method,
    });
    for (const candidate of [path.posix.join(registry.dir, file.path), path.posix.join(registry.scope, file.path), path.posix.normalize(file.path)]) {
      if (ws.has(candidate)) return real(candidate, 'direct');
    }
    const suffix = `/${path.posix.normalize(file.path).replace(/^\.\//, '')}`;
    const matches = (ws.byBase.get(baseOf(file.path)) ?? []).filter((p) => `/${p}`.endsWith(suffix));
    if (matches.length === 1) return real(matches[0]!, 'suffix');
    if (matches.length > 1 && embeddedText != null) {
      const wanted = normalizeContent(embeddedText);
      const exact = matches.find((p) => {
        const text = ws.read(p);
        return text != null && normalizeContent(text) === wanted;
      });
      if (exact) return real(exact, 'content');
    }
    if (embeddedText != null) return embeddedFile('embedded');
    if (matches.length > 1) return { ...real(matches[0]!, 'ambiguous') };
    return { file: null, method: 'missing' };
  }

  private candidatesFor(ws: Workspace, registry: LoadedRegistry): Candidate[] {
    const components = registry.items.filter((item) => (!item.type || COMPONENT_TYPES.has(item.type)) && !isExampleItem(item));
    const examples = registry.items.filter((item) => (item.type && EXAMPLE_TYPES.has(item.type)) || ((!item.type || COMPONENT_TYPES.has(item.type)) && isExampleItem(item)));
    const libraryWords = registry.name ? [registry.name.replace(/^@/, ''), ...slugify(registry.name).split('-')] : [];

    // Group variants: items that share a title and description describe one component.
    const groups = new Map<string, RegistryItem[]>();
    for (const item of components) {
      const groupKey = `${slugify(item.title ?? item.name)}\u0000${item.description ?? ''}`;
      const group = groups.get(groupKey);
      if (group) group.push(item);
      else groups.set(groupKey, [item]);
    }

    const exampleFilesByName = this.exampleIndex(ws, registry, examples, components);
    const candidates: Candidate[] = [];
    for (const group of groups.values()) {
      const head = group[0]!;
      const displayName = head.title && group.length > 1 ? head.title : head.title ?? head.name;
      const slug = slugify(group.length > 1 ? head.title ?? head.name : head.name) || slugify(head.name);
      const variants: ComponentVariant[] = [];
      const embedded = new Map<string, { label: string; text: string }>();
      const evidence: string[] = [`${registry.standalone ? 'registry-item.json' : 'registry index'} ${registry.path}`];
      const methods = new Set<string>();

      for (const item of group) {
        const built = this.builtItem(ws, registry, item.name);
        const files: ComponentFile[] = [];
        (item.files ?? []).forEach((file, index) => {
          const resolved = this.resolveFile(ws, registry, file, built, index);
          methods.add(resolved.method);
          if (!resolved.file) return;
          files.push(resolved.file);
          if (resolved.file.embedded && resolved.text != null) {
            embedded.set(embeddedKey(resolved.file), { label: file.target || file.path, text: resolved.text });
          }
        });
        const label = variantLabel(item, group);
        variants.push({ name: item.name, label, files });
      }

      variants.sort((a, b) => variantScore(b) - variantScore(a));
      const primary = variants[0]!;
      if (primary.files.length === 0) {
        ws.warnings.push(`Registry item "${head.name}" in ${registry.path} has no files inside the source; skipped.`);
        continue;
      }
      const merged = this.mergeItems(group, (name) => this.builtItem(ws, registry, name)?.item);
      if (methods.has('content')) evidence.push('matched registry content to repository files');
      if (methods.has('embedded')) evidence.push('source taken from registry item content');
      if (methods.has('ambiguous')) evidence.push('registry path matched several files; picked the first');
      if (methods.has('missing') || methods.has('unsafe')) evidence.push('some registry file paths could not be resolved');
      if (group.length > 1) evidence.push(`${group.length} variants grouped by shared title and description`);

      const exampleFiles = group.flatMap((item) => exampleFilesByName.get(item.name) ?? []);
      const anchorFile = primary.files.find((f) => f.role === 'source' && !f.embedded) ?? primary.files.find((f) => !f.embedded);
      candidates.push({
        key: `registry:${registry.standalone ? registry.dir : registry.scope}:${slug}`,
        name: displayName,
        slug,
        title: head.title ?? displayName,
        description: merged.description ? { text: merged.description, basis: `registry item "${head.name}"` } : undefined,
        declaredCategories: merged.categories,
        keywords: merged.keywords,
        files: primary.files,
        variants: variants.length > 1 ? variants : [],
        examples: dedupeFiles(exampleFiles),
        registryDependencies: {
          runtime: (merged.dependencies ?? []).map(parseDependency),
          dev: (merged.devDependencies ?? []).map(parseDependency),
          registry: merged.registryDependencies ?? [],
        },
        hasCssVars: Boolean(merged.cssVars || merged.css),
        detection: {
          method: registry.standalone ? 'registry-item' : 'registry',
          confidence: methods.has('missing') && primary.files.length === 0 ? 0.6 : methods.has('ambiguous') ? 0.8 : 0.95,
          evidence,
        },
        fromRegistry: true,
        anchor: anchorFile?.path ?? registry.path,
        embedded,
        libraryWords,
      });
    }
    return candidates;
  }

  /** Index fields: item JSON wins over the registry index entry when both exist. */
  private mergeItems(group: RegistryItem[], built: (name: string) => RegistryItem | undefined) {
    const head = group[0]!;
    const detail = built(head.name);
    const pick = <K extends keyof RegistryItem>(key: K): RegistryItem[K] | undefined => head[key] ?? detail?.[key];
    const keywords = [head.meta, detail?.meta]
      .flatMap((meta) => (meta && Array.isArray(meta.keywords) ? meta.keywords : []))
      .filter((k): k is string => typeof k === 'string');
    return {
      description: pick('description'),
      categories: pick('categories'),
      dependencies: pick('dependencies'),
      devDependencies: pick('devDependencies'),
      registryDependencies: pick('registryDependencies'),
      cssVars: pick('cssVars'),
      css: pick('css'),
      keywords,
    };
  }

  private exampleIndex(ws: Workspace, registry: LoadedRegistry, examples: RegistryItem[], components: RegistryItem[]): Map<string, ComponentFile[]> {
    const byName = new Map<string, ComponentFile[]>();
    const componentNames = new Set(components.map((c) => c.name));
    const sortedNames = [...componentNames].sort((a, b) => b.length - a.length);
    for (const example of examples) {
      const targets = new Set<string>();
      for (const ref of example.registryDependencies ?? []) {
        const name = registryRefName(ref);
        if (componentNames.has(name)) targets.add(name);
      }
      if (targets.size === 0) {
        const prefix = sortedNames.find((name) => example.name.startsWith(`${name}-`));
        if (prefix) targets.add(prefix);
      }
      if (targets.size === 0) continue;
      const built = this.builtItem(ws, registry, example.name);
      const files: ComponentFile[] = [];
      (example.files ?? []).forEach((file, index) => {
        const resolved = this.resolveFile(ws, registry, file, built, index);
        if (resolved.file) files.push({ ...resolved.file, role: 'example' });
      });
      for (const target of targets) {
        const list = byName.get(target) ?? [];
        list.push(...files);
        byName.set(target, list);
      }
    }
    return byName;
  }
}

/**
 * Some registries publish demos as `registry:ui`. Treat an item as an example
 * when its name says so or every file lives under a demo/example directory.
 */
function isExampleItem(item: RegistryItem): boolean {
  if (item.type && EXAMPLE_TYPES.has(item.type)) return true;
  if (/^(?:demo|example|preview)s?-|-(?:demo|example|preview)s?(?:-\d+)?$/.test(item.name)) return true;
  const files = item.files ?? [];
  return files.length > 0 && files.every((file) => isExamplePath(file.path));
}

/** Label a variant by what its name adds to the shared prefix: `orbit-spinner-ts-tailwind` -> `ts-tailwind`. */
function variantLabel(item: RegistryItem, group: RegistryItem[]): string {
  const own = slugify(item.name);
  const prefixes = [commonPrefix(group.map((g) => slugify(g.name))), slugify(group[0]!.title ?? '')].filter(Boolean);
  for (const prefix of prefixes) {
    if (own.startsWith(`${prefix}-`) && own.length > prefix.length + 1) return own.slice(prefix.length + 1);
  }
  return own;
}

function commonPrefix(slugs: string[]): string {
  if (slugs.length < 2) return '';
  const parts = slugs.map((s) => s.split('-'));
  const shared: string[] = [];
  for (let i = 0; i < parts[0]!.length; i++) {
    const word = parts[0]![i];
    if (parts.every((p) => p[i] === word && p.length > i + 1)) shared.push(word!);
    else break;
  }
  return shared.join('-');
}

function variantScore(variant: ComponentVariant): number {
  let score = 0;
  if (variant.files.some((f) => /\.(tsx|ts)$/.test(f.label ?? f.path)) || /(^|-)ts(-|$)/.test(variant.label)) score += 2;
  if (/(^|-)(tw|tailwind)(-|$)/.test(variant.label)) score += 1;
  return score;
}

function dedupeFiles(files: ComponentFile[]): ComponentFile[] {
  const seen = new Set<string>();
  return files.filter((file) => {
    const key = file.embedded ? embeddedKey(file) : `${file.path}#`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
