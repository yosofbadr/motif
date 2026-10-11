import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, test } from 'vitest';
import type { Motif } from '../src/core/motif.js';
import { MIGRATIONS, migrate } from '../src/core/storage/database.js';
import { createMcpServer } from '../src/mcp/server.js';
import { MotifError } from '../src/shared/errors.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, localReactProject, openMotif, shadcnRegistryRepo } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

async function indexed(): Promise<Motif> {
  const motif = openMotif();
  await motif.addSource(shadcnRegistryRepo(), { name: 'reg' });
  await motif.addSource(localReactProject(), { name: 'app' });
  return motif;
}

async function connect(motif: Motif, options: Parameters<typeof createMcpServer>[1] = {}) {
  const server = createMcpServer(motif, { project: '/work/eudaimonia', ...options });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'claude-code', version: '1.0.0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    return { isError: Boolean(result.isError), data: JSON.parse((result.content as { text: string }[])[0]!.text) };
  };
  return { client, call };
}

describe('shortlists in the core', () => {
  test('create, pick by number, pick a component that was not offered, reject', async () => {
    const motif = await indexed();
    const s = motif.shortlists.create({
      task: 'collapsible  sidebar\nfor settings',
      createdBy: 'agent',
      origin: 'proposal',
      options: [{ id: 'app/sidebar', reason: 'already in the project' }, { id: 'reg/fancy-accordion' }, { id: 'sidebar' }],
      agent: 'claude-code',
    });
    expect(s).toMatchObject({ id: 1, task: 'collapsible sidebar for settings', status: 'pending', decidedBy: null });
    // "sidebar" resolves to app/sidebar, which is already on the list, so it is not added twice.
    expect(s.items.map((i) => i.componentId)).toEqual(['app/sidebar', 'reg/fancy-accordion']);
    expect(s.items[0]).toMatchObject({ position: 1, name: 'Sidebar', library: 'app', available: true, license: 'Unknown', reason: 'already in the project' });
    expect(s.items[1]).toMatchObject({ license: 'MIT', engines: ['motion'] });

    expect(motif.shortlists.pick(1, '2', { note: 'slower please' })).toMatchObject({ status: 'picked', pickedComponentId: 'reg/fancy-accordion', decidedBy: 'user', note: 'slower please' });
    const overridden = motif.shortlists.pick('#1', 'reg/glow-button');
    expect(overridden.pickedComponentId).toBe('reg/glow-button');
    expect(overridden.items.at(-1)).toMatchObject({ position: 3, componentId: 'reg/glow-button', reason: 'Added by the user when picking.' });

    expect(motif.shortlists.reject(1, { note: 'none of these' })).toMatchObject({ status: 'rejected', pickedComponentId: null, note: 'none of these' });
    motif.close();
  });

  test('validation', async () => {
    const motif = await indexed();
    expect(() => motif.shortlists.create({ createdBy: 'user', origin: 'user', options: [] })).toThrow(/at least one/);
    expect(() => motif.shortlists.create({ createdBy: 'user', origin: 'user', options: [{ id: 'nope/nope' }] })).toThrow(MotifError);
    expect(() => motif.shortlists.get(99)).toThrow(/No shortlist #99/);
    expect(() => motif.shortlists.get('abc')).toThrow(/No shortlist/);
    const s = motif.shortlists.create({ createdBy: 'user', origin: 'user', options: [{ id: 'app/sidebar' }] });
    expect(() => motif.shortlists.pick(s.id, '5')).toThrow(/no option 5/);
    motif.close();
  });

  test('items stay readable after their component leaves the index', async () => {
    const motif = await indexed();
    const s = motif.shortlists.create({ createdBy: 'user', origin: 'user', options: [{ id: 'app/sidebar' }, { id: 'reg/glow-button' }] });
    motif.removeSource('app');
    const after = motif.shortlists.get(s.id);
    expect(after.items[0]).toMatchObject({ componentId: 'app/sidebar', name: 'Sidebar', available: false, license: null });
    expect(after.items[1]?.available).toBe(true);
    motif.close();
  });

  test('a database from before shortlists upgrades in place', () => {
    const db = new DatabaseSync(':memory:');
    migrate(db, MIGRATIONS.slice(0, 1));
    db.exec(`INSERT INTO sources (id, type, origin, name, location, status, added_at) VALUES ('x', 'local', '/x', 'x', '/x', 'ready', '2026-01-01')`);
    expect(migrate(db)).toBe(MIGRATIONS.length);
    expect(db.prepare('SELECT id FROM sources').all()).toEqual([{ id: 'x' }]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM shortlists').get()).toEqual({ n: 0 });
    db.close();
  });
});

describe('shortlists over MCP', () => {
  test('agent proposes, user picks in the CLI, agent reads the decision', async () => {
    const motif = await indexed();
    const { client, call } = await connect(motif);
    const proposed = await call('propose_options', {
      task: 'collapsible sidebar',
      options: [{ id: 'app/sidebar', reason: 'matches the project' }, { id: 'reg/fancy-accordion', reason: 'smoother motion' }],
    });
    expect(proposed.isError).toBe(false);
    expect(proposed.data.shortlist).toMatchObject({ id: 1, status: 'pending', agent: 'claude-code', project: '/work/eudaimonia', origin: 'proposal' });
    expect(proposed.data.next).toMatch(/motif shortlist pick 1/);
    expect(proposed.data.next).toMatch(/wait/i);

    const pending = await call('get_shortlist', { id: 1 });
    expect(pending.data.next).toMatch(/not decided/);

    const picked = await cli(motif.paths.home, ['shortlist', 'pick', '1', '2', '--note', 'make it faster', '--json']);
    expect(picked.code).toBe(0);
    const decided = await call('get_shortlist', { id: 1 });
    expect(decided.data.shortlist).toMatchObject({ status: 'picked', pickedComponentId: 'reg/fancy-accordion', decidedBy: 'user' });
    expect(decided.data.next).toMatch(/The user picked reg\/fancy-accordion.*make it faster/);

    // Reading the source of a component that is already on a shortlist is not a new choice.
    await call('get_component_source', { id: 'reg/fancy-accordion' });
    expect(motif.shortlists.list()).toHaveLength(1);

    await cli(motif.paths.home, ['shortlist', 'reject', '1', '--note', 'none fit', '--json']);
    const rejected = await call('get_shortlist', { id: 1 });
    expect(rejected.data.next).toMatch(/rejected every option with this note: "none fit"/);
    expect(rejected.data.next).toMatch(/ask what they want/);

    const listed = await call('list_shortlists', { status: ['rejected'] });
    expect(listed.data.shortlists.map((s: { id: number }) => s.id)).toEqual([1]);
    expect(listed.data.shortlists[0].options).toEqual(['app/sidebar', 'reg/fancy-accordion']);
    await client.close();
    motif.close();
  });

  test('reading source records the agent choice with the alternatives from its last search', async () => {
    const motif = await indexed();
    const { client, call } = await connect(motif);
    const search = await call('search_components', { query: 'accordion', limit: 5 });
    const ids: string[] = search.data.results.map((r: { id: string }) => r.id);
    expect(ids[0]).toBe('reg/fancy-accordion');

    await call('get_component_source', { id: 'reg/fancy-accordion' });
    await call('get_component_source', { id: 'reg/fancy-accordion', file: 'registry/ui/fancy-accordion.tsx' });
    const choices = motif.shortlists.list({ origin: ['agent-choice'] });
    expect(choices).toHaveLength(1);
    expect(choices[0]).toMatchObject({ task: 'accordion', status: 'picked', decidedBy: 'agent', pickedComponentId: 'reg/fancy-accordion', agent: 'claude-code' });
    expect(choices[0]!.items.map((i) => i.componentId)).toEqual(ids.slice(0, 5));

    // An explicit task wins; a component outside the last search gets no alternatives.
    await call('get_component_source', { id: 'app/modal', task: 'settings dialog' });
    const latest = motif.shortlists.list({ origin: ['agent-choice'] })[0]!;
    expect(latest).toMatchObject({ task: 'settings dialog', pickedComponentId: 'app/modal' });
    expect(latest.items).toHaveLength(1);

    // The user overrides the agent with an alternative.
    const fixed = await cli(motif.paths.home, ['shortlist', 'pick', String(choices[0]!.id), '2', '--json']);
    expect(fixed.json.data).toMatchObject({ decidedBy: 'user', pickedComponentId: ids[1] });
    await client.close();
    motif.close();
  });

  test('--no-record turns choice recording off', async () => {
    const motif = await indexed();
    const { client, call } = await connect(motif, { recordChoices: false });
    await call('get_component_source', { id: 'reg/fancy-accordion' });
    expect(motif.shortlists.list()).toEqual([]);
    await client.close();
    motif.close();
  });

  test('propose_options rejects unknown components without creating a shortlist', async () => {
    const motif = await indexed();
    const { client, call } = await connect(motif);
    const result = await call('propose_options', { task: 'x', options: [{ id: 'app/sidebar' }, { id: 'ghost/component' }] });
    expect(result.isError).toBe(true);
    expect(result.data.error.code).toBe('NOT_FOUND');
    expect(motif.shortlists.list()).toEqual([]);
    await client.close();
    motif.close();
  });
});

describe('shortlist CLI', () => {
  test('new, list, show, remove with human and JSON output', async () => {
    const motif = await indexed();
    const home = motif.paths.home;
    motif.close();
    const created = await cli(home, ['shortlist', 'new', 'pricing counter', 'app/sidebar', 'reg/glow-button', '--json']);
    expect(created.code).toBe(0);
    expect(created.json.data).toMatchObject({ id: 1, origin: 'user', createdBy: 'user', status: 'pending' });

    const list = await cli(home, ['shortlist']);
    expect(list.stdout).toMatch(/#1\s+waiting for you\s+pricing counter/);
    expect(list.stdout).toMatch(/made by you/);

    const shown = await cli(home, ['sl', 'show', '1']);
    expect(shown.stdout).toMatch(/1\. Sidebar\s+app\/sidebar\s+licence unknown|1\. Sidebar\s+app\/sidebar\s+Unknown/);
    expect(shown.stdout).toMatch(/motif shortlist pick 1 <number>/);

    const missing = await cli(home, ['shortlist', 'show', '9', '--json']);
    expect(missing.code).toBe(3);
    expect(missing.json.error.code).toBe('NOT_FOUND');

    const badPick = await cli(home, ['shortlist', 'pick', '1', '7', '--json']);
    expect(badPick.code).toBe(2);

    expect((await cli(home, ['shortlist', 'list', '--proposals', '--json'])).json.data).toHaveLength(1);
    expect((await cli(home, ['shortlist', 'list', '--agent', '--json'])).json.data).toEqual([]);

    expect((await cli(home, ['shortlist', 'rm', '1', '--json'])).json.data).toEqual({ id: 1 });
    expect((await cli(home, ['shortlist', 'list', '--json'])).json.data).toEqual([]);
  });
});
