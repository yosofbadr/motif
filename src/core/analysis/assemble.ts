import type {
  Classified,
  ComponentFile,
  ComponentRecord,
  Dependency,
  DocReference,
  ExportedSymbol,
  Framework,
  LicenseInfo,
} from '../../shared/types.js';
import { collapseWhitespace, displayName, slugify, sortedUniq, truncate } from '../../shared/text.js';
import { embeddedKey, type Candidate } from './candidate.js';
import { classifyCategory, detectFramework, detectStyling } from './classify.js';
import { isRelativeImport, packageNameOf, type CodeAnalysis } from './code.js';
import { EXAMPLE_DIRS, isExamplePath } from './conventions.js';
import { UNKNOWN_LICENSE } from './license.js';
import { enginesForPackages, tagsForSignal } from './signals.js';
import { baseOf, COMPONENT_EXTENSIONS, dirOf, DOC_EXTENSIONS, extOf, stemOf, type Workspace } from './workspace.js';

const GENERIC_DOC_SLUGS = new Set([
  'index', 'readme', 'changelog', 'introduction', 'installation', 'install', 'getting-started', 'get-started',
  'contributing', 'license', 'licence', 'overview', 'docs', 'faq', 'cli', 'mcp', 'skills', 'usage', 'setup',
  'theming', 'theme', 'code-of-conduct', 'security', 'roadmap', 'meta', 'page', 'components', 'react', 'vue',
]);

const DEMO_WORDS = new Set([
  'demo', 'demos', 'example', 'examples', 'preview', 'basic', 'usage', 'default', 'simple', 'advanced', 'custom',
  'story', 'stories', 'playground', 'variant', 'variants', 'sample', 'showcase',
]);

/** Packages that identify the framework rather than a dependency the user must add. */
const FRAMEWORK_PACKAGES = new Set(['react', 'react-dom', 'vue', 'svelte', 'solid-js', '@angular/core']);

const MAX_DOCS = 5;
const MAX_EXAMPLES = 8;
const MAX_RELATED = 12;
const MAX_SEARCH_TEXT = 6000;

/** Last two path segments without extension: `components/core/accordion.tsx` -> `core/accordion`. */
function pathTail(p: string): string {
  const segments = p.replace(/\.[^./]+$/, '').split('/').filter(Boolean);
  const last = segments.at(-1);
  const tail = last === 'index' ? segments.slice(-3, -1) : segments.slice(-2);
  return tail.join('/').toLowerCase();
}

/**
 * Files written as instructions for coding agents. They are not component
 * documentation, and indexing them as docs would surface repository-authored
 * agent instructions in search results.
 */
const AGENT_INSTRUCTION_DIRS = new Set(['skills', '.claude', '.cursor', '.codex', '.agents', '.agent', '.github', '.windsurf', '.opencode', 'prompts']);
const AGENT_INSTRUCTION_FILES = new Set(['agents.md', 'claude.md', 'skill.md', 'gemini.md', '.cursorrules', 'llms.txt', 'llms-full.txt']);

export function isAgentInstructionPath(p: string): boolean {
  const segments = p.toLowerCase().split('/');
  if (AGENT_INSTRUCTION_FILES.has(segments.at(-1) ?? '')) return true;
  return segments.slice(0, -1).some((segment) => AGENT_INSTRUCTION_DIRS.has(segment));
}

const FRAMEWORK_DIRS = new Set<string>(['react', 'vue', 'svelte', 'solid', 'angular'] satisfies Framework[]);
const EXTENSION_FRAMEWORKS: Record<string, Framework[]> = { '.vue': ['vue'], '.svelte': ['svelte'], '.tsx': ['react', 'solid'], '.jsx': ['react', 'solid'] };

/** The framework folders above a file, as in `docs/vue/tilt.mdx`. */
const frameworkDirs = (file: string): string[] => file.split('/').slice(0, -1).filter((dir) => FRAMEWORK_DIRS.has(dir));

/** False when a file's folder or extension belongs to another framework than the component's. */
function couldShow(file: string, framework: Framework): boolean {
  if (!FRAMEWORK_DIRS.has(framework)) return true;
  const dirs = frameworkDirs(file);
  return (!dirs.length || dirs.includes(framework)) && (EXTENSION_FRAMEWORKS[extOf(file)]?.includes(framework) ?? true);
}

/** Markdown and MDX files indexed by the component slug they describe. */
export class DocIndex {
  private readonly bySlug = new Map<string, string[]>();
  private readonly strong = new Map<string, Set<string>>();

