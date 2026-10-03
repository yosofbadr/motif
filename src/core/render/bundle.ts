import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { MotifError } from '../../shared/errors.js';
import { isWithin } from '../analysis/fs-safe.js';
import { isBareSpecifier, nearestWith, parseSpecifier, workspacePackages, workspaceTargets, type WorkspacePackage } from './packages.js';
import type { Samples } from './samples.js';
import { shimFor, shimSource } from './shims.js';

/** Largest single file the bundle may include (images and fonts become data URLs). */
const MAX_INPUT_BYTES = 2 * 1024 * 1024;
/** Largest bundle a page may carry. */
const MAX_BUNDLE_BYTES = 6 * 1024 * 1024;

const REACT = /^(react|react-dom)(\/|$)/;

const LOADERS: Record<string, esbuild.Loader> = {
  '.png': 'dataurl', '.jpg': 'dataurl', '.jpeg': 'dataurl', '.gif': 'dataurl', '.webp': 'dataurl', '.avif': 'dataurl', '.svg': 'dataurl', '.ico': 'dataurl',
  '.woff': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl', '.otf': 'dataurl',
  '.mp4': 'dataurl', '.webm': 'dataurl', '.mp3': 'dataurl', '.wav': 'dataurl',
  '.glsl': 'text', '.frag': 'text', '.vert': 'text', '.md': 'text', '.mdx': 'text', '.txt': 'text',
};

export interface Bundle {
  js: string;
  /** CSS the component imports itself (for example `Component.css`). */
  css: string;
  /** npm packages left for the import map, as imported. */
  packages: string[];
  warnings: string[];
}

/**
 * Mount code for the page. It renders the module's default export (or the
 * export named after the file, or the first exported component) inside an
 * error boundary and reports to the gallery through postMessage.
 */
function mountSource(entry: string, exportName: string, samples: Samples): string {
  return `import * as M from ${JSON.stringify(entry)};
import * as React from "react";
import { createRoot } from "react-dom/client";

const samples = JSON.parse(${JSON.stringify(JSON.stringify(samples))}, (key, value) => (value && value.$ === "noop" ? () => {} : value));
const post = (message) => { try { parent.postMessage(message, "*"); } catch {} };
const isComponent = (v) => typeof v === "function" || (v && typeof v === "object" && "$$typeof" in v);
const picked = isComponent(M.default) ? M.default
  : isComponent(M[${JSON.stringify(exportName)}]) ? M[${JSON.stringify(exportName)}]
  : Object.entries(M).find(([k, v]) => /^[A-Z]/.test(k) && isComponent(v))?.[1];

class Boundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null, bare: Object.keys(samples).length === 0 }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) {
    // The sample props are guesses. Before giving up, try without them.
    if (!this.state.bare) this.setState({ error: null, bare: true });
    else post({ type: "motif:error", message: String(error && error.message || error) });
  }
  render() {
    const { error, bare } = this.state;
    if (error) return bare ? React.createElement("pre", { className: "motif-error" }, String(error.message || error)) : null;
    return React.createElement(picked, bare ? null : samples);
  }
}

const container = document.getElementById("root");
let root = null;
function mount() {
  if (root) root.unmount();
  root = createRoot(container);
  if (!picked) {
    post({ type: "motif:error", message: "The file exports no React component." });
    container.textContent = "The file exports no React component.";
    return;
  }
  root.render(React.createElement(Boundary));
}
addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "motif:theme") document.documentElement.classList.toggle("dark", data.theme === "dark");
  if (data.type === "motif:replay") mount();
});
mount();
post({ type: "motif:ready" });
`;
}

/**
 * Bundle a demo or component file and its local imports into one ES module.
 * npm packages stay external for the page's import map. A catch-all resolver
 * keeps every file inside `root`, caps file sizes, and swaps framework
 * modules for shims. Nothing from the library runs here: esbuild only parses.
 */
