import path from 'node:path';
import { MotifError } from '../../shared/errors.js';
import { enginesForPackages } from '../analysis/signals.js';
import { registryRefName } from '../analysis/registry.js';
import { scanRootOf } from '../indexer/indexer.js';
import { licenseGuidance, type Motif } from '../motif.js';
import { needsOf, withoutAlias } from './component.js';
import { findImport, isPackageName, readProject, undeclaredFramework, versionIn, type PackageManager, type Project } from './project.js';
import { compareVersions, majorOf } from './versions.js';

/**
 * What it takes to reuse a component in a project: facts to act on, not a
 * score. Everything is read from manifests; nothing is installed, run or
 * written.
 */

export interface PackageNeed {
  name: string;
  /** Range the component or its library asks for, when known. */
  wanted: string | null;
  /** Installed version, or the range the project declares. */
  have: string | null;
  status: 'ok' | 'missing' | 'conflict' | 'internal';
  note?: string;
}

export interface LocalNeed {
  name: string;
  /** The import in the component's source, or null when only the registry names it. */
  import: string | null;
  status: 'present' | 'missing' | 'unknown';
  /** Project-relative file, when present. */
  path: string | null;
  /** The import to write in this project, when it differs from the source's. */
  importAs?: string;
  /** The same thing in motif's index, when it is missing here. */
  componentId?: string;
  note?: string;
}

export interface FitCheck {
  topic: 'framework' | 'react' | 'tailwind' | 'language' | 'animation' | 'aliases' | 'css' | 'files';
  level: 'ok' | 'warn' | 'problem';
  message: string;
}

export interface Fit {
  id: string;
  name: string;
  library: string;
  /** `needs-changes` means something in `packages`, `local` or `checks` has to be dealt with first. */
  verdict: 'fits' | 'needs-changes' | 'does-not-fit';
  project: {
    dir: string;
    name: string | null;
    packageManager: PackageManager | null;
    frameworks: string[];
    react: string | null;
    tailwind: string | null;
    typescript: boolean;
    engines: string[];
    shadcn: boolean;
    aliases: string[];
  };
  packages: PackageNeed[];
  local: LocalNeed[];
  checks: FitCheck[];
  /** CSS the registry item adds. Null when there is none, or it is too long to repeat. */
  css: Record<string, unknown> | null;
  /** Command for the missing packages. Motif does not run it. */
  install: string | null;
  license: string | null;
  licenseGuidance: string;
  notes: string[];
}

const MAX_CSS = 6_000;
const INSTALL: Record<PackageManager, string> = { npm: 'npm install', pnpm: 'pnpm add', yarn: 'yarn add', bun: 'bun add' };
/** Ranges that are safe to paste into a shell. */
const PLAIN_RANGE = /^[~^]?\d+(?:\.\d+){0,2}$/;

function packageNeed(name: string, wanted: string | null, project: Project): PackageNeed {
  if (wanted?.startsWith('workspace:')) return { name, wanted: null, have: null, status: 'internal', note: "A package of the library's own workspace. Copy the code it uses, or check whether it is on npm." };
  const range = wanted && !/^[a-z]+:/i.test(wanted) ? wanted : null;
  const found = versionIn(project, name);
  if (!found) {
    const older = name === 'motion' ? versionIn(project, 'framer-motion') : null;
    return { name, wanted: range, have: null, status: 'missing', ...(older ? { note: `The project has framer-motion ${older.version}, the older name of this package. From version 11 on, importing from "framer-motion" instead of "motion/react" usually works.` } : {}) };
  }
  const match = compareVersions(range, found.version);
  const conflict = match === 'older' || match === 'newer';
  return { name, wanted: range, have: found.version, status: conflict ? 'conflict' : 'ok', ...(conflict ? { note: `The project has ${match === 'older' ? 'an older' : 'a newer'} breaking release.` } : {}) };
}

