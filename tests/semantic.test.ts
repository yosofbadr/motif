import { afterEach, expect, test } from 'vitest';
import { Motif } from '../src/core/motif.js';
import type { Embedder } from '../src/core/search/embeddings.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

/** A stand-in for the model: one dimension per concept, found by word stems. */
const CONCEPTS = [['typ', 'keyboard', 'letter'], ['number', 'count', 'ticker', 'digit'], ['popover', 'tooltip', 'floating']];
function fakeEmbedder(): Embedder & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    model: 'test/fake',
    calls,
    async embed(texts) {
      calls.push(texts);
      return texts.map((text) => {
        const lower = text.toLowerCase();
        const v = Float32Array.from([...CONCEPTS.map((stems) => (stems.some((s) => lower.includes(s)) ? 1 : 0)), 0.05]);
        const norm = Math.hypot(...v);
        return v.map((x) => x / norm);
      });
    },
  };
}

const component = (name: string, doc: string) =>
  `import { motion } from 'motion/react';\n\n/** ${doc} */\nexport function ${name}() {\n  return <motion.span animate={{ opacity: 1 }} />;\n}\n`;

function library(): string {
  return writeTree(tempDir('fixture-semantic-'), {
    'package.json': JSON.stringify({ name: 'lib', dependencies: { react: '^19.0.0', motion: '^12.0.0' } }),
    'components/typewriter.tsx': component('Typewriter', 'Writes a sentence one letter at a time.'),
    'components/number-ticker.tsx': component('NumberTicker', 'Rolls digits up to a value.'),
    'components/popover.tsx': component('Popover', 'A floating panel next to its trigger.'),
  });
}

test('a query vector finds components that share no word with the query', async () => {
  const embedder = fakeEmbedder();
  const motif = Motif.open({ home: tempDir('motif-home-'), env: {}, embedder });
  await motif.addSource(library(), { name: 'lib' });
  // add built the vectors: three components, one batch.
  expect(embedder.calls).toHaveLength(1);
  expect(embedder.calls[0]).toHaveLength(3);

  expect(motif.search('keyboard').results.map((r) => r.name)).not.toContain('Typewriter');
  const semantic = await motif.embedQuery('keyboard');
  expect(semantic?.model).toBe('test/fake');
  const results = motif.search('keyboard', {}, { semantic }).results;
  expect(results.map((r) => r.name)).toEqual(['Typewriter']);

  // Keyword matches still count, and filters apply to semantic candidates.
  expect(motif.search('ticker', {}, { semantic: await motif.embedQuery('ticker') }).results[0]?.name).toBe('NumberTicker');
  expect(motif.search('keyboard', { category: ['overlay'] }, { semantic }).results.map((r) => r.name)).not.toContain('Typewriter');

  // Repeating a query uses the cached vector.
  const before = embedder.calls.length;
  await motif.embedQuery('  Keyboard ');
  expect(embedder.calls.length).toBe(before);

  // Nothing changed, so nothing is embedded again.
  expect(await motif.syncEmbeddings()).toEqual({ model: 'test/fake', embedded: 0, total: 3 });
  motif.close();
});

test('without vectors or with semantic search off, search is keyword-only', async () => {
  const off = Motif.open({ home: tempDir('motif-home-'), env: {}, embedder: null });
  await off.addSource(library(), { name: 'lib' });
  expect(await off.embedQuery('keyboard')).toBeUndefined();
  expect(await off.syncEmbeddings()).toBeNull();
  const home = off.paths.home;
  off.close();

  // Vectors from another model are not used, and a sync replaces them.
  const embedder = fakeEmbedder();
  const other = Motif.open({ home, env: {}, embedder: { ...embedder, model: 'test/other' } });
  await other.syncEmbeddings();
  other.close();
  const motif = Motif.open({ home, env: {}, embedder });
  expect(await motif.embedQuery('keyboard')).toBeUndefined();
  expect(await motif.syncEmbeddings()).toMatchObject({ embedded: 3, total: 3 });
  motif.close();

  const embed = await cli(home, ['embed', '--json']);
  expect(embed.code).not.toBe(0);
  expect(embed.json.error.code).toBe('MISSING_TOOL');
});

test('search as you type never waits for the model: keywords first, then vectors, and no cache writes', async () => {
  const seed = Motif.open({ home: tempDir('motif-home-'), env: {}, embedder: fakeEmbedder() });
  await seed.addSource(library(), { name: 'lib' });
  const home = seed.paths.home;
  seed.close();

  let load!: () => void;
  const loading = new Promise<void>((resolve) => (load = resolve));
  const embedder = fakeEmbedder();
  const motif = Motif.open({ home, env: {}, embedder: { model: embedder.model, embed: (texts, kind) => loading.then(() => embedder.embed(texts, kind)) } });
  // The empty query of a page that just opened starts loading the model.
  expect(await motif.embedQuery('', { wait: false })).toBeUndefined();
  expect(await motif.embedQuery('keyboard', { wait: false })).toBeUndefined();

  load();
  await expect.poll(() => motif.embedQuery('keyboard', { wait: false })).toMatchObject({ model: 'test/fake' });
  expect(motif.store.db.prepare('SELECT COUNT(*) AS n FROM query_vectors').get()).toEqual({ n: 0 });
  motif.close();
});

test('search as you type can wait for the model to load, and never writes', async () => {
  const seed = Motif.open({ home: tempDir('motif-home-'), env: {}, embedder: fakeEmbedder() });
  await seed.addSource(library(), { name: 'lib' });
  await seed.embedQuery('keyboard');
  const home = seed.paths.home;
  seed.close();

  const motif = Motif.open({ home, env: {}, embedder: fakeEmbedder() });
  const version = motif.store.version();
  expect(await motif.embedQuery('mouse', { wait: false, load: true })).toMatchObject({ model: 'test/fake' });
  expect(await motif.embedQuery('keyboard', { wait: false })).toMatchObject({ model: 'test/fake' });
  expect(motif.store.version()).toBe(version);
  motif.close();
});

test('a model that fails to load leaves search as you type on keywords', async () => {
  const seed = Motif.open({ home: tempDir('motif-home-'), env: {}, embedder: fakeEmbedder() });
  await seed.addSource(library(), { name: 'lib' });
  const home = seed.paths.home;
  seed.close();
  const embed = () => Promise.reject(new Error('no network'));
  const motif = Motif.open({ home, env: {}, embedder: { model: 'test/fake', embed } });
  await motif.embedQuery('', { wait: false });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(await motif.embedQuery('keyboard', { wait: false })).toBeUndefined();
  motif.close();
});
