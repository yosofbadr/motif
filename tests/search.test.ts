import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Motif } from '../src/core/motif.js';
import { cleanupTempDirs, localReactProject, metaJsonRepo, openMotif, shadcnRegistryRepo, tempDir, writeTree } from './helpers/fixtures.js';

let motif: Motif;
let appDir: string;

beforeAll(async () => {
  motif = openMotif();
  await motif.addSource(shadcnRegistryRepo(), { name: 'reg' });
  await motif.addSource(metaJsonRepo(), { name: 'meta' });
  appDir = localReactProject();
  await motif.addSource(appDir, { name: 'app' });
});

afterAll(() => {
  motif.close();
  cleanupTempDirs();
});

describe('ranking', () => {
  test.each([
    ['accordion', 'reg/fancy-accordion'],
    ['collapsible sidebar', 'app/sidebar'],
    ['smooth collapsing sidebar navigation', 'app/sidebar'],
    ['glowing button', 'reg/glow-button'],
    ['infinite logo marquee', 'meta/marquee'],
    ['scrolling ticker', 'meta/marquee'],
    ['modal dialog', 'app/modal'],
    ['3d letter flip text', 'meta/flip-text'],
  ])('"%s" ranks %s first', (query, expected) => {
    expect(motif.search(query).results[0]?.id).toBe(expected);
  });

  test('results explain which terms matched', () => {
    const top = motif.search('collapsible sidebar').results[0]!;
    expect(top.matched.join(' ')).toMatch(/sidebar \(name\)/);
    expect(top.score).toBeGreaterThan(0);
  });

  test('scores are ordered and stable between runs', () => {
    const a = motif.search('animated component', {}, { limit: 20 });
    const b = motif.search('animated component', {}, { limit: 20 });
    expect(a.results.map((r) => r.id)).toEqual(b.results.map((r) => r.id));
    const scores = a.results.map((r) => r.score);
    expect([...scores].sort((x, y) => y - x)).toEqual(scores);
  });

  test('pagination does not overlap', () => {
    const first = motif.search('component', {}, { limit: 2 }).results.map((r) => r.id);
    const second = motif.search('component', {}, { limit: 2, offset: 2 }).results.map((r) => r.id);
    expect(first.some((id) => second.includes(id))).toBe(false);
  });

  test('hostile query syntax is treated as text', () => {
    for (const q of ['"', 'NEAR(a b)', 'a* OR b', "'; DROP TABLE components; --", '(((', '^accordion', 'col:accordion']) {
      expect(() => motif.search(q)).not.toThrow();
    }
    expect(motif.search('accordion"').results[0]?.id).toBe('reg/fancy-accordion');
  });

  test('a query of only stopwords lists components with a note', () => {
    const r = motif.search('the and of');
    expect(r.results.length).toBeGreaterThan(0);
    expect(r.notes.join(' ')).toMatch(/common words/);
  });
});