  constructor(private readonly ws: Workspace) {
    for (const file of ws.files) {
      if (!DOC_EXTENSIONS.has(extOf(file.path)) || isAgentInstructionPath(file.path)) continue;
      let slug = slugify(stemOf(file.path));
      if (slug === 'index' || slug === 'page' || slug === 'readme') slug = slugify(baseOf(dirOf(file.path)));
      if (!slug || GENERIC_DOC_SLUGS.has(slug)) continue;
      const list = this.bySlug.get(slug);
      if (list) list.push(file.path);
      else this.bySlug.set(slug, [file.path]);
    }
  }

  /** Record which candidates each doc page references explicitly (import paths, `filePath=` attributes). */
  prepare(candidates: Candidate[]): void {
    for (const candidate of candidates) {
      const docs = this.bySlug.get(candidate.slug);
      if (!docs) continue;
      const tails = new Set([pathTail(candidate.anchor), ...candidate.files.filter((f) => !f.embedded).map((f) => pathTail(f.path))]);
      for (const doc of docs) {
        const references = this.ws.doc(doc)?.references ?? [];
        const hit = references.some((ref) => {
          const normalized = ref.replace(/\.[a-z]+$/i, '').toLowerCase();
          return [...tails].some((tail) => tail.includes('/') && (normalized === tail || normalized.endsWith(`/${tail}`)));
        });
        if (!hit) continue;
        const set = this.strong.get(doc) ?? new Set<string>();
        set.add(candidate.key);
        this.strong.set(doc, set);
      }
    }
  }

  lookup(candidate: Candidate, framework: Framework): string[] {
    const docs = new Set([...(this.bySlug.get(candidate.slug) ?? []), ...(this.bySlug.get(slugify(candidate.name)) ?? [])]);
    const result: string[] = [];
    for (const doc of docs) {
      const strong = this.strong.get(doc);
      if ((strong && !strong.has(candidate.key)) || !couldShow(doc, framework)) continue;
      result.push(doc);
    }
    // A library with a folder of pages for this framework keeps the others for another one.
    const own = result.filter((doc) => frameworkDirs(doc).includes(framework));
    return (own.length ? own : result)
      // Explicitly linked docs first, then by path.
      .sort((a, b) => Number(this.strong.has(b)) - Number(this.strong.has(a)) || a.localeCompare(b))
      .slice(0, MAX_DOCS);
  }
}

/** Demo, example and story files indexed by the component slug they demonstrate. */
export class ExampleIndex {
  private readonly byKey = new Map<string, Set<string>>();

  constructor(ws: Workspace) {
    for (const file of ws.files) {
      if (!COMPONENT_EXTENSIONS.has(extOf(file.path)) || !isExamplePath(file.path)) continue;
      const keys = new Set<string>();
      const tokens = slugify(stemOf(file.path)).split('-').filter(Boolean);
      keys.add(tokens.join('-'));
      while (tokens.length > 1 && (DEMO_WORDS.has(tokens.at(-1)!) || /^\d+$/.test(tokens.at(-1)!))) {
        tokens.pop();
        keys.add(tokens.join('-'));
      }
      const parent = baseOf(dirOf(file.path));
      if (parent && !EXAMPLE_DIRS.has(parent.toLowerCase())) keys.add(slugify(parent));
      for (const key of keys) {
        if (!key) continue;
        const set = this.byKey.get(key) ?? new Set<string>();
        set.add(file.path);
        this.byKey.set(key, set);
      }
    }
  }

  lookup(slug: string, exclude: Set<string>, framework: Framework): string[] {
    return [...(this.byKey.get(slug) ?? [])].filter((p) => !exclude.has(p) && couldShow(p, framework)).sort().slice(0, MAX_EXAMPLES);
  }
}

interface SourceAnalysis {
  file: ComponentFile;
  analysis: CodeAnalysis | null;
  signals: string[];
  extension: string;
}