/** The places an import can land in this project, following shadcn's own rewriting of `@/registry/...`. */
function candidates(specifier: string, project: Project): string[] {
  const tail = withoutAlias(specifier).replace(/^registry\/(?:[^/]+\/)?(?=(?:ui|lib|hooks|components|blocks)\/)/, '').replace(/^registry\/[^/]+\//, 'components/').replace(/^components\/(?=(?:ui|lib|hooks)\/)/, '');
  const [group = '', ...rest] = tail.split('/');
  const name = rest.join('/');
  const { ui, components, lib, hooks, utils } = project.shadcn ?? {};
  const mapped: Record<string, (string | undefined)[]> = {
    ui: [ui && `${ui}/${name}`, components && `${components}/ui/${name}`, `@/components/ui/${name}`],
    components: [components && `${components}/${name}`, `@/components/${name}`],
    lib: [name === 'utils' ? utils : undefined, lib && `${lib}/${name}`, `@/lib/${name}`],
    hooks: [hooks && `${hooks}/${name}`, `@/hooks/${name}`],
  };
  return [...(name ? (mapped[group] ?? []) : []), specifier].filter((c): c is string => Boolean(c));
}

function localNeed(name: string, specifiers: string[], imported: string | null, project: Project): LocalNeed {
  let known = false;
  for (const specifier of specifiers.flatMap((s) => candidates(s, project))) {
    const found = findImport(project, specifier);
    known ||= found.known;
    if (found.file) return { name, import: imported, status: 'present', path: path.relative(project.dir, found.file), ...(specifier === imported ? {} : { importAs: specifier }) };
  }
  return { name, import: imported, status: known ? 'missing' : 'unknown', path: null };
}

export function checkFit(motif: Motif, ref: string, projectDir: string): Fit {
  if (!path.isAbsolute(projectDir)) throw new MotifError('USAGE', 'The project must be an absolute path.');
  const component = motif.getComponent(ref);
  const source = motif.getSource(component.sourceId);
  const project = readProject(projectDir);
  const license = { license: component.license?.spdx ?? component.license?.name ?? null, licenseGuidance: licenseGuidance(component.license) };
  const about = { id: component.id, name: component.name, library: component.library };
  const react = versionIn(project, 'react')?.version ?? null;
  const tailwind = versionIn(project, 'tailwindcss')?.version ?? null;
  const summary: Fit['project'] = {
    dir: project.dir,
    name: project.name,
    packageManager: project.packageManager,
    frameworks: project.frameworks,
    react,
    tailwind,
    typescript: project.typescript,
    engines: project.engines,
    shadcn: project.shadcn !== null,
    aliases: project.paths.map((p) => p.pattern).slice(0, 10),
  };
  const framework = component.framework.value;
  const neutral = framework === 'unknown' || framework === 'html';
  if (!neutral && project.frameworks.length && !project.frameworks.includes(framework)) {
    // The rest of the list would be beside the point.
    const message = `It is written for ${framework}, and the project uses ${project.frameworks.join(' and ')}.`;
    return { ...about, verdict: 'does-not-fit', project: summary, packages: [], local: [], checks: [{ topic: 'framework', level: 'problem', message }], css: null, install: null, ...license, notes: project.notes };
  }

  const needs = needsOf(motif, component, source, scanRootOf(source));
  const checks: FitCheck[] = [];
  const check = (topic: FitCheck['topic'], level: FitCheck['level'], message: string) => checks.push({ topic, level, message });

  if (!neutral && !project.frameworks.length) {
    const installed = undeclaredFramework(project, framework);
    if (installed) check('framework', 'warn', `It needs ${framework}. The project does not declare it, but ${installed} is installed, probably through another package.`);
    else check('framework', 'problem', `It needs ${framework}, which the project does not declare.`);
  }

  const libraryReact = needs.libraryVersions.get('react') ?? null;
  if (framework === 'react' && react) {
    const older = compareVersions(libraryReact, react) === 'older';
    if (older) check('react', 'warn', `The library develops against React ${libraryReact}, and the project has ${react}. Look for newer APIs, such as \`ref\` as a plain prop.`);
    else check('react', 'ok', `React ${react}.`);
  }

  if (component.styling.includes('tailwind')) {
    // A registry item says which generation its styles are for; otherwise the library's own version does.
    const wants = needs.css?.tailwind ? 3 : (needs.css?.cssVars as { theme?: unknown } | undefined)?.theme ? 4 : majorOf(needs.libraryVersions.get('tailwindcss'));
    const got = majorOf(tailwind);
    if (!tailwind) check('tailwind', 'problem', 'It is styled with Tailwind, which the project does not have.');
    else if (wants && got && wants !== got) check('tailwind', 'warn', `It is written for Tailwind ${wants}, and the project has ${tailwind}. ${got < wants ? 'Some classes and theme variables do not exist there.' : 'Theme values in tailwind.config belong in CSS now, and some classes were renamed.'}`);
    else check('tailwind', 'ok', `Tailwind ${tailwind}.`);
  }

  if (component.language === 'typescript' && !project.typescript) {
    const js = component.variants.find((v) => /^js\b/.test(v.label));
    check('language', 'warn', `It is TypeScript, and the project has none.${js ? ` The variant "${js.label}" is JavaScript.` : ' Remove the types when you copy it.'}`);
  }

  const packages = component.dependencies.runtime.filter((d) => isPackageName(d.name)).map((d) => packageNeed(d.name, d.version ?? needs.libraryVersions.get(d.name) ?? null, project));

  const engines = component.animation?.engines ?? [];
  // Only what a package proves: an engine found in the code alone needs no install.
  const fromPackages = engines.filter((e) => enginesForPackages(packages.map((p) => p.name)).includes(e) && e !== 'tailwindcss-animate');
  const present = project.engines.filter((e) => e !== 'tailwindcss-animate');
  const added = fromPackages.filter((e) => !present.includes(e));
  if (added.length && present.length) check('animation', 'warn', `It adds ${added.join(' and ')}. The project already animates with ${present.join(' and ')}; look for a component that uses that.`);
  else if (fromPackages.length && !added.length) check('animation', 'ok', `The project already uses ${fromPackages.join(' and ')}.`);

  const local = needs.aliased.map((specifier) => localNeed(path.posix.basename(withoutAlias(specifier)), [specifier], specifier, project));
  for (const item of component.dependencies.registry) {
    const name = registryRefName(item);
    // Some registries put the kind in the name: `v1/hooks-use-in-view` is the import `use-in-view`.
    const plain = path.posix.basename(name).replace(/^(?:ui|lib|hooks|components)-/, '');
    if (local.some((l) => l.name === name || l.name === plain)) continue;
    local.push(localNeed(name, name === 'utils' ? ['@/lib/utils'] : [`@/components/ui/${name}`, `@/components/${name}`, `@/hooks/${name}`, `@/lib/${name}`], null, project));
  }
  for (const need of local) {
    if (need.status === 'present') continue;
    const id = `${component.sourceId}/${need.name}`;
    if (id !== component.id && motif.store.getComponent(id)) need.componentId = id;
    else if (need.name === 'utils') need.note = "Usually shadcn's `cn` helper, which needs clsx and tailwind-merge.";
  }
  const unknown = local.filter((l) => l.status === 'unknown');
  if (unknown.length) {
    const alias = project.paths[0]?.pattern;
    check('aliases', 'warn', `No path alias in tsconfig.json or jsconfig.json covers ${unknown.map((l) => l.import ?? l.name).slice(0, 4).join(', ')}. ${alias ? `The project's alias is ${alias}. ` : ''}Rewrite these imports.`);
  } else {
    const moved = local.filter((l) => l.import && l.importAs);
    if (moved.length) check('aliases', 'warn', `The project keeps these elsewhere, so change the import: ${moved.map((l) => `${l.import} to ${l.importAs}`).slice(0, 4).join('; ')}.`);
  }
  if (needs.relative.length) check('files', 'warn', `It also imports files of the library that are not part of the component: ${needs.relative.slice(0, 6).join(', ')}.`);

  const cssText = needs.css ? JSON.stringify(needs.css) : '';
  if (needs.css) check('css', 'warn', `The registry item adds styles (${Object.keys(needs.css).join(', ')}) to the project's CSS. Copy them too, or the component will look wrong or not move.${cssText.length > MAX_CSS ? ' They are too long to repeat here; read the registry item.' : ''}`);

  const missing = packages.filter((p) => p.status === 'missing');
  const blocked = packages.some((p) => p.status !== 'ok') || local.some((l) => l.status !== 'present') || checks.some((c) => c.level !== 'ok');
  return {
    ...about,
    verdict: blocked ? 'needs-changes' : 'fits',
    project: summary,
    packages,
    local,
    checks,
    css: cssText.length > MAX_CSS ? null : needs.css,
    install: missing.length ? `${INSTALL[project.packageManager ?? 'npm']} ${missing.map((p) => (p.wanted && PLAIN_RANGE.test(p.wanted) ? `${p.name}@${p.wanted}` : p.name)).join(' ')}` : null,
    ...license,
    notes: project.notes,
  };
}