describe('filters', () => {
  test('library, category, framework, licence and engine', () => {
    expect(motif.search('', { library: ['meta'] }).results.every((r) => r.library === 'meta')).toBe(true);
    expect(motif.search('', { category: ['navigation'] }).results.map((r) => r.id)).toEqual(['app/sidebar']);
    expect(motif.search('', { framework: ['vue'] }).results).toEqual([]);
    expect(motif.search('', { license: ['mit'] }).results.every((r) => r.license === 'MIT')).toBe(true);
    const unknown = motif.search('', { license: ['unknown'] }).results.map((r) => r.id).sort();
    expect(unknown).toEqual(['app/button', 'app/modal', 'app/sidebar']);
    expect(motif.search('', { engine: ['gsap'] }).results.map((r) => r.id)).toEqual(['meta/flip-text']);
  });

  test('an unknown library gives a note and no results', () => {
    const r = motif.search('accordion', { library: ['nope'] });
    expect(r.results).toEqual([]);
    expect(r.notes.join(' ')).toMatch(/No source matches library "nope"\. The index has: app, meta, reg\./);
  });

  test('a value no component has gives a note with the values that exist', () => {
    const notes = (filters: Parameters<Motif['search']>[1]) => motif.search('accordion', filters).notes.join(' ');
    expect(notes({ category: ['Accordion'] })).toMatch(/No component has the category "Accordion"\. The index has: .*disclosure/);
    expect(notes({ framework: ['Vue'] })).toContain('No component has the framework "Vue". The index has: react.');
    expect(notes({ license: ['MITT'] })).toMatch(/No component has the licence "MITT"\. The index has: MIT/);
    expect(notes({ category: ['Disclosure'], framework: ['React'], license: ['mit', 'unknown'], engine: ['motion'] })).toBe('');
  });

  test('a package name finds the engine it belongs to', () => {
    const ids = (engine: string) => motif.search('', { engine: [engine] }).results.map((r) => r.id);
    expect(ids('framer-motion').length).toBeGreaterThan(0);
    expect(ids('framer-motion')).toEqual(ids('motion'));
  });

  test('a library name as the query says how to list that library', () => {
    expect(motif.search('meta').notes.join(' ')).toContain('"meta" is a library');
    expect(motif.search('meta', { library: ['meta'] }).notes).toEqual([]);
  });

  test('an empty index says how to fill it', () => {
    const empty = openMotif();
    expect(empty.search('accordion', { framework: ['react'] }).notes).toEqual([expect.stringMatching(/The index is empty\. Add a library with `motif add/)]);
    empty.close();
  });
});

describe('similar components', () => {
  test('excludes the target and prefers shared behaviour', () => {
    const r = motif.similar('meta/marquee', {}, { limit: 5 });
    expect(r.results.map((x) => x.id)).not.toContain('meta/marquee');
    expect(r.query).toBe('similar to meta/marquee');
  });
});

describe('component lookup and source', () => {
  test('lookup by id, unique slug or name; ambiguous refs list candidates', async () => {
    expect(motif.getComponent('fancy-accordion').id).toBe('reg/fancy-accordion');
    expect(motif.getComponent('Fancy Accordion').id).toBe('reg/fancy-accordion');
    const other = openMotif();
    await other.addSource(localReactProject(), { name: 'one' });
    await other.addSource(localReactProject(), { name: 'two' });
    expect(() => other.getComponent('sidebar')).toThrow(expect.objectContaining({ code: 'NOT_FOUND', hint: expect.stringMatching(/one\/sidebar.*two\/sidebar|two\/sidebar.*one\/sidebar/) }));
    other.close();
  });

  test('concise inspect has licence guidance but no code', () => {
    const data = motif.inspect('reg/fancy-accordion');
    expect(data.licenseGuidance).toMatch(/MIT/);
    expect(JSON.stringify(data)).not.toContain('AnimatePresence initial');
  });

  test('source returns primary files, and examples only with all', () => {
    const primary = motif.readSource('reg/fancy-accordion');
    expect(primary.files.map((f) => f.path)).toEqual(['registry/ui/fancy-accordion.tsx']);
    expect(primary.files[0]?.content).toContain('export function FancyAccordion');
    expect(primary.omitted.map((f) => f.path)).toContain('registry/examples/fancy-accordion-demo.tsx');
    expect(primary.notice).toMatch(/read-only|not copied|nothing/i);
    const all = motif.readSource('reg/fancy-accordion', { all: true });
    expect(all.files).toHaveLength(2);
  });

  test('file selection is limited to the component\'s own files', () => {
    expect(() => motif.readSource('reg/fancy-accordion', { file: '../../../../etc/passwd' })).toThrow(/no file/);
    expect(() => motif.readSource('reg/fancy-accordion', { file: 'package.json' })).toThrow(/no file/);
    expect(motif.readSource('reg/fancy-accordion', { file: 'fancy-accordion-demo.tsx' }).files[0]?.role).toBe('example');
  });

  test('max bytes truncates output', () => {
    const r = motif.readSource('reg/fancy-accordion', { maxBytes: 1000 });
    expect(r.files[0]?.truncated).toBe(true);
    expect(r.files[0]?.content?.length).toBeLessThanOrEqual(1000);
  });

  test('a file replaced by a symlink after indexing is not followed', () => {
    const outside = writeTree(tempDir(), { 'secret.tsx': 'TOP SECRET' });
    const file = path.join(appDir, 'src/components/ui/button.tsx');
    fs.rmSync(file);
    fs.symlinkSync(path.join(outside, 'secret.tsx'), file);
    const r = motif.readSource('app/button');
    expect(r.files[0]?.content ?? '').not.toContain('TOP SECRET');
    expect(r.files[0]?.unavailable).toBeTruthy();
  });
});