/** Turn a detector candidate into a complete component record. */
export function assembleRecord(ws: Workspace, candidate: Candidate, docIndex: DocIndex, exampleIndex: ExampleIndex): ComponentRecord {
  const sources: SourceAnalysis[] = candidate.files
    .filter((file) => file.role === 'source' || file.role === 'style')
    .map((file) => {
      const embedded = file.embedded ? candidate.embedded?.get(embeddedKey(file)) : undefined;
      const extension = extOf(file.label ?? file.path);
      const analysis = embedded
        ? ws.analysis(file.path, { key: `${embeddedKey(file).slice(file.path.length + 1)}/${embedded.label}`, text: embedded.text })
        : file.embedded
          ? null
          : ws.analysis(file.path);
      return {
        file,
        analysis: analysis?.kind === 'code' ? analysis : null,
        signals: analysis && analysis.kind !== 'doc' ? analysis.signals : [],
        extension,
      };
    });
  const code = sources.filter((s) => s.analysis).map((s) => s.analysis!);

  // Related files: relative imports that are not part of the component itself.
  const filePaths = new Set(candidate.files.map((f) => f.path));
  const related: ComponentFile[] = [];
  for (const source of sources) {
    if (source.file.embedded || !source.analysis) continue;
    for (const imp of source.analysis.imports) {
      if (!isRelativeImport(imp.source)) continue;
      const resolved = ws.resolveImport(source.file.path, imp.source);
      if (!resolved || filePaths.has(resolved) || related.length >= MAX_RELATED) continue;
      filePaths.add(resolved);
      related.push({ path: resolved, role: 'related', size: ws.entry(resolved)?.size, upstreamUrl: ws.upstreamUrl(resolved) });
    }
  }

  // Packages imported by the component.
  const importedPackages = new Set<string>();
  for (const analysis of code) {
    for (const imp of analysis.imports) {
      if (imp.typeOnly) continue;
      const pkg = packageNameOf(imp.source);
      if (!pkg) continue;
      if (ws.declaredPackages.size > 0 && !ws.declaredPackages.has(pkg) && !ws.workspacePackages.has(pkg) && !pkg.includes('/') && !FRAMEWORK_PACKAGES.has(pkg)) {
        // Likely a path alias such as `cn` or `components`; not an npm package.
        continue;
      }
      importedPackages.add(pkg);
    }
  }

  const scope = ws.scopeOf(candidate.anchor);
  const versionOf = (name: string): string | undefined => scope?.dependencies[name] ?? ws.scopes.find((s) => s.dependencies[name])?.dependencies[name];
  const registryRuntime = candidate.registryDependencies?.runtime ?? [];
  let runtime: Dependency[];
  let basis: ComponentRecord['dependencies']['basis'];
  if (registryRuntime.length > 0) {
    runtime = registryRuntime;
    basis = 'registry';
  } else {
    runtime = [...importedPackages]
      .filter((pkg) => !FRAMEWORK_PACKAGES.has(pkg))
      .sort()
      .map((name) => ({ name, version: versionOf(name) }));
    basis = runtime.length > 0 ? (candidate.fromRegistry ? 'mixed' : 'imports') : 'none';
  }

  // Animation engines and behaviour tags.
  const allSignals = new Map<string, string>();
  for (const source of sources) for (const signal of source.signals) if (!allSignals.has(signal)) allSignals.set(signal, source.file.label ?? source.file.path);
  const engines = new Set(enginesForPackages([...importedPackages, ...runtime.map((d) => d.name)]));
  if (allSignals.has('css-keyframes')) engines.add('css-keyframes');
  if (allSignals.has('css-transition') && engines.size === 0) engines.add('css-transitions');
  if (allSignals.has('webgl')) engines.add('webgl');
  if (allSignals.has('canvas-2d')) engines.add('canvas');
  if (allSignals.has('web-animations')) engines.add('web-animations-api');
  if (allSignals.has('view-transition')) engines.add('view-transitions');
  const engineList = [...engines].sort();

  const tags = new Map<string, Classified<string>>();
  for (const [signal, file] of allSignals) {
    for (const tag of tagsForSignal(signal)) {
      if (!tags.has(tag)) tags.set(tag, { value: tag, provenance: 'inferred', basis: `code signal "${signal}" in ${baseOf(file)}` });
    }
  }
  if (engineList.length > 0 && !tags.has('animated')) {
    tags.set('animated', { value: 'animated', provenance: 'inferred', basis: `animation engine: ${engineList.join(', ')}` });
  }

  const extensions = sources.map((s) => s.extension);
  const framework = detectFramework({
    extensions,
    packages: [...importedPackages],
    hasJsx: code.some((c) => c.hasJsx),
    fromRegistry: candidate.fromRegistry,
  });

  // Docs and examples.
  const docs: DocReference[] = docIndex.lookup(candidate, framework.value).map((p) => {
    const doc = ws.doc(p);
    return {
      path: p,
      title: doc?.title ?? undefined,
      description: doc?.description ?? undefined,
      headings: (doc?.headings ?? []).slice(0, 12),
      upstreamUrl: ws.upstreamUrl(p),
    };
  });
  const exampleExclude = new Set(candidate.files.map((f) => f.path));
  const examples = [...(candidate.examples ?? [])];
  for (const p of exampleIndex.lookup(candidate.slug, exampleExclude, framework.value)) {
    if (examples.length >= MAX_EXAMPLES) break;
    if (!examples.some((e) => e.path === p)) examples.push({ path: p, role: 'example', size: ws.entry(p)?.size, upstreamUrl: ws.upstreamUrl(p) });
  }

  // Description: declared metadata, then docs, then a JSDoc comment.
  let description = candidate.description?.text ?? null;
  let descriptionBasis = candidate.description?.basis ?? null;
  const docWithDescription = docs.find((d) => d.description);
  if (!description && docWithDescription) {
    description = docWithDescription.description!;
    descriptionBasis = `docs ${docWithDescription.path}`;
  }
  const jsdoc = code.find((c) => c.leadingDoc)?.leadingDoc ?? null;
  if (!description && jsdoc) {
    description = jsdoc;
    descriptionBasis = 'JSDoc comment';
  }

  const anchorDirs = (ws.has(candidate.anchor) ? dirOf(candidate.anchor) : candidate.anchor)
    .split('/')
    .filter(Boolean)
    .reverse();
  const category = classifyCategory({
    name: candidate.name,
    title: candidate.title,
    description,
    declared: candidate.declaredCategories,
    directories: anchorDirs.slice(anchorDirs[0] && slugify(anchorDirs[0]) === candidate.slug ? 1 : 0),
    ignore: candidate.libraryWords,
  });

  const language = code.some((c) => c.language === 'typescript')
    ? 'typescript'
    : extensions.some((e) => ['.ts', '.tsx', '.mts'].includes(e))
      ? 'typescript'
      : code.length > 0 || extensions.some((e) => ['.js', '.jsx', '.mjs'].includes(e))
        ? 'javascript'
        : 'unknown';
  const styling = detectStyling({
    packages: [...importedPackages, ...runtime.map((d) => d.name)],
    files: candidate.files.map((f) => f.label ?? f.path),
    text: sources.map((s) => (s.file.embedded ? candidate.embedded?.get(`${s.file.path}#${s.file.embedded.index}`)?.text ?? '' : ws.read(s.file.path) ?? '')).join('\n').slice(0, 200_000),
    hasCssVars: candidate.hasCssVars,
  });

  // Public API.
  const exportsSeen = new Map<string, ExportedSymbol>();
  for (const analysis of code) {
    for (const symbol of analysis.exports) {
      if (symbol.kind === 'type' || exportsSeen.has(symbol.name)) continue;
      exportsSeen.set(symbol.name, symbol);
    }
  }
  const exportsList = [...exportsSeen.values()].slice(0, 40);
  const wantedProps = `${candidate.name.replace(/[^A-Za-z0-9]/g, '')}Props`.toLowerCase();
  const props = code
    .flatMap((c) => c.props)
    .sort((a, b) => Number(b.typeName.toLowerCase() === wantedProps) - Number(a.typeName.toLowerCase() === wantedProps))
    .slice(0, 6);

  // Licence: nearest licence file, with file-level SPDX headers noted on files.
  const license: LicenseInfo = ws.licenseFor(candidate.anchor) ?? UNKNOWN_LICENSE;
  const files = [...candidate.files, ...related].map((file) => {
    const analysis = sources.find((s) => s.file === file)?.analysis ?? (file.role === 'related' && !file.embedded ? ws.code(file.path) : null);
    if (analysis?.spdx && analysis.spdx !== license.spdx) return { ...file, license: analysis.spdx };
    return file;
  });

  const keywords = sortedUniq((candidate.keywords ?? []).map((k) => k.toLowerCase()));
  const searchText = truncate(
    collapseWhitespace(
      [
        docs.map((d) => [d.title, d.description, d.headings.join(' ')].filter(Boolean).join(' ')).join(' '),
        jsdoc ?? '',
        props.flatMap((group) => group.props.map((p) => p.name)).join(' '),
        docs.map((d) => ws.doc(d.path)?.text ?? '').join(' '),
      ].join(' '),
    ),
    MAX_SEARCH_TEXT,
  );

  let confidence = candidate.detection.confidence;
  if (candidate.detection.method === 'convention' && docs.length > 0) confidence = Math.min(0.9, confidence + 0.1);

  return {
    key: candidate.key,
    slug: candidate.slug,
    name: displayName(candidate.name) || candidate.slug,
    title: displayName(candidate.title ?? candidate.name) || candidate.slug,
    description,
    descriptionBasis,
    category,
    framework,
    language,
    styling,
    files,
    variants: candidate.variants ?? [],
    examples,
    docs,
    dependencies: {
      runtime,
      dev: candidate.registryDependencies?.dev ?? [],
      registry: candidate.registryDependencies?.registry ?? [],
      basis,
    },
    animation: engineList.length ? { engines: engineList, basis: 'imported packages and code signals' } : null,
    tags: [...tags.values()].sort((a, b) => a.value.localeCompare(b.value)),
    keywords,
    api: { exports: exportsList, props },
    license,
    detection: { ...candidate.detection, confidence: Math.round(confidence * 100) / 100 },
    searchText,
  };
}
