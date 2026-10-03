import type { ComponentFile } from '../../shared/types.js';
import { slugify } from '../../shared/text.js';
import { Claims, type Candidate, type ComponentDetector } from './candidate.js';
import { baseOf, COMPONENT_EXTENSIONS, dirOf, extOf, stemOf, STYLE_EXTENSIONS, type Workspace } from './workspace.js';

/** Directory names whose code files are tests, tooling or app routes, never reusable components. */
const NON_COMPONENT_DIRS = new Set([
  'test', 'tests', '__tests__', '__test__', 'spec', 'specs', 'e2e', 'cypress', 'playwright', 'fixtures', '__fixtures__',
  '__snapshots__', '__mocks__', 'mocks', 'scripts', 'bin', 'tools', 'config', 'configs', '.storybook', 'storybook',
  'public', 'static', 'app', 'pages', 'routes', 'server', 'api', 'migrations', 'types', 'typings', '@types',
  'hooks', 'utils', 'util', 'lib', 'libs', 'helpers', 'constants', 'stores', 'store', 'context', 'contexts',
  'providers', 'services', 'i18n', 'locales', 'styles', 'assets', 'worker', 'workers', 'cli',
]);

/** Directory names whose code files are usage examples. */
export const EXAMPLE_DIRS = new Set([
  'demo', 'demos', 'example', 'examples', 'docs', 'doc', 'stories', 'story', 'preview', 'previews',
  'playground', 'playgrounds', 'showcase', 'sandbox', 'sandboxes', 'snippets', 'usage',
]);

/** Directory names that suggest reusable components. */
const COMPONENT_DIRS = new Set(['components', 'component', 'ui', 'primitives', 'registry', 'blocks', 'widgets', 'elements', 'library', 'kit']);

/** Generic container directories that are never a single component. */
const CONTAINER_DIRS = new Set(['src', 'source', 'packages', 'apps', 'modules', 'features', 'shared', 'common', 'core', 'base', 'react', 'vue', 'svelte', 'web', 'www', 'frontend', 'client']);

/** Directory names that usually hold the host website's own components. */
const SITE_DIRS = new Set(['website', 'site', 'landing', 'marketing', 'layout', 'layouts', 'shell', 'sections']);

const NON_COMPONENT_STEMS = new Set([
  'index', 'main', 'app', 'page', 'layout', 'loading', 'error', 'not-found', 'template', 'route', 'routes', 'root',
  'entry', 'entry-client', 'entry-server', 'server', 'client', 'middleware', 'vite-env', 'env', 'setup', 'setuptests',
  '_app', '_document', 'document', 'global-error', 'default', 'head', 'providers', 'provider', 'config', 'types',
  'utils', 'constants', 'theme', 'registry', 'mdx-components',
]);

const TEST_FILE = /\.(test|spec|stories|story|e2e|bench|d)\.[a-z]+$/i;

export function segmentsOf(p: string): string[] {
  return dirOf(p).split('/').filter(Boolean).map((s) => s.toLowerCase());
}

export function isExamplePath(p: string): boolean {
  const lower = p.toLowerCase();
  return (
    segmentsOf(p).some((s) => EXAMPLE_DIRS.has(s)) ||
    /\.(stories|story|demo|example)\.[a-z]+$/.test(lower) ||
    /(^|[-_.])(demo|example|preview)s?\.[a-z]+$/.test(baseOf(lower)) ||
    /[a-z0-9](Demo|Example|Preview)\.[a-z]+$/.test(baseOf(p))
  );
}

function isNoisePath(p: string): boolean {
  if (TEST_FILE.test(p)) return true;
  return segmentsOf(p).some((s) => NON_COMPONENT_DIRS.has(s) || EXAMPLE_DIRS.has(s));
}

function confidenceFor(p: string, hasProps: boolean): number {
  const segments = segmentsOf(p);
  let confidence = 0.45;
  if (segments.some((s) => COMPONENT_DIRS.has(s))) confidence += 0.2;
  if (hasProps) confidence += 0.1;
  if (segments.some((s) => SITE_DIRS.has(s))) confidence -= 0.2;
  return Math.max(0.1, Math.min(0.85, Math.round(confidence * 100) / 100));
}

