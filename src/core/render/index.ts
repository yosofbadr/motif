import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Source, StoredComponent } from '../../shared/types.js';
import { MotifError } from '../../shared/errors.js';
import { readTextFile, tryResolveInside } from '../analysis/fs-safe.js';
import { previewStem } from '../previews.js';
import { bundleEntry } from './bundle.js';
import { pascalName, renderEntries, type RenderEntry } from './entries.js';
import { ESM_CDN, importMap, packageVersions } from './packages.js';
import { sampleProps } from './samples.js';
import { DEFAULT_THEME, compileStyles } from './styles.js';
import { isPackedScript, unpackRegistry, unpacked } from './unpack.js';

export type { RenderEntry } from './entries.js';
export { hasRenderableFile } from './entries.js';

/** Bump when the page format changes, so cached pages are rebuilt. */
const RENDER_VERSION = 8;

/**
 * The page's own policy. Scripts come only from the page itself and esm.sh;
 * the component cannot call other servers. The gallery also serves it inside
 * a sandboxed iframe with an opaque origin, so it cannot reach motif's API.
 */
export const RENDER_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' ${ESM_CDN}`,
  `style-src 'unsafe-inline' ${ESM_CDN}`,
  'img-src * data: blob:',
  'font-src * data:',
  'media-src * data: blob:',
  `connect-src ${ESM_CDN}`,
  'worker-src blob:',
].join('; ');

export interface RenderResult {
  html: string;
  entry: RenderEntry;
  entries: RenderEntry[];
  cached: boolean;
  /** Packages the page loads from esm.sh. */
  packages: string[];
  notes: string[];
}

export interface RenderInput {
  component: StoredComponent;
  source: Source;
  /** The source's scan root; component paths are relative to it. */
  root: string;
  /** Files the bundle may read: the whole checkout or folder. */
  boundary: string;
  cacheDir: string;
  entry?: number;
  maxBytes: number;
  /** Rebuild even when a cached page exists. */
  force?: boolean;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Keep inline code from closing its own element. */
const inlineSafe = (s: string, tag: 'script' | 'style') => s.replace(new RegExp(`</${tag}`, 'gi'), `<\\/${tag}`);

function page(title: string, imports: Record<string, string>, css: string, js: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="${RENDER_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<script>
  window.process = { env: { NODE_ENV: "production" }, browser: true };
  // The sandbox has no storage; reading localStorage throws. Components get an in-memory stand-in.
  for (const name of ["localStorage", "sessionStorage"]) {
    let usable = false;
    try { usable = !!window[name]; } catch {}
    if (usable) continue;
    const data = new Map();
    const store = { get length() { return data.size; }, key: (i) => [...data.keys()][i] ?? null, getItem: (k) => (data.has(String(k)) ? data.get(String(k)) : null), setItem: (k, v) => void data.set(String(k), String(v)), removeItem: (k) => void data.delete(String(k)), clear: () => data.clear() };
    try { Object.defineProperty(window, name, { value: store, configurable: true }); } catch {}
  }
  try { document.cookie; } catch { try { Object.defineProperty(document, "cookie", { get: () => "", set: () => {}, configurable: true }); } catch {} }
  if (new URLSearchParams(location.search).get("theme") === "dark") document.documentElement.classList.add("dark");
  // The window around the page cannot see keys pressed in here. It uses F and Escape, so they are passed on when the component has no use for them.
  addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || !/^(f|escape)$/i.test(e.key)) return;
    const target = e.composedPath()[0];
    if (e.key !== "Escape" && (target.isContentEditable || target.matches?.("input, textarea, select"))) return;
    e.preventDefault();
    parent.postMessage({ type: "motif:key", key: e.key }, "*");
  });
  addEventListener("error", (e) => { try { parent.postMessage({ type: "motif:error", message: String(e.message || e.error) }, "*"); } catch {} });
  addEventListener("unhandledrejection", (e) => { try { parent.postMessage({ type: "motif:error", message: String(e.reason && e.reason.message || e.reason) }, "*"); } catch {} });
