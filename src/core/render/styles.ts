import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { compile } from 'tailwindcss';
import { isWithin, readTextFile, tryResolveInside } from '../analysis/fs-safe.js';

/**
 * Tailwind CSS for a rendered component, compiled locally with motif's own
 * copy of Tailwind 4. The library's theme file supplies colours, radii and
 * keyframes. Plugins are JavaScript from the library's dependencies, so they
 * are never loaded; `tailwindcss-animate` is replaced by `tw-animate-css`,
 * which defines the same classes in plain CSS.
 */

const require = createRequire(import.meta.url);
const TAILWIND_DIR = path.dirname(require.resolve('tailwindcss/package.json'));
/** tw-animate-css exports only a `style` condition, so find its file through the module search paths. */
const TW_ANIMATE = (require.resolve.paths('tw-animate-css') ?? [])
  .map((dir) => path.join(dir, 'tw-animate-css', 'dist', 'tw-animate.css'))
  .find((file) => fs.existsSync(file)) ?? '';

/** Where libraries usually keep the stylesheet that imports Tailwind, relative to an app directory. */
const THEME_PATHS = [
  'styles/globals.css',
  'app/globals.css',
  'src/app/globals.css',
  'src/styles/globals.css',
  'src/index.css',
  'src/globals.css',
  'styles/global.css',
  'app/global.css',
  'src/app.css',
  'src/styles.css',
  'styles.css',
  'index.css',
];

/** shadcn's neutral theme, used when a library has no theme file. */
export const DEFAULT_THEME = `
:root {
  --radius: 0.625rem;
  --background: oklch(1 0 0); --foreground: oklch(0.145 0 0);
  --card: oklch(1 0 0); --card-foreground: oklch(0.145 0 0);
  --popover: oklch(1 0 0); --popover-foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0); --primary-foreground: oklch(0.985 0 0);
  --secondary: oklch(0.97 0 0); --secondary-foreground: oklch(0.205 0 0);
  --muted: oklch(0.97 0 0); --muted-foreground: oklch(0.556 0 0);
  --accent: oklch(0.97 0 0); --accent-foreground: oklch(0.205 0 0);
  --destructive: oklch(0.577 0.245 27.325);
  --border: oklch(0.922 0 0); --input: oklch(0.922 0 0); --ring: oklch(0.708 0 0);
}
.dark {
  --background: oklch(0.145 0 0); --foreground: oklch(0.985 0 0);
  --card: oklch(0.205 0 0); --card-foreground: oklch(0.985 0 0);
  --popover: oklch(0.205 0 0); --popover-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0); --primary-foreground: oklch(0.205 0 0);
  --secondary: oklch(0.269 0 0); --secondary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.269 0 0); --muted-foreground: oklch(0.708 0 0);
  --accent: oklch(0.269 0 0); --accent-foreground: oklch(0.985 0 0);
  --destructive: oklch(0.704 0.191 22.216);
  --border: oklch(1 0 0 / 10%); --input: oklch(1 0 0 / 15%); --ring: oklch(0.556 0 0);
}`;

const SHADCN_COLORS = [
  'background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground', 'primary', 'primary-foreground',
  'secondary', 'secondary-foreground', 'muted', 'muted-foreground', 'accent', 'accent-foreground', 'destructive',
  'destructive-foreground', 'border', 'input', 'ring',
];

/** Map shadcn's CSS variables to Tailwind colours, for themes written for Tailwind 3 (no `@theme`). */
function shadcnTheme(css: string): string {
  // Tailwind 3 themes store bare HSL channels ("0 0% 100%") and wrap them in hsl() in the JS config.
  const hslChannels = /--background:\s*[\d.]+\s+[\d.]+%\s+[\d.]+%/.test(css);
  const color = (name: string) => (hslChannels ? `hsl(var(--${name}))` : `var(--${name})`);
  return `@theme inline {
${SHADCN_COLORS.map((name) => `  --color-${name}: ${color(name)};`).join('\n')}
  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);
}`;
}