function fileOf(ws: Workspace, p: string, role: ComponentFile['role']): ComponentFile {
  return { path: p, role, size: ws.entry(p)?.size, upstreamUrl: ws.upstreamUrl(p) };
}

/**
 * Directories that describe a component with `meta.json` (title and
 * description) next to an implementation file. Animate UI uses this layout.
 */
export class MetaJsonDetector implements ComponentDetector {
  readonly name = 'meta-json';

  detect(ws: Workspace, claims: Claims): Candidate[] {
    const candidates: Candidate[] = [];
    for (const metaPath of ws.byBase.get('meta.json') ?? []) {
      if (claims.isClaimed(metaPath) || TEST_FILE.test(metaPath) || segmentsOf(metaPath).some((s) => s === 'fixtures' || s === '__snapshots__' || s === 'test' || s === 'tests')) continue;
      const meta = ws.readJson(metaPath) as Record<string, unknown> | undefined;
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)) continue;
      const title = typeof meta.title === 'string' ? meta.title.trim() : typeof meta.name === 'string' ? meta.name.trim() : '';
      if (!title || Array.isArray(meta.pages)) continue;
      const dir = dirOf(metaPath);
      const dirName = baseOf(dir);
      const siblings = (ws.byDir.get(dir) ?? []).filter((p) => p !== metaPath);
      const code = siblings.filter((p) => COMPONENT_EXTENSIONS.has(extOf(p)) && !TEST_FILE.test(p));
      const main =
        code.find((p) => stemOf(p) === 'index') ??
        code.find((p) => slugify(stemOf(p)) === slugify(dirName)) ??
        (code.length === 1 ? code[0] : undefined);
      if (!main) continue;
      claims.claimDir(dir);
      const files = [
        fileOf(ws, main, 'source'),
        ...siblings.filter((p) => p !== main && (COMPONENT_EXTENSIONS.has(extOf(p)) || STYLE_EXTENSIONS.has(extOf(p))) && !TEST_FILE.test(p))
          .map((p) => fileOf(ws, p, STYLE_EXTENSIONS.has(extOf(p)) ? 'style' : 'source')),
      ];
      const keywords = Array.isArray(meta.keywords) ? meta.keywords.filter((k): k is string => typeof k === 'string').slice(0, 30) : [];
      const categories = Array.isArray(meta.categories) ? meta.categories.filter((k): k is string => typeof k === 'string').slice(0, 10) : [];
      candidates.push({
        key: `meta:${dir}`,
        name: title,
        slug: slugify(dirName) || slugify(title),
        title,
        description: typeof meta.description === 'string' && meta.description.trim()
          ? { text: meta.description.trim(), basis: `meta.json "${metaPath}"` }
          : undefined,
        declaredCategories: categories,
        keywords,
        files,
        detection: { method: 'meta-json', confidence: 0.85, evidence: [`meta.json with title next to ${baseOf(main)}`] },
        fromRegistry: false,
        anchor: dir,
      });
    }
    return candidates;
  }
}

/**
 * Fallback for repositories and local projects without structured metadata.
 * A component is a directory with an `index` file (or a file named after the
 * directory) or a single file that exports a JSX component.
 */
export class ConventionDetector implements ComponentDetector {
  readonly name = 'convention';

