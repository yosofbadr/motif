import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { ComponentFile, StoredComponent } from '../../shared/types.js';
import { parseDependency, parseRegistryIndex, parseRegistryItem, type RegistryItem, type RegistryItemFile } from '../analysis/registry.js';
import { SHADCN_ITEMS_DIR } from '../sources/shadcn.js';

/**
 * A registry keeps code inside JSON. To run it, this writes the code out as
 * the project `shadcn add` would make: files in their install folders, a
 * package.json with the declared versions, and one stylesheet with the items'
 * theme. The renderer then treats it like any other library. Files only:
 * nothing is installed or executed.
 */

const FOLDERS: Record<string, string> = {
  'registry:ui': 'components/ui',
  'registry:hook': 'hooks',
  'registry:lib': 'lib',
};

const SCRIPT = /\.(tsx|jsx|ts|js|mjs)$/;

/** Code that motif keeps as a registry document, not as a file of its own. Repositories keep theirs in folders. */
export const isPacked = (file: ComponentFile): boolean => file.embedded != null && !file.embedded.pointer && !file.path.includes('/');

export const isPackedScript = (file: ComponentFile): boolean => isPacked(file) && SCRIPT.test(file.label ?? '');

/** A path from a registry as a safe relative one, or null. `@/x` and `~/x` mean the project root. */
function safePath(raw: string | undefined): string | null {
  if (!raw) return null;
  const clean = path.posix.normalize(raw.replaceAll('\\', '/').replace(/^(?:[@~]\/|\.\/)/, ''));
  if (clean.length > 300 || !clean.split('/').every((part) => /^[\w@()[\]. +-]+$/.test(part) && !/^\.+$/.test(part))) return null;
  return clean.startsWith('node_modules/') ? null : clean;
}

/** Where `shadcn add` puts a file. */
function installPath(file: RegistryItemFile): string | null {
  const target = safePath(file.target);
  if (target) return target.replace(/^src\//, '');
  const source = safePath(file.path);
  if (!source) return null;
  // Everything after the item's own folder stays, so files that import each other still find each other.
  const inside = /(?:^|\/)(?:components\/ui|ui|components|hooks|lib)\/(.+)$/.exec(source)?.[1] ?? path.posix.basename(source);
  return path.posix.join(FOLDERS[file.type ?? ''] ?? 'components', inside);
}

/** A registry's `css` field: nested objects that mirror CSS. */
function cssText(rules: unknown, depth = 0): string {
  if (!rules || typeof rules !== 'object' || depth > 8) return '';
  return Object.entries(rules as Record<string, unknown>)
    .map(([selector, body]) => {
      if (typeof body === 'string') return selector.startsWith('@') && !body ? `${selector};` : `${selector}: ${body};`;
      const inner = cssText(body, depth + 1);
      return inner || !selector.startsWith('@') ? `${selector} {\n${inner}\n}` : `${selector};`;
    })
    .join('\n');
}

function variables(value: unknown): [string, string][] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => /^[\w-]+$/.test(entry[0]) && typeof entry[1] === 'string' && !/[{};]/.test(entry[1]));
}

/** The theme of one item, on top of the built-in one. */
function stylesheet(items: RegistryItem[], defaults: string): string {
  const scopes = { theme: new Map<string, string>(), light: new Map<string, string>(), dark: new Map<string, string>() };
  const rules = new Set<string>();
  for (const item of items) {
    const vars = (item.cssVars ?? {}) as Record<string, unknown>;
    for (const scope of ['theme', 'light', 'dark'] as const) {
      for (const [name, value] of variables(vars[scope])) if (!scopes[scope].has(name)) scopes[scope].set(name, value);
    }
    const css = cssText(item.css);
    if (css) rules.add(css);
  }
  // A colour an item adds needs a Tailwind name as well.
  for (const name of scopes.light.keys()) {
    if (!scopes.theme.has(`color-${name}`) && !/^(radius|font|shadow|spacing)/.test(name)) scopes.theme.set(`color-${name}`, `var(--${name})`);
  }
  const block = (selector: string, vars: Map<string, string>) => (vars.size ? `${selector} {\n${[...vars].map(([name, value]) => `  --${name}: ${value};`).join('\n')}\n}` : '');
  return ['@import "tw-animate-css";', defaults, block(':root', scopes.light), block('.dark', scopes.dark), block('@theme inline', scopes.theme), ...rules].filter(Boolean).join('\n\n');
}

