import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import fs from 'node:fs';
import { afterEach, expect, test } from 'vitest';
import { createMcpServer } from '../src/mcp/server.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

const tooltip = (doc: string) =>
  `import { motion } from 'motion/react';\n\n/** ${doc} */\nexport function Tooltip({ children }: { children: React.ReactNode }) {\n  return <motion.div role="tooltip" animate={{ opacity: 1 }}>{children}</motion.div>;\n}\n`;

/** One library that ships the same tooltip three times, plus an unrelated popover. */
function libraryWithCopies(): string {
  return writeTree(tempDir('fixture-copies-'), {
    'package.json': JSON.stringify({ name: 'lib', dependencies: { react: '^19.0.0', motion: '^12.0.0' } }),
    'apps/v1/components/tooltip.tsx': tooltip('Animated tooltip that fades in on hover.'),
    'apps/v2/components/radix/tooltip.tsx': tooltip('Animated tooltip that fades in on hover, built on Radix.'),
    'apps/v2/components/base/tooltip.tsx': tooltip('Animated tooltip that fades in on hover, built on Base UI.'),
    'apps/v2/components/popover.tsx': `/** Animated popover with a tooltip-style arrow. */\nexport function Popover() { return <div role="dialog" />; }\n`,
  });
}

test('search and browse merge copies into one result and list the other ids', async () => {
  const motif = openMotif();
  await motif.addSource(libraryWithCopies(), { name: 'lib' });
  const ids = motif.search('tooltip', {}, { allCopies: true }).results.filter((r) => r.name === 'Tooltip').map((r) => r.id);
  expect(ids).toHaveLength(3);

  const merged = motif.search('tooltip');
  const tooltips = merged.results.filter((r) => r.name === 'Tooltip');
  expect(tooltips).toHaveLength(1);
  expect([tooltips[0]!.id, ...tooltips[0]!.copies].sort()).toEqual([...ids].sort());
  expect(merged.total).toBe(merged.results.length);

  const browse = motif.search('');
  expect(browse.total).toBe(2);
  expect(browse.results.find((r) => r.name === 'Tooltip')?.copies).toHaveLength(2);
  expect(motif.search('', {}, { allCopies: true }).total).toBe(4);

  // Copies are not "similar" to each other: they are the same component.
  expect(motif.similar(ids[0]!).results.map((r) => r.name)).not.toContain('Tooltip');
  motif.close();
});

test('a copy with a preview clip represents its group', async () => {
  const motif = openMotif();
  await motif.addSource(libraryWithCopies(), { name: 'lib' });
  const first = motif.search('tooltip').results.find((r) => r.name === 'Tooltip')!;
  const other = first.copies[1]!;
  fs.mkdirSync(motif.paths.previewsDir, { recursive: true });
  fs.writeFileSync(motif.previews.target(other), 'RIFF');

  for (const response of [motif.search('tooltip'), motif.search('')]) {
    const result = response.results.find((r) => r.name === 'Tooltip')!;
    expect(result.id).toBe(other);
    expect(result.preview).toBe(motif.previews.target(other));
    expect(result.copies).toContain(first.id);
  }

  // A favourite beats a clip.
  const starred = first.copies.find((id) => id !== other)!;
  motif.favourites.add(starred);
  for (const response of [motif.search('tooltip'), motif.search('')]) {
    expect(response.results.find((r) => r.name === 'Tooltip')).toMatchObject({ id: starred, favourite: true });
  }
  motif.close();
});

test('motif search --all-copies lists every copy', async () => {
  const motif = openMotif();
  await motif.addSource(libraryWithCopies(), { name: 'lib' });
  const home = motif.paths.home;
  motif.close();
  const merged = await cli(home, ['search', 'tooltip', '--json']);
  const all = await cli(home, ['search', 'tooltip', '--all-copies', '--json']);
  const count = (r: { json: { data: { results: { name: string }[] } } }) => r.json.data.results.filter((x) => x.name === 'Tooltip').length;
  expect(count(merged)).toBe(1);
  expect(count(all)).toBe(3);
  expect((await cli(home, ['search', 'tooltip'])).stdout).toContain('copies: ');
});

test('an agent that reads a copy is recorded as choosing that result, with the other results as alternatives', async () => {
  const motif = openMotif();
  await motif.addSource(libraryWithCopies(), { name: 'lib' });
  const server = createMcpServer(motif, { project: '/work/site' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'codex', version: '1.0.0' });
  await client.connect(clientSide);
  const search = await client.callTool({ name: 'search_components', arguments: { query: 'tooltip' } });
  const results: { id: string; name: string; copies: string[] }[] = JSON.parse((search.content as { text: string }[])[0]!.text).results;
  const tooltip = results.find((r) => r.name === 'Tooltip')!;

  await client.callTool({ name: 'get_component_source', arguments: { id: tooltip.copies[0]! } });
  const [choice] = motif.shortlists.list({ origin: ['agent-choice'] });
  expect(choice).toMatchObject({ task: 'tooltip', pickedComponentId: tooltip.copies[0] });
  const others = choice!.items.map((i) => i.componentId).slice(1);
  expect(others).toEqual(results.filter((r) => r !== tooltip).map((r) => r.id));
  await client.close();
  motif.close();
});

test('categories count copies once; --exclude-category leaves a category out', async () => {
  const motif = openMotif();
  await motif.addSource(libraryWithCopies(), { name: 'lib' });
  const browse = motif.search('');
  const tooltip = browse.results.find((r) => r.name === 'Tooltip')!;
  expect(tooltip.category).toBeTruthy();

  const counts = motif.categories();
  expect(counts.sources).toEqual([{ id: 'lib', name: 'lib', count: 2, dye: 'orchil' }]);
  const sameCategory = browse.results.filter((r) => r.category === tooltip.category).length;
  expect(counts.categories.find((r) => r.category === tooltip.category)?.count).toBe(sameCategory);
  expect(counts.categories.reduce((sum, r) => sum + r.count, 0)).toBe(browse.results.filter((r) => r.category).length);

  const without = motif.search('', { excludeCategory: [tooltip.category!] });
  expect(without.results.map((r) => r.name)).not.toContain('Tooltip');
  expect(without.total).toBe(2 - sameCategory);
  expect(motif.categories({ excludeCategory: [tooltip.category!] }).categories.map((r) => r.category)).not.toContain(tooltip.category);

  const home = motif.paths.home;
  motif.close();
  const json = await cli(home, ['categories', '--json']);
  expect(json.json.data).toEqual(counts);
  const paged = await cli(home, ['search', '-n', '1', '--offset', '1', '--exclude-category', tooltip.category!, '--json']);
  expect(paged.json.data.results).toHaveLength(without.total > 1 ? 1 : 0);
});

test('a merged result is shown with the score it is ranked by', async () => {
  const motif = openMotif();
  await motif.addSource(libraryWithCopies(), { name: 'lib' });
  const best = motif.search('radix tooltip', {}, { allCopies: true }).results[0]!;
  const other = motif.search('radix tooltip', {}, { allCopies: true }).results.find((r) => r.name === 'Tooltip' && r.id !== best.id)!;
  fs.mkdirSync(motif.paths.previewsDir, { recursive: true });
  fs.writeFileSync(motif.previews.target(other.id), 'gif');
  const merged = motif.search('radix tooltip').results;
  expect(merged[0]).toMatchObject({ id: other.id, score: best.score });
  motif.close();
});