export async function bundleEntry(root: string, entryAbs: string, exportName: string, maxBytes: number, samples: Samples = {}): Promise<Bundle> {
  const packages = new Set<string>();
  const rootReal = fs.realpathSync(root);
  const workspace: Map<string, WorkspacePackage> = workspacePackages(rootReal, path.dirname(entryAbs), maxBytes);

  const guard: esbuild.Plugin = {
    name: 'motif-guard',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.pluginData?.motifInner) return undefined;
        if (args.kind === 'entry-point') return undefined;
        const spec = args.path;
        if (REACT.test(spec)) {
          packages.add(spec);
          return { path: spec, external: true };
        }
        const shim = shimFor(spec);
        if (shim) return { path: shim, namespace: 'motif-shim' };
        if (/^(data|https?):/i.test(spec)) return { path: spec, external: true };
        if (args.namespace === 'motif-shim') return { path: spec, external: true };

        const resolveDir = args.resolveDir || path.dirname(args.importer);
        const tryResolve = (target: string, dir: string) => build.resolve(target, { kind: args.kind, resolveDir: dir, importer: args.importer, pluginData: { motifInner: true } });
        let result = await tryResolve(spec, resolveDir);
        if (result.errors.length && /^[@~]\//.test(spec)) {
          // `@/x` and `~/x` without tsconfig paths: the nearest app directory, then its src/.
          const app = nearestWith(rootReal, fs.realpathSync(resolveDir), ['tsconfig.json', 'jsconfig.json', 'package.json']) ?? rootReal;
          for (const dir of [app, path.join(app, 'src')]) {
            result = await tryResolve('./' + spec.slice(2), dir);
            if (!result.errors.length) break;
          }
        }
        const bare = isBareSpecifier(spec);
        const parsed = bare ? parseSpecifier(spec) : null;
        const local = parsed ? workspace.get(parsed.name) : undefined;
        if (local && (result.errors.length || /[\\/]node_modules[\\/]/.test(result.path))) {
          // A package of the same monorepo: bundle its files like any other local import.
          for (const target of workspaceTargets(local, parsed!.subpath)) {
            result = await tryResolve(target, local.dir);
            if (!result.errors.length) break;
          }
        }
        if (result.errors.length || result.external || (bare && /[\\/]node_modules[\\/]/.test(result.path))) {
          if (parsed) {
            packages.add(spec);
            return { path: spec, external: true };
          }
          if (args.kind === 'import-rule' || args.kind === 'url-token') return { path: spec, external: true };
          return { errors: [{ text: `Cannot resolve "${spec}" from ${path.relative(rootReal, args.importer || rootReal)}` }] };
        }
        let real: string;
        try {
          real = fs.realpathSync(result.path);
        } catch {
          return { errors: [{ text: `Cannot read "${spec}"` }] };
        }
        if (!isWithin(rootReal, real)) return { errors: [{ text: `"${spec}" resolves outside the library and was not loaded.` }] };
        const stat = fs.statSync(real);
        if (!stat.isFile() || stat.size > MAX_INPUT_BYTES) return { errors: [{ text: `"${spec}" is too large to include.` }] };
        return { path: real, sideEffects: result.sideEffects };
      });
      build.onLoad({ filter: /.*/, namespace: 'motif-shim' }, (args) => {
        const shim = shimSource(args.path);
        return { contents: shim.contents, loader: shim.loader, resolveDir: rootReal };
      });
    },
  };

  let result: esbuild.BuildResult & { outputFiles: esbuild.OutputFile[] };
  try {
    result = await esbuild.build({
      stdin: { contents: mountSource(entryAbs, exportName, samples), resolveDir: rootReal, loader: 'jsx', sourcefile: 'motif-mount.jsx' },
      bundle: true,
      write: false,
      outdir: '/motif-out',
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      jsx: 'automatic',
      loader: LOADERS,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [guard],
      logLevel: 'silent',
      absWorkingDir: rootReal,
      metafile: false,
      legalComments: 'none',
      charset: 'utf8',
    });
  } catch (error) {
    const failure = error as esbuild.BuildFailure;
    const first = failure.errors?.[0];
    const where = first?.location ? ` (${first.location.file}:${first.location.line})` : '';
    throw new MotifError('RENDER', `Bundling failed: ${first?.text ?? failure.message}${where}`, { cause: error });
  }
  const js = result.outputFiles.filter((f) => f.path.endsWith('.js')).map((f) => f.text).join('\n');
  const css = result.outputFiles
    .filter((f) => f.path.endsWith('.css'))
    .map((f) => f.text)
    .join('\n')
    // Package stylesheets were left external; the page cannot fetch them.
    .replace(/@import\s+(?:url\()?["'][^"']*["']\)?[^;]*;/g, '');
  if (js.length + css.length > MAX_BUNDLE_BYTES) throw new MotifError('RENDER', `The bundle is ${(js.length / 1024 / 1024).toFixed(1)} MB, over the ${MAX_BUNDLE_BYTES / 1024 / 1024} MB limit.`);
  return { js, css, packages: [...packages], warnings: result.warnings.filter((w) => w.location?.file !== 'motif-mount.jsx').slice(0, 5).map((w) => w.text) };
}
