import { afterEach, expect, test } from 'vitest';
import { CATALOG, knownLibrary, sourceFilters } from '../src/core/catalog.js';
import { presetRules, repositoryOf, validateDemoUrl, expandTemplate } from '../src/core/demos.js';
import { DYES, fnv1a } from '../src/core/dyes.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

test('catalog entries are unique, https and open-licensed, and their demo rules expand', () => {
  expect(new Set(CATALOG.map((e) => repositoryOf(e.repository))).size).toBe(CATALOG.length);
  expect(new Set(CATALOG.map((e) => e.id)).size).toBe(CATALOG.length);
  for (const entry of CATALOG) {
    expect(entry.repository, entry.id).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
    expect(entry.website, entry.id).toMatch(/^https:\/\//);
    expect(entry.license, entry.id).toMatch(/^(MIT|Apache-2\.0|MIT \+ Commons Clause|Transitions\.dev License)$/);
    // Anything but a plain open licence explains itself.
    if (!['MIT', 'Apache-2.0'].includes(entry.license)) expect(entry.note, entry.id).toBeTruthy();
    for (const rule of entry.demo) {
      const url = expandTemplate(rule.url, { slug: 'slug', name: 'Name', files: [{ path: 'a/b/c/d/e/f.tsx', role: 'source' }] as never });
      expect(() => validateDemoUrl(url!), entry.id).not.toThrow();
    }
  }
  expect(presetRules({ origin: 'https://github.com/nolly-studio/cult-ui.git' })).toHaveLength(1);
  expect(presetRules({ origin: 'https://github.com/someone/cult-ui' })).toEqual([]);
});

test('motif catalog shows which entries are added', async () => {
  const root = writeTree(tempDir('fixture-cult-'), {
    'package.json': JSON.stringify({ name: 'cult', dependencies: { react: '^19.0.0', motion: '^12.0.0' } }),
    'src/components/Dock/Dock.tsx': `import { motion } from 'motion/react';\nexport default function Dock() { return <motion.div animate={{ y: 4 }} />; }\n`,
  });
  const motif = openMotif();
  await motif.addSource(root, { name: 'mine', clips: false });
  motif.store.db.prepare('UPDATE sources SET origin = ? WHERE id = ?').run('https://github.com/nolly-studio/cult-ui', 'mine');
  const home = motif.paths.home;
  motif.close();
  const run = await cli(home, ['catalog', '--json']);
  const cult = run.json.data.find((e: { id: string }) => e.id === 'cult-ui');
  expect(cult.installed).toEqual({ sourceId: 'mine', components: 1 });
  expect(run.json.data.filter((e: { installed: unknown }) => e.installed)).toHaveLength(1);
});

test('a catalog library is added with its own file filters unless you give yours', () => {
  const entry = knownLibrary('https://github.com/jakubantalik/libraries.dev.git');
  expect(entry?.id).toBe('libraries-dev');
  expect(sourceFilters(entry, {})).toEqual({ include: ['packages/*/src/**'], exclude: ['packages/magnetkit-web/**', 'packages/liquid-gooey/src/filter.tsx'] });
  expect(sourceFilters(entry, { exclude: ['x/**'] })).toEqual({ include: undefined, exclude: ['x/**'] });
  expect(sourceFilters(entry, { subdir: 'packages/border-beam' })).toEqual({ include: undefined, exclude: undefined });
  expect(sourceFilters(undefined, {})).toEqual({ include: undefined, exclude: undefined });
  expect(knownLibrary('https://github.com/someone/libraries.dev')).toBeUndefined();
});

test('every library has a dye: chosen for the catalog, hashed from the id for the rest', async () => {
  expect(new Set(CATALOG.slice(0, DYES.length).map((e) => e.dye)).size).toBe(DYES.length);
  // Published FNV-1a vectors: the macOS app and Raycast must land on the same dye.
  expect([fnv1a(''), fnv1a('a'), fnv1a('foobar')]).toEqual([0x811c9dc5, 0xe40c292c, 0xbf9cf968]);

  const motif = openMotif();
  await motif.addSource(writeTree(tempDir('fixture-dye-'), { 'components/dock.tsx': 'export function Dock() { return <div />; }\n' }), { name: 'mine', clips: false });
  const home = motif.paths.home;
  const hashed = DYES[fnv1a('mine') % DYES.length];
  expect(motif.listSources()[0]?.dye).toBe(hashed);
  motif.store.db.prepare('UPDATE sources SET origin = ? WHERE id = ?').run('https://github.com/nolly-studio/cult-ui', 'mine');
  motif.close();

  const chosen = CATALOG.find((e) => e.id === 'cult-ui')?.dye;
  expect(chosen).not.toBe(hashed);
  const [sources, categories, catalog] = await Promise.all([cli(home, ['sources', '--json']), cli(home, ['categories', '--json']), cli(home, ['catalog', '--json'])]);
  expect(sources.json.data[0].dye).toBe(chosen);
  expect(categories.json.data.sources[0].dye).toBe(chosen);
  expect(catalog.json.data.map((e: { dye: string }) => e.dye)).toEqual(CATALOG.map((e) => e.dye));
});