</script>
<script type="importmap">${inlineSafe(JSON.stringify({ imports }), 'script')}</script>
<style>
html { background: #fff; color: #0a0a0a; color-scheme: light; }
html.dark { background: #0a0a0a; color: #fafafa; color-scheme: dark; }
html, body { height: 100%; margin: 0; }
/* A fixed height, so components that fill their parent have something to fill. Taller ones overflow and scroll. */
#root { height: 100%; width: 100%; box-sizing: border-box; padding: 24px; display: flex; flex-direction: column; align-items: center; justify-content: safe center; position: relative; }
#root > * { flex-shrink: 0; }
.motif-error { font: 12px/1.5 ui-monospace, monospace; color: #dc2626; white-space: pre-wrap; max-width: 90%; }
</style>
<style>${inlineSafe(css, 'style')}</style>
</head>
<body class="bg-background text-foreground antialiased">
<div id="root"></div>
<script type="module">${inlineSafe(js, 'script')}</script>
</body>
</html>`;
}

/** Cached page path. The key covers the render format, the source revision and the entry file's last change. */
function cachePath(input: RenderInput, entry: RenderEntry, entryAbs: string): string {
  const stat = fs.statSync(entryAbs);
  const key = createHash('sha1')
    .update(JSON.stringify([RENDER_VERSION, input.source.revision, input.component.indexedAt, entry.path, stat.mtimeMs, stat.size]))
    .digest('hex')
    .slice(0, 16);
  return path.join(input.cacheDir, `${previewStem(input.component.id)}.${entry.index}.${key}.html`);
}

type Library = Pick<RenderInput, 'component' | 'source' | 'root' | 'boundary' | 'cacheDir'>;

/** Where the component's files are. A registry's are written out to a folder first, once for each revision. */
function onDisk<T extends Library>(input: T): T {
  const { component, source, cacheDir } = input;
  if (source.type !== 'registry' || ![...component.files, ...component.examples].some(isPackedScript)) return input;
  const projects = path.join(cacheDir, 'registries');
  const project = path.join(projects, `${source.id}.${RENDER_VERSION}-${source.revision ?? 'local'}`);
  if (!fs.existsSync(project)) {
    fs.mkdirSync(projects, { recursive: true });
    unpackRegistry(source.location, project, DEFAULT_THEME);
    for (const name of fs.readdirSync(projects)) {
      if (name.startsWith(`${source.id}.`) && name !== path.basename(project)) fs.rmSync(path.join(projects, name), { recursive: true, force: true });
    }
  }
  return { ...input, component: unpacked(component, source.location), root: project, boundary: project };
}

/** Deletes what a removed library left in the cache: its pages and, for a registry, its unpacked files. */
export function deleteRendered(cacheDir: string, sourceId: string, componentIds: string[]): void {
  const stems = new Set(componentIds.map(previewStem));
  const remove = (dir: string, wanted: (name: string) => boolean) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) if (wanted(name)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  };
  remove(cacheDir, (name) => name.endsWith('.html') && stems.has(name.replace(/\.\d+\.[0-9a-f]+\.html$/, '')));
  remove(path.join(cacheDir, 'registries'), (name) => name.startsWith(`${sourceId}.`));
}

/** What the gallery can run for a component, best first. */
export function entriesOf(input: Library & { maxBytes: number }): RenderEntry[] {
  const { component, root } = onDisk(input);
  return renderEntries(component, root, input.maxBytes);
}

/** Render one entry of a component as a standalone HTML page. */
export async function renderComponent(packed: RenderInput): Promise<RenderResult> {
  if (packed.component.framework.value !== 'react') {
    throw new MotifError('RENDER', `${packed.component.id} is a ${packed.component.framework.value} component. The gallery renders React components only.`);
  }
  const input = onDisk(packed);
  const { component, root } = input;
  const entries = renderEntries(component, root, input.maxBytes);
  if (entries.length === 0) {
    throw new MotifError('RENDER', `${component.id} has no file the gallery can render.`);
  }
  const entry = entries[Math.max(0, Math.min(input.entry ?? 0, entries.length - 1))]!;
  const entryAbs = tryResolveInside(root, entry.path);
  if (!entryAbs || !fs.existsSync(entryAbs)) throw new MotifError('RENDER', `${entry.path} is missing from the source.`);

  const cached = cachePath(input, entry, entryAbs);
  if (!input.force && fs.existsSync(cached)) {
    return { html: fs.readFileSync(cached, 'utf8'), entry, entries, cached: true, packages: [], notes: [] };
  }

  const boundary = fs.realpathSync(input.boundary);
  const samples = entry.kind === 'component' ? sampleProps(component, readTextFile(entryAbs, input.maxBytes) ?? '') : {};
  const bundle = await bundleEntry(boundary, entryAbs, pascalName(entry.path), input.maxBytes, samples);
  const fromDir = fs.realpathSync(path.dirname(entryAbs));
  const styles = await compileStyles(boundary, fromDir, bundle.js, input.maxBytes);
  const versions = packageVersions(boundary, fromDir, input.maxBytes);
  const imports = importMap(bundle.packages, versions);
  const html = page(`${component.name} · ${component.library}`, imports, `${styles.css}\n${bundle.css}`, bundle.js);

  fs.mkdirSync(input.cacheDir, { recursive: true });
  // Drop older pages for this entry before writing the new one.
  const prefix = `${previewStem(component.id)}.${entry.index}.`;
  for (const name of fs.readdirSync(input.cacheDir)) {
    if (name.startsWith(prefix) && name.endsWith('.html')) fs.rmSync(path.join(input.cacheDir, name), { force: true });
  }
  const tmp = `${cached}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, html);
  fs.renameSync(tmp, cached);
  return { html, entry, entries, cached: false, packages: bundle.packages.filter((p) => !/^react(-dom)?(\/|$)/.test(p)), notes: [...styles.notes, ...bundle.warnings] };
}