/** The library's theme stylesheet: the nearest known file between the entry and the source root. */
export function findThemeFile(root: string, fromDir: string, maxBytes: number): string | null {
  let dir = fromDir;
  for (let depth = 0; depth < 16 && isWithin(root, dir); depth++) {
    for (const candidate of THEME_PATHS) {
      const file = path.join(dir, candidate);
      const text = readTextFile(file, maxBytes);
      if (text && /@import\s+["']tailwindcss|@tailwind\s+base|--background\s*:/.test(text) && tryResolveInside(root, path.relative(root, file))) return file;
    }
    if (dir === root) break;
    dir = path.dirname(dir);
  }
  return null;
}

/** Split CSS into top-level statements and blocks, comments removed. Quoted strings and `url(...)` are kept whole. */
export function topLevel(text: string): string[] {
  const blocks: string[] = [];
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  let parens = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') parens++;
    else if (ch === ')' && parens > 0) parens--;
    else if (parens > 0) continue;
    else if (ch === '{') depth++;
    else if (ch === '}' && depth > 0 && --depth === 0) {
      blocks.push(clean.slice(start, i + 1).trim());
      start = i + 1;
    } else if (ch === ';' && depth === 0) {
      blocks.push(clean.slice(start, i + 1).trim());
      start = i + 1;
    }
  }
  const rest = clean.slice(start).trim();
  if (rest && depth === 0) blocks.push(rest.endsWith(';') ? rest : rest + ';');
  return blocks.filter(Boolean);
}

/** Rewrite a library's theme stylesheet into something motif's Tailwind can compile without plugins. */
export function prepareTheme(text: string | null): string {
  const out: string[] = ['@import "tailwindcss";'];
  const source = text ?? DEFAULT_THEME;
  let hasTheme = false;
  let hasDarkVariant = false;
  for (const block of topLevel(source)) {
    const directive = /^@([a-z-]+)/.exec(block)?.[1];
    if (directive === 'import') {
      if (/["'](tw-animate-css|tailwindcss-animate)["']/.test(block)) out.push('@import "tw-animate-css";');
      else if (/["']\.{1,2}\//.test(block)) out.push(block); // a stylesheet in the library; loaded inside the source root
      continue; // tailwindcss is imported above; packages are not available
    }
    if (directive === 'plugin') {
      if (/tailwindcss-animate/.test(block)) out.push('@import "tw-animate-css";');
      continue;
    }
    if (directive === 'tailwind' || directive === 'config' || directive === 'source' || directive === 'reference') continue;
    if (directive === 'theme') hasTheme = true;
    if (directive === 'custom-variant' && /\bdark\b/.test(block)) hasDarkVariant = true;
    out.push(block);
  }
  if (!hasTheme) out.push(shadcnTheme(source));
  // The gallery switches themes with a `dark` class on <html>.
  if (!hasDarkVariant) out.push('@custom-variant dark (&:is(.dark *));');
  return out.join('\n\n');
}

/**
 * Candidate class names: every token in the code that could be one. Tailwind
 * ignores the rest. Classes with brackets may hold the characters that end a
 * name elsewhere, as in `[&>svg]:size-4`, `transition-[opacity,filter]` and
 * `before:content-['']`, so they are also read with only one kind of quote as the end.
 */
export function candidates(code: string): string[] {
  const seen = new Set<string>();
  const collect = (separator: RegExp, wanted: RegExp) => {
    for (const token of code.split(separator)) {
      if (seen.size >= 60_000) return;
      if (token.length <= 200 && wanted.test(token)) seen.add(token);
    }
  };
  collect(/[\s'"`{}<>;,\\]+/, /^[!-~]+$/);
  collect(/[\s"`]+/, /^[!-~]*[[(][!-~]*$/);
  collect(/[\s'`]+/, /^[!-~]*[[(][!-~]*$/);
  return [...seen];
}

type TailwindCompiler = Awaited<ReturnType<typeof compile>>;
const COMPILER_CACHE = new Map<string, { compiler: TailwindCompiler; deps: [string, number][] }>();
const MAX_CACHED_COMPILERS = 16;
const STATIC_SHEETS = new Map<string, string>();

function readStaticSheet(file: string): string {
  let content = STATIC_SHEETS.get(file);
  if (content === undefined) {
    content = fs.readFileSync(file, 'utf8');
    STATIC_SHEETS.set(file, content);
  }
  return content;
}

function depsUnchanged(deps: [string, number][]): boolean {
  for (const [file, mtimeMs] of deps) {
    try {
      if (fs.statSync(file).mtimeMs !== mtimeMs) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function compileCss(css: string, base: string, root: string, tokens: string[]): Promise<string> {
  const key = `${base}\0${root}\0${createHash('sha1').update(css).digest('hex')}`;
  const cached = COMPILER_CACHE.get(key);
  if (cached && depsUnchanged(cached.deps)) {
    COMPILER_CACHE.delete(key);
    COMPILER_CACHE.set(key, cached);
    return cached.compiler.build(tokens);
  }
  const deps: [string, number][] = [];
  const compiler = await compile(css, {
    base,
    loadStylesheet: async (id: string, from: string) => {
      if (id === 'tailwindcss') return { path: path.join(TAILWIND_DIR, 'index.css'), base: TAILWIND_DIR, content: readStaticSheet(path.join(TAILWIND_DIR, 'index.css')) };
      if (/^tailwindcss\/[a-z-]+(\.css)?$/.test(id)) {
        const file = path.join(TAILWIND_DIR, id.slice('tailwindcss/'.length).replace(/\.css$/, '') + '.css');
        if (fs.existsSync(file)) return { path: file, base: TAILWIND_DIR, content: readStaticSheet(file) };
      }
      if (id === 'tw-animate-css' && TW_ANIMATE) return { path: TW_ANIMATE, base: path.dirname(TW_ANIMATE), content: readStaticSheet(TW_ANIMATE) };
      if (id.startsWith('.')) {
        const file = path.resolve(from, id);
        const inside = isWithin(root, file) ? tryResolveInside(root, path.relative(root, file)) : null;
        const content = inside ? readTextFile(inside, 512 * 1024) : null;
        if (inside && content !== null) {
          try {
            deps.push([inside, fs.statSync(inside).mtimeMs]);
          } catch {
            // Skip mtime tracking if stat fails right after read.
          }
          return { path: inside, base: path.dirname(inside), content: prepareImported(content) };
        }
      }
      return { path: id, base: from, content: '' };
    },
    loadModule: async () => {
      throw new Error('plugins are not loaded');
    },
  });
  if (COMPILER_CACHE.size >= MAX_CACHED_COMPILERS) {
    const oldest = COMPILER_CACHE.keys().next().value;
    if (oldest !== undefined) COMPILER_CACHE.delete(oldest);
  }
  COMPILER_CACHE.set(key, { compiler, deps });
  return compiler.build(tokens);
}

/** A stylesheet the theme imports: keep it, minus directives that load packages. */
function prepareImported(text: string): string {
  return topLevel(text)
    .filter((block) => !/^@(import|plugin|config|tailwind|source)\b/.test(block) || /^@import\s+["']\.{1,2}\//.test(block))
    .join('\n\n');
}

export interface CompiledStyles {
  css: string;
  /** Theme file used, relative to the source root, or null for the built-in theme. */
  theme: string | null;
  notes: string[];
}

/**
 * Compile Tailwind for `code`. When the theme cannot compile (usually an
 * `@apply` of a class from a plugin), rules that use `@apply` are dropped and
 * it tries again, then falls back to the built-in theme.
 */
export async function compileStyles(root: string, fromDir: string, code: string, maxBytes: number): Promise<CompiledStyles> {
  const themeFile = findThemeFile(root, fromDir, maxBytes);
  const themeText = themeFile ? readTextFile(themeFile, maxBytes) : null;
  const base = themeFile ? path.dirname(themeFile) : root;
  const tokens = candidates(code);
  const notes: string[] = [];
  const attempts: [string, string][] = [];
  const prepared = prepareTheme(themeText);
  attempts.push([prepared, 'theme']);
  attempts.push([topLevel(prepared).filter((b) => !b.includes('@apply')).join('\n\n'), 'theme without @apply rules']);
  attempts.push([prepareTheme(null), 'built-in theme']);
  let lastError: unknown;
  for (const [css, label] of attempts) {
    try {
      const out = await compileCss(css, base, root, tokens);
      if (label !== 'theme') notes.push(`Styled with the ${label}: ${(lastError as Error)?.message ?? ''}`.trim());
      return { css: out, theme: label === 'built-in theme' || !themeFile ? null : path.relative(root, themeFile).split(path.sep).join('/'), notes };
    } catch (error) {
      lastError = error;
    }
  }
  notes.push(`Tailwind could not compile: ${(lastError as Error)?.message ?? lastError}`);
  return { css: '', theme: null, notes };
}