const readItem = (file: string): RegistryItem | null => {
  try {
    return parseRegistryItem(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
};

function readItems(dir: string): RegistryItem[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith('.json') && name !== 'registry.json');
  } catch {
    return [];
  }
  return names.sort().flatMap((name) => readItem(path.join(dir, name)) ?? []);
}

/** Writes the project for a registry in `location` to `dest`, unless it is there already. */
export function unpackRegistry(location: string, dest: string, defaults: string): void {
  if (fs.existsSync(dest)) return;
  const items = readItems(location);
  const fetched = new Set(items.map((item) => item.name));
  try {
    const index = parseRegistryIndex(JSON.parse(fs.readFileSync(path.join(location, 'registry.json'), 'utf8')));
    items.push(...(index?.items.filter((item) => !fetched.has(item.name)) ?? []));
  } catch {
    // The item documents are enough.
  }

  const tmp = `${dest}.tmp-${randomBytes(4).toString('hex')}`;
  const written = new Set<string>();
  const write = (relative: string | null, content: string) => {
    // On a case-insensitive disk `Button.tsx` and `button.tsx` are one file. The first one wins.
    if (!relative || written.has(relative.toLowerCase())) return;
    written.add(relative.toLowerCase());
    const file = path.join(tmp, relative);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    } catch {
      // One item uses a name as a file that another uses as a folder.
    }
  };

  const dependencies: Record<string, string> = {};
  const install = (list: RegistryItem[]) => {
    for (const item of list) {
      for (const file of item.files ?? []) {
        if (file.content == null) continue;
        write(safePath(file.path), file.content);
        write(installPath(file), file.content);
      }
      for (const { name, version } of (item.dependencies ?? []).map(parseDependency)) if (version) dependencies[name] ??= version;
    }
  };
  // Reserved first, so no item can replace them.
  written.add('package.json').add('styles/globals.css');
  install(items);
  install(readItems(path.join(location, SHADCN_ITEMS_DIR)));
  write('lib/utils.ts', 'import { clsx } from "clsx";\nimport { twMerge } from "tailwind-merge";\nexport const cn = (...inputs) => twMerge(clsx(inputs));\n');
  fs.mkdirSync(path.join(tmp, 'styles'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ private: true, dependencies }, null, 2));
  fs.writeFileSync(path.join(tmp, 'styles/globals.css'), stylesheet(items, defaults));
  try {
    fs.renameSync(tmp, dest);
  } catch (error) {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (!fs.existsSync(dest)) throw error;
  }
}

/** The component with its packed files pointing at the unpacked project. */
export function unpacked(component: StoredComponent, location: string): StoredComponent {
  const documents = new Map<string, RegistryItem[]>();
  const itemsOf = (file: string) => {
    let items = documents.get(file);
    if (!items) {
      const item = readItem(path.join(location, file));
      documents.set(file, (items = item ? [item] : []));
    }
    return items;
  };
  const real = (file: ComponentFile): ComponentFile[] => {
    if (!isPacked(file)) return [file];
    const source = itemsOf(file.path)[0]?.files?.[file.embedded!.index];
    const relative = safePath(source?.path);
    return relative ? [{ ...file, path: relative, embedded: undefined }] : [];
  };
  return { ...component, files: component.files.flatMap(real), examples: component.examples.flatMap(real) };
}
