import fs from 'node:fs';
import path from 'node:path';
import type { Source, StoredComponent } from '../../shared/types.js';
import { analyzeCode, isRelativeImport, packageNameOf } from '../analysis/code.js';
import { isWithin, readTextFile, tryResolveInside } from '../analysis/fs-safe.js';
import { readPnpmCatalog, resolveRange } from '../analysis/pnpm-catalog.js';
import { parseRegistryItem } from '../analysis/registry.js';
import type { Motif } from '../motif.js';

/** What a component's own files and its library say about reuse, beyond the indexed record. */
export interface Needs {
  /** Imports through an alias, such as `@/lib/utils`, that the component does not ship itself. */
  aliased: string[];
  /** Relative imports of files that are not part of the component. */
  relative: string[];
  /** Versions from the package.json files above the component in its library. */
  libraryVersions: Map<string, string>;
  /** Styles the registry item adds to the project's CSS, which copying the files alone misses. */
  css: Record<string, unknown> | null;
}

const MAX_SOURCE = 400_000;
const stem = (file: string): string => file.replace(/\.[^./]+$/, '').replace(/\/index$/, '');

/** `@/registry/default/ui/x` -> `registry/default/ui/x` */
export const withoutAlias = (specifier: string): string => specifier.replace(/^(?:@@?|~|#|\$)\/?/, '');

function importsOf(motif: Motif, component: StoredComponent): Pick<Needs, 'aliased' | 'relative'> {
  const { files } = motif.readSource(component.id, { all: true, maxBytes: MAX_SOURCE });
  const own = component.files.flatMap((f) => [f.path, f.label ?? '']).filter(Boolean).map(stem);
  const ships = (target: string) => own.some((o) => o === target || o.endsWith(`/${target}`));
  const aliased = new Set<string>();
  const relative = new Set<string>();
  for (const file of files) {
    if (!file.content || (file.role !== 'source' && file.role !== 'related')) continue;
    const from = path.posix.dirname(file.label ?? file.path);
    for (const { source, typeOnly } of analyzeCode(file.label ?? file.path, file.content).imports) {
      if (isRelativeImport(source)) {
        const target = stem(path.posix.join(from, source)).replace(/^(?:\.\.\/)+/, '');
        if (!typeOnly && !ships(target) && !own.some((o) => o.endsWith(`/${path.posix.basename(target)}`))) relative.add(source);
      } else if (/^(?:@@?\/|~\/|#|\$)/.test(source) && packageNameOf(source) === null) {
        if (!ships(stem(withoutAlias(source)))) aliased.add(source);
      }
    }
  }
  return { aliased: [...aliased].sort(), relative: [...relative].sort() };
}

function readJson(file: string, maxBytes: number): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(readTextFile(file, maxBytes) ?? '');
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function libraryVersions(component: StoredComponent, source: Source, root: string, maxBytes: number): Map<string, string> {
  const versions = new Map<string, string>();
  const file = component.files[0] && tryResolveInside(root, component.files[0].path);
  if (!file || source.type === 'registry') return versions;
  const catalog = readPnpmCatalog(source.location, maxBytes);
  for (let dir = path.dirname(file); isWithin(source.location, dir); dir = path.dirname(dir)) {
    const manifest = readJson(path.join(dir, 'package.json'), maxBytes);
    // The nearest manifest wins, and what a package asks of its host beats what it develops with.
    for (const field of ['dependencies', 'peerDependencies', 'devDependencies']) {
      const block = manifest?.[field];
      if (!block || typeof block !== 'object') continue;
      for (const [name, declared] of Object.entries(block)) {
        const range = typeof declared === 'string' ? resolveRange(name, declared, catalog) : undefined;
        if (range && !versions.has(name) && !range.startsWith('workspace:')) versions.set(name, range);
      }
    }
  }
  return versions;
}

/** An object without its empty members, at any depth. Registries write `cssVars: { light: {}, dark: {} }` for nothing. */
function filled(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const members = Object.entries(value).map(([key, member]) => [key, filled(member)] as const).filter(([, member]) => member !== undefined && member !== null);
  return members.length ? Object.fromEntries(members) : undefined;
}

/** The registry item this component came from, read again because the index does not keep its CSS. */
function itemCss(component: StoredComponent, root: string, maxBytes: number): Needs['css'] {
  const registry = /^registry(?: index|-item\.json) (.+)$/.exec(component.detection.evidence[0] ?? '')?.[1];
  const file = registry && tryResolveInside(root, registry);
  if (!file) return null;
  const names = new Set([component.key.split(':').at(-1)!, component.slug, ...component.variants.slice(0, 1).map((v) => v.name)]);
  const beside = [...names].map((name) => (/^[\w.@-]+$/.test(name) ? path.join(path.dirname(file), `${name}.json`) : null)).find((f) => f && fs.existsSync(f));
  const document = readJson(beside ?? file, maxBytes);
  const raw = beside ? document : Array.isArray(document?.items) ? (document.items as unknown[]).find((i) => names.has(parseRegistryItem(i)?.name ?? '')) : document;
  const item = parseRegistryItem(raw);
  if (!item || !names.has(item.name)) return null;
  const tailwind = (raw as { tailwind?: unknown }).tailwind;
  return (filled({ cssVars: item.cssVars, css: item.css, tailwind }) as Needs['css'] | undefined) ?? null;
}

export function needsOf(motif: Motif, component: StoredComponent, source: Source, root: string): Needs {
  return {
    ...importsOf(motif, component),
    libraryVersions: libraryVersions(component, source, root, motif.limits.maxFileBytes),
    css: itemCss(component, root, motif.limits.maxRegistryBytes),
  };
}
