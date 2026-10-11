import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Motif } from '../src/core/motif.js';
import { createMcpServer } from '../src/mcp/server.js';
import { cleanupTempDirs, localReactProject, openMotif, shadcnRegistryRepo } from './helpers/fixtures.js';

let motif: Motif;
let client: Client;

function payload(result: Awaited<ReturnType<Client['callTool']>>): any {
  const first = (result.content as { type: string; text: string }[])[0]!;
  return JSON.parse(first.text);
}

beforeAll(async () => {
  motif = openMotif();
  await motif.addSource(shadcnRegistryRepo(), { name: 'reg' });
  await motif.addSource(localReactProject(), { name: 'app' });
  const server = createMcpServer(motif);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
  motif.close();
  cleanupTempDirs();
});

describe('MCP server', () => {
  test('lists the tools and instructions; only propose_options writes', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'check_project_fit',
      'find_similar_components',
      'get_component_source',
      'get_shortlist',
      'inspect_component',
      'list_shortlists',
      'list_sources',
      'look_at_components',
      'propose_options',
      'search_components',
    ]);
    for (const tool of tools) expect(tool.annotations?.readOnlyHint).toBe(tool.name !== 'propose_options');
    for (const tool of tools) expect(tool.annotations?.openWorldHint).toBe(false);
    expect(client.getInstructions()).toMatch(/untrusted/);
  });

  test('search_components', async () => {
    const result = await client.callTool({ name: 'search_components', arguments: { query: 'collapsible sidebar', limit: 3 } });
    expect(result.isError).toBeFalsy();
    const data = payload(result);
    expect(data.results[0].id).toBe('app/sidebar');
    expect(result.structuredContent).toMatchObject({ results: expect.any(Array) });
  });

  test('search results carry what a choice needs, and leave the rest to inspect_component', async () => {
    const { results } = payload(await client.callTool({ name: 'search_components', arguments: { query: 'fancy accordion', limit: 1 } }));
    expect(results[0]).toMatchObject({ id: 'reg/fancy-accordion', library: 'reg', framework: 'react', category: 'disclosure', license: 'MIT', score: expect.any(Number) });
    for (const field of ['sourceId', 'upstreamUrl', 'tags', 'confidence', 'copies', 'path']) expect(results[0]).not.toHaveProperty(field);
  });

  test('search_components can leave a category out', async () => {
    const search = async (args: object) => payload(await client.callTool({ name: 'search_components', arguments: { query: '', ...args } })).results.map((r: { category: string }) => r.category);
    expect(await search({})).toContain('navigation');
    expect(await search({ exclude_category: ['navigation'] })).not.toContain('navigation');
  });

  test('search_components with filters', async () => {
    const data = payload(await client.callTool({ name: 'search_components', arguments: { query: '', license: ['unknown'], limit: 10 } }));
    expect(data.results.every((r: { library: string }) => r.library === 'app')).toBe(true);
  });

  test('inspect_component concise and full', async () => {
    const concise = payload(await client.callTool({ name: 'inspect_component', arguments: { id: 'reg/fancy-accordion' } }));
    expect(concise).toMatchObject({ id: 'reg/fancy-accordion', licenseGuidance: expect.stringMatching(/MIT/) });
    const full = payload(await client.callTool({ name: 'inspect_component', arguments: { id: 'reg/fancy-accordion', full: true } }));
    expect(full.component.detection.evidence.length).toBeGreaterThan(0);
    expect(full.component.searchText).toBeUndefined();
  });

  test('get_component_source', async () => {
    const data = payload(await client.callTool({ name: 'get_component_source', arguments: { id: 'reg/fancy-accordion' } }));
    expect(data.files[0].content).toContain('export function FancyAccordion');
  });

  test('look_at_components returns each picture after its description, and only as content', async () => {
    fs.mkdirSync(motif.paths.thumbnailsDir, { recursive: true });
    const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    fs.writeFileSync(motif.previews.thumbnailTarget('app/sidebar'), picture);
    const result = await client.callTool({ name: 'look_at_components', arguments: { ids: ['reg/glow-button', 'app/sidebar'] } });
    const content = result.content as { type: string; text?: string; data?: string; mimeType?: string }[];
    expect(content.map((c) => c.type)).toEqual(['text', 'text', 'image']);
    expect(JSON.parse(content[0]!.text!)).toMatchObject({ id: 'reg/glow-button', shows: null });
    expect(content[2]).toMatchObject({ mimeType: 'image/png', data: picture.toString('base64') });
    expect(result.structuredContent).toBeUndefined();
    expect((await client.callTool({ name: 'look_at_components', arguments: { ids: Array(7).fill('app/sidebar') } })).isError).toBe(true);
  });

  test('check_project_fit', async () => {
    const data = payload(await client.callTool({ name: 'check_project_fit', arguments: { id: 'reg/fancy-accordion', project: localReactProject() } }));
    expect(data).toMatchObject({ verdict: 'needs-changes', project: { name: 'my-app', react: '^19.0.0' }, packages: [{ name: 'motion', status: 'ok' }], licenseGuidance: expect.stringContaining('MIT') });
    expect((await client.callTool({ name: 'check_project_fit', arguments: { id: 'reg/fancy-accordion', project: 'relative/path' } })).isError).toBe(true);
  });

  test('list_sources', async () => {
    const data = payload(await client.callTool({ name: 'list_sources', arguments: {} }));
    expect(data.sources.map((s: { id: string }) => s.id).sort()).toEqual(['app', 'reg']);
  });

  test('find_similar_components', async () => {
    const data = payload(await client.callTool({ name: 'find_similar_components', arguments: { id: 'reg/fancy-accordion', limit: 5 } }));
    expect(data.results.map((r: { id: string }) => r.id)).not.toContain('reg/fancy-accordion');
  });

  test('errors come back as tool errors, not protocol failures', async () => {
    const result = await client.callTool({ name: 'inspect_component', arguments: { id: 'nope/nope' } });
    expect(result.isError).toBe(true);
    expect(payload(result).error.code).toBe('NOT_FOUND');
  });

  test('invalid arguments are rejected', async () => {
    const result = await client.callTool({ name: 'search_components', arguments: { query: 'x', limit: 5000 } }).catch((e: Error) => ({ isError: true, content: [{ type: 'text', text: JSON.stringify({ error: e.message }) }] }));
    expect(result.isError).toBe(true);
  });
});

test('a misspelled argument fails instead of being ignored', async () => {
  const result = await client.callTool({ name: 'search_components', arguments: { query: 'accordion', frameworks: ['vue'] } });
  expect(result.isError).toBe(true);
  expect((result.content as { text: string }[])[0]!.text).toContain('frameworks');
});

describe('stdio transport', () => {
  test('motif mcp answers initialize and tools/list over stdio, and exits when stdin closes', async () => {
    const home = motif.paths.home;
    const bin = path.resolve('src/cli/bin.ts');
    const child = spawn(process.execPath, ['--import', 'tsx', bin, '--home', home, 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    const send = (msg: object) => child.stdin.write(`${JSON.stringify(msg)}\n`);
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const deadline = Date.now() + 15_000;
    while (!out.includes('"id":2') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    const lines = out.trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.find((l) => l.id === 1).result.serverInfo.name).toBe('motif');
    expect(lines.find((l) => l.id === 2).result.tools).toHaveLength(10);
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
    child.stdin.end();
    expect(await exited).toBe(0);
  });
});
