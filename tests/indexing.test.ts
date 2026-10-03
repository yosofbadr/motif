import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { cleanupTempDirs, hostileRepo, localReactProject, metaJsonRepo, openMotif, shadcnRegistryRepo, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      const st = fs.lstatSync(p);
      out.push(`${path.relative(dir, p)}\t${st.size}\t${st.mtimeMs}`);
      if (entry.isDirectory() && !entry.isSymbolicLink()) walk(p);
    }
  };
  walk(dir);
  return out.sort();
}

describe('shadcn registry repository', () => {
  test('identifies components, examples, docs, dependencies and licence', async () => {
    const motif = openMotif();
    const repo = shadcnRegistryRepo();
    const result = await motif.addSource(repo, { name: 'reg' });
    expect(result.source.type).toBe('local');
    expect(result.index?.detectors.registry).toBe(2);
    expect(result.index?.warnings.join('\n')).toMatch(/escape-attempt.*skipped/);

    const ids = motif.search('', { library: ['reg'] }, { limit: 50 }).results.map((r) => r.id).sort();
    expect(ids).toEqual(['reg/fancy-accordion', 'reg/glow-button']);

    const accordion = motif.getComponent('reg/fancy-accordion');
    expect(accordion).toMatchObject({ name: 'Fancy Accordion', library: 'reg', language: 'typescript' });
    expect(accordion.description).toMatch(/collapsible accordion/);
    expect(accordion.category).toMatchObject({ value: 'disclosure', provenance: 'extracted' });
    expect(accordion.framework?.value).toBe('react');
    expect(accordion.files.map((f) => f.path)).toEqual(['registry/ui/fancy-accordion.tsx']);
    expect(accordion.examples.map((f) => f.path)).toEqual(['registry/examples/fancy-accordion-demo.tsx']);
    expect(accordion.docs.map((d) => d.path)).toEqual(['docs/fancy-accordion.mdx']);
    expect(accordion.dependencies.runtime.map((d) => d.name)).toContain('motion');
    expect(accordion.dependencies.registry).toEqual(['button']);
    expect(accordion.animation?.engines).toContain('motion');
    expect(accordion.license).toMatchObject({ spdx: 'MIT' });
    const exported = accordion.api.exports.find((e) => e.name === 'FancyAccordion');
    expect(exported?.kind).toBe('component');
    expect(accordion.api.props[0]?.props.map((p) => p.name)).toEqual(expect.arrayContaining(['items', 'multiple', 'className']));
    expect(accordion.detection.method).toBe('registry');

    const button = motif.getComponent('glow-button');
    expect(button.category).toMatchObject({ value: 'button', provenance: 'inferred' });
    expect(button.category?.basis).toBeTruthy();
    motif.close();
  });

  test('never runs package scripts and does not modify the local source', async () => {
    const motif = openMotif();
    const repo = shadcnRegistryRepo();
    const before = snapshot(repo);
    await motif.addSource(repo, { name: 'reg' });
    motif.indexOne('reg', { force: true });
    motif.readSource('reg/fancy-accordion', { all: true });
    expect(fs.existsSync(path.join(repo, 'PWNED'))).toBe(false);
    expect(fs.existsSync(path.join(repo, 'node_modules'))).toBe(false);
    expect(snapshot(repo)).toEqual(before);
    motif.close();
  });
});

describe('meta.json repository', () => {
  test('uses meta.json title, description and keywords', async () => {
    const motif = openMotif();
    const result = await motif.addSource(metaJsonRepo(), { name: 'meta' });
    expect(result.index?.detectors['meta-json']).toBe(2);
    const marquee = motif.getComponent('meta/marquee');
    expect(marquee.description).toBe('An infinite horizontal scrolling strip of logos.');
    expect(marquee.keywords).toEqual(expect.arrayContaining(['ticker', 'logos']));
    expect(marquee.license?.spdx).toBe('MIT');
    expect(motif.getComponent('meta/flip-text').animation?.engines).toContain('gsap');
    motif.close();
  });
});

describe('local React project', () => {
  test('finds components by convention and skips tests, hooks and pages', async () => {
    const motif = openMotif();
    const result = await motif.addSource(localReactProject(), { name: 'app' });
    const ids = motif.search('', { library: ['app'] }, { limit: 50 }).results.map((r) => r.id).sort();
    expect(ids).toEqual(['app/button', 'app/modal', 'app/sidebar']);
    expect(result.source.license?.spdx ?? null).toBeNull();

    const sidebar = motif.getComponent('app/sidebar');
    expect(sidebar.category?.value).toBe('navigation');
    expect(sidebar.dependencies.runtime.map((d) => d.name).sort()).toEqual(['lucide-react', 'motion']);
    expect(sidebar.license?.spdx ?? null).toBeNull();
    expect(motif.inspect('app/sidebar').licenseGuidance).toMatch(/unknown/i);
    expect(sidebar.detection.method).toBe('convention');
    expect(motif.getComponent('app/modal').files[0]?.path).toBe('src/components/Modal/index.tsx');
    motif.close();
  });
});