  detect(ws: Workspace, claims: Claims): Candidate[] {
    const candidates: Candidate[] = [];
    const used = new Set<string>();
    const dirs = [...ws.byDir.keys()].sort();

    // Directory components first: `Button/index.tsx` or `Button/Button.tsx`.
    for (const dir of dirs) {
      if (!dir || claims.isClaimed(dir) || isNoisePath(`${dir}/x`)) continue;
      const dirName = baseOf(dir);
      const lowerName = dirName.toLowerCase();
      if (NON_COMPONENT_STEMS.has(lowerName) || COMPONENT_DIRS.has(lowerName) || CONTAINER_DIRS.has(lowerName)) continue;
      // A package root is a library, not one component.
      if (ws.scopes.some((scope) => scope.dir === dir)) continue;
      const files = (ws.byDir.get(dir) ?? []).filter((p) => !TEST_FILE.test(p) && !claims.isClaimed(p));
      const code = files.filter((p) => COMPONENT_EXTENSIONS.has(extOf(p)));
      const main =
        code.find((p) => stemOf(p) === 'index' && /\.(tsx|jsx|vue|svelte)$/.test(p)) ??
        code.find((p) => slugify(stemOf(p)) === slugify(dirName) && /\.(tsx|jsx|vue|svelte|astro)$/.test(p)) ??
        code.find((p) => stemOf(p) === 'index');
      if (!main) continue;
      const analysis = ws.code(main);
      const exportsComponent = analysis?.exports.some((e) => e.kind === 'component') ?? false;
      const reexportsComponent = stemOf(main) === 'index' && !exportsComponent && code.some((p) => p !== main && ws.code(p)?.exports.some((e) => e.kind === 'component'));
      if (!exportsComponent && !reexportsComponent) continue;
      const hasProps = code.some((p) => (ws.code(p)?.props.length ?? 0) > 0);
      const componentFiles = files.filter((p) => COMPONENT_EXTENSIONS.has(extOf(p)) || STYLE_EXTENSIONS.has(extOf(p)));
      for (const p of componentFiles) used.add(p);
      const primaryExport = analysis?.exports.find((e) => e.kind === 'component' && e.isDefault) ?? analysis?.exports.find((e) => e.kind === 'component');
      const name = primaryExport && primaryExport.name !== 'default' && slugify(primaryExport.name) === slugify(dirName) ? primaryExport.name : dirName;
      candidates.push({
        key: `dir:${dir}`,
        name,
        slug: slugify(dirName),
        files: [main, ...componentFiles.filter((p) => p !== main)].map((p) =>
          fileOf(ws, p, STYLE_EXTENSIONS.has(extOf(p)) ? 'style' : 'source'),
        ),
        detection: {
          method: 'convention',
          confidence: confidenceFor(main, hasProps),
          evidence: [`directory ${dir} with ${baseOf(main)} exporting a component`],
        },
        fromRegistry: false,
        anchor: dir,
      });
      claims.claimDir(dir);
    }

    // Single-file components.
    for (const file of ws.files) {
      const p = file.path;
      if (used.has(p) || claims.isClaimed(p) || isNoisePath(p)) continue;
      const ext = extOf(p);
      if (!/^\.(tsx|jsx|vue|svelte|astro)$/.test(ext)) continue;
      const stem = stemOf(p);
      if (NON_COMPONENT_STEMS.has(stem.toLowerCase())) continue;
      const analysis = ws.code(p);
      if (!analysis) continue;
      const components = analysis.exports.filter((e) => e.kind === 'component');
      if (components.length === 0) continue;
      const primary = components.find((e) => slugify(e.name) === slugify(stem)) ?? components.find((e) => e.isDefault) ?? components[0]!;
      const name = primary.name === 'default' || ext === '.vue' || ext === '.svelte' ? toPascal(stem) : primary.name;
      const styles = (ws.byDir.get(dirOf(p)) ?? []).filter((s) => STYLE_EXTENSIONS.has(extOf(s)) && stemOf(s) === stem);
      candidates.push({
        key: `file:${p}`,
        name,
        slug: slugify(stem),
        files: [fileOf(ws, p, 'source'), ...styles.map((s) => fileOf(ws, s, 'style'))],
        detection: {
          method: 'convention',
          confidence: confidenceFor(p, analysis.props.length > 0),
          evidence: [`${baseOf(p)} exports ${components.map((c) => c.name).slice(0, 5).join(', ')}`],
        },
        fromRegistry: false,
        anchor: p,
      });
    }
    return candidates;
  }
}

function toPascal(stem: string): string {
  return slugify(stem)
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}
