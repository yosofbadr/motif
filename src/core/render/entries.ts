import path from 'node:path';
import type { ComponentFile, StoredComponent } from '../../shared/types.js';
import { readTextFile, tryResolveInside } from '../analysis/fs-safe.js';
import { isPackedScript } from './unpack.js';

/** A file the gallery can render: one of the component's examples, or the component itself. */
export interface RenderEntry {
  index: number;
  /** Source-relative POSIX path. */
  path: string;
  /** Short name for the entry picker, for example `marquee-demo` or `component`. */
  label: string;
  kind: 'example' | 'component';
}

const SCRIPT = /\.(tsx|jsx|ts|js|mjs)$/;

function baseName(file: string): string {
  const name = path.posix.basename(file).replace(SCRIPT, '');
  return name === 'index' ? path.posix.basename(path.posix.dirname(file)) : name;
}

function exportsComponent(text: string): boolean {
  // PascalCase names only: `LOOK` or `PRESETS` are constants, not components.
  return /export\s+default\b/.test(text) || /export\s+(?:async\s+)?(?:function|const|let|class)\s+[A-Z][A-Za-z0-9]*[a-z]/.test(text) || /export\s*\{[^}]*\b[A-Z][A-Za-z0-9]*[a-z]/.test(text);
}

/**
 * Whether an example can run without its library's website. A preset or a test
 * exports no component. A docs page takes its tabs, prop tables and controls
 * from folders above it, and those need the site around them.
 */
function runsAlone(text: string): boolean {
  const fromAbove = text.match(/from\s+["']\.\.\//g)?.length ?? 0;
  return fromAbove <= 5 && (exportsComponent(text) || /\b(?:module\.exports|exports\.\w)/.test(text));
}

/** How likely an example is to show the component well. The component's own file scores 0.5. */
function score(file: ComponentFile, slug: string): number {
  const name = baseName(file.path).toLowerCase();
  const flat = slug.toLowerCase().replace(/[^a-z0-9]/g, '');
  let value = 0;
  if (name.replace(/[^a-z0-9]/g, '').includes(flat)) value += 2;
  if (/demo|example|preview/i.test(file.path)) value += 1;
  if (/preset|config|constant|code\b/i.test(file.path)) value -= 3;
  return value;
}

/** Cheap check for lists: a React component with an example or source file to run. Reads no files. */
export function hasRenderableFile(component: StoredComponent): boolean {
  if (component.framework.value !== 'react') return false;
  return [...component.examples, ...component.files].some((f) => (isPackedScript(f) || (!f.embedded && SCRIPT.test(f.path))) && (f.role === 'example' || f.role === 'source'));
}

/**
 * Files that can run, best first. React only: other frameworks need their
 * own compilers. Unpack a registry's files first; embedded ones are skipped.
 */
export function renderEntries(component: StoredComponent, root: string, maxBytes: number): RenderEntry[] {
  if (component.framework.value !== 'react') return [];
  const scored: { file: ComponentFile; value: number; kind: RenderEntry['kind'] }[] = [];
  for (const file of component.examples) {
    if (file.embedded || !SCRIPT.test(file.path)) continue;
    const abs = tryResolveInside(root, file.path);
    const text = abs ? readTextFile(abs, maxBytes) : null;
    if (text === null || !runsAlone(text)) continue;
    scored.push({ file, value: score(file, component.slug), kind: 'example' });
  }
  const sources = component.files.filter((f) => !f.embedded && f.role === 'source' && SCRIPT.test(f.path));
  // The first file can be a helper. JavaScript that assigns its exports has no `export` to find, so the first file stays the fallback.
  const primary = sources.find((f) => {
    const abs = tryResolveInside(root, f.path);
    return exportsComponent((abs && readTextFile(abs, maxBytes)) || '');
  }) ?? sources[0];
  if (primary) scored.push({ file: primary, value: 0.5, kind: 'component' });
  scored.sort((a, b) => b.value - a.value);
  const seen = new Set<string>();
  const unique = scored.filter(({ file }) => !seen.has(file.path) && seen.add(file.path));
  const labels = distinctLabels(unique.map(({ file }) => file.path));
  return unique.map(({ file, kind }, index) => ({ index, path: file.path, label: kind === 'component' ? `${labels[index]} (component)` : labels[index]!, kind }));
}

/** Names for a list of files, with parent folders added until no two are the same: `radix-ui/accordion`, `base-ui/accordion`. */
function distinctLabels(files: string[]): string[] {
  const parts = files.map((file) => {
    const segments = file.replace(SCRIPT, '').split('/');
    if (segments[segments.length - 1] === 'index') segments.pop();
    return segments;
  });
  const depth = parts.map(() => 1);
  const label = (i: number) => parts[i]!.slice(-depth[i]!).join('/');
  for (let round = 0; round < 8; round++) {
    const counts = new Map<string, number>();
    files.forEach((_, i) => counts.set(label(i), (counts.get(label(i)) ?? 0) + 1));
    let changed = false;
    files.forEach((_, i) => {
      if (counts.get(label(i))! > 1 && depth[i]! < parts[i]!.length) {
        depth[i]!++;
        changed = true;
      }
    });
    if (!changed) break;
  }
  return files.map((_, i) => label(i));
}

/** `text-effect-per-char` → `TextEffectPerChar`. The mount code tries this export name after `default`. */
export function pascalName(file: string): string {
  return baseName(file)
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');
}