describe('hostile input', () => {
  test('ignores symlinks, oversized files and malformed JSON without failing', async () => {
    const motif = openMotif({ maxFileBytes: 100_000 });
    const { root } = hostileRepo();
    const result = await motif.addSource(root, { name: 'hostile' });
    expect(result.source.status).toBe('ready');
    const warnings = result.index?.warnings.join('\n') ?? '';
    expect(warnings).toMatch(/2 symlinks were not followed/);
    expect(warnings).toMatch(/Invalid JSON: registry.json/);
    expect(warnings).toMatch(/larger than 100000 bytes/);

    const ids = motif.search('', { library: ['hostile'] }, { limit: 50 }).results.map((r) => r.id);
    expect(ids).toContain('hostile/real-card');
    expect(ids).not.toContain('hostile/linked');
    expect(ids).not.toContain('hostile/huge-thing');
    const everything = JSON.stringify(ids.map((id) => motif.readSource(id, { all: true })));
    expect(everything).not.toContain('TOP SECRET');
    motif.close();
  });

  test('respects the file count limit', async () => {
    const motif = openMotif({ maxFiles: 3 });
    const result = await motif.addSource(localReactProject(), { name: 'app' });
    expect(result.index?.truncated).toBe(true);
    expect(result.index?.warnings.join('\n')).toMatch(/Stopped after 3 files/);
    motif.close();
  });
});

describe('incremental reindexing and stable ids', () => {
  test('skips unchanged trees, then applies adds, edits and removals', async () => {
    const motif = openMotif();
    const repo = localReactProject();
    const first = await motif.addSource(repo, { name: 'app' });
    expect(first.index).toMatchObject({ added: 3, total: 3 });

    expect(motif.indexOne('app')).toMatchObject({ skipped: true, total: 3 });

    writeTree(repo, {
      'src/components/Sidebar.tsx': fs.readFileSync(path.join(repo, 'src/components/Sidebar.tsx'), 'utf8').replace('Collapsible navigation sidebar', 'Collapsible sidebar that remembers its state'),
      'src/components/Tooltip.tsx': `export function Tooltip({ label }: { label: string }) { return <span role="tooltip">{label}</span>; }\n`,
    });
    fs.rmSync(path.join(repo, 'src/components/ui/button.tsx'));

    const second = motif.indexOne('app');
    expect(second).toMatchObject({ skipped: false, added: 1, updated: 1, removed: 1, unchanged: 1, total: 3 });
    expect(second.filesAnalyzed).toBeLessThan(second.filesScanned);
    expect(motif.getComponent('app/sidebar').description).toMatch(/remembers its state/);
    expect(() => motif.getComponent('app/button')).toThrow(/No component/);
    motif.close();
  });

  test('ids survive reindexing and are not reused for different components', async () => {
    const motif = openMotif();
    const repo = writeTree(localReactProject(), {
      'src/admin/components/Sidebar.tsx': `export function Sidebar() { return <aside />; }\n`,
    });
    await motif.addSource(repo, { name: 'app' });
    const ids = motif.search('', { library: ['app'] }, { limit: 50, allCopies: true }).results.map((r) => r.id).sort();
    expect(ids).toEqual(['app/admin-sidebar', 'app/button', 'app/modal', 'app/sidebar']);
    const keyOf = (id: string) => motif.getComponent(id).files[0]!.path;
    const before = Object.fromEntries(ids.map((id) => [id, keyOf(id)]));

    motif.indexOne('app', { force: true });
    expect(Object.fromEntries(ids.map((id) => [id, keyOf(id)]))).toEqual(before);

    // Remove the main sidebar: its id must not move to the admin sidebar.
    fs.rmSync(path.join(repo, 'src/components/Sidebar.tsx'));
    motif.indexOne('app');
    expect(keyOf('app/admin-sidebar')).toBe('src/admin/components/Sidebar.tsx');
    expect(() => motif.getComponent('app/sidebar')).toThrow();

    // Restore it: it gets its old id back.
    writeTree(repo, { 'src/components/Sidebar.tsx': `export function Sidebar() { return <nav />; }\n` });
    motif.indexOne('app');
    expect(keyOf('app/sidebar')).toBe('src/components/Sidebar.tsx');
    motif.close();
  });
});
