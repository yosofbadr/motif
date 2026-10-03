import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, expect, test } from 'vitest';
import { createMcpServer } from '../src/mcp/server.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, localReactProject, openMotif, shadcnRegistryRepo } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

test('star, note, flag in search and inspect, filter, unstar', async () => {
  const motif = openMotif();
  await motif.addSource(shadcnRegistryRepo(), { name: 'reg' });
  await motif.addSource(localReactProject(), { name: 'app' });

  const fav = motif.favourites.add('reg/fancy-accordion', { note: '  for   FAQ pages ' });
  expect(fav).toMatchObject({ componentId: 'reg/fancy-accordion', note: 'for FAQ pages', available: true });
  expect(motif.favourites.add('reg/fancy-accordion', { note: 'docs' }).note).toBe('docs');
  expect(motif.favourites.add('reg/fancy-accordion').note).toBe('docs');
  expect(motif.favourites.list()).toHaveLength(1);

  expect(motif.search('accordion').results.find((r) => r.id === 'reg/fancy-accordion')?.favourite).toBe(true);
  expect(motif.search('sidebar').results.find((r) => r.id === 'app/sidebar')?.favourite).toBe(false);
  expect(motif.inspect('reg/fancy-accordion').favourite).toBe(true);
  expect(motif.search('', { favourites: true }).results.map((r) => r.id)).toEqual(['reg/fancy-accordion']);
  expect(motif.search('sidebar', { favourites: true }).results).toEqual([]);

  motif.favourites.remove('reg/fancy-accordion');
  expect(motif.favourites.list()).toEqual([]);
  expect(() => motif.favourites.remove('reg/fancy-accordion')).toThrow(/not a favourite/);
  motif.close();
});

test('a favourite outlives its component and can still be removed', async () => {
  const motif = openMotif();
  await motif.addSource(localReactProject(), { name: 'app' });
  motif.favourites.add('app/sidebar');
  await motif.removeSource('app');
  expect(motif.favourites.list()[0]).toMatchObject({ componentId: 'app/sidebar', name: 'Sidebar', available: false });
  motif.favourites.remove('app/sidebar');
  expect(motif.favourites.list()).toEqual([]);
  motif.close();
});

test('motif fav add, list, remove and search --favourites', async () => {
  const motif = openMotif();
  await motif.addSource(localReactProject(), { name: 'app' });
  const home = motif.paths.home;
  motif.close();
  expect((await cli(home, ['fav', 'add', 'app/sidebar', '--note', 'nav', '--json'])).json.data).toMatchObject({ componentId: 'app/sidebar', note: 'nav' });
  expect((await cli(home, ['fav'])).stdout).toContain('app/sidebar');
  expect((await cli(home, ['search', '--favourites', '--json'])).json.data.results.map((r: { id: string }) => r.id)).toEqual(['app/sidebar']);
  expect((await cli(home, ['search', 'sidebar'])).stdout).toContain('★');
  expect((await cli(home, ['fav', 'rm', 'app/sidebar', '--json'])).json.ok).toBe(true);
  expect((await cli(home, ['fav', 'list', '--json'])).json.data).toEqual([]);
});

test('agents can filter by favourites but have no tool to change them', async () => {
  const motif = openMotif();
  await motif.addSource(localReactProject(), { name: 'app' });
  motif.favourites.add('app/sidebar');
  const server = createMcpServer(motif, { project: null });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'codex', version: '1.0.0' });
  await client.connect(clientSide);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  expect(tools.some((t) => t.includes('fav'))).toBe(false);
  const result = await client.callTool({ name: 'search_components', arguments: { query: '', favourites: true } });
  const data = JSON.parse((result.content as { text: string }[])[0]!.text);
  expect(data.results.map((r: { id: string; favourite: boolean }) => [r.id, r.favourite])).toEqual([['app/sidebar', true]]);
  await client.close();
  motif.close();
});
