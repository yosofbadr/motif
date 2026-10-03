import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DEFAULT_LIMITS } from '../src/core/config.js';
import { isNamespace, listDirectory, resolveNamespace } from '../src/core/sources/directory.js';
import { cli } from './helpers/cli.js';
import { builtRegistryFiles, cleanupTempDirs, tempDir } from './helpers/fixtures.js';

let server: http.Server;
let base: string;
let url: string;

beforeAll(async () => {
  const files = builtRegistryFiles();
  server = http.createServer((req, res) => {
    const directory = [
      { name: '@Fixture', url: `${base}/r/{name}`, homepage: base, description: ' Two\n pieces ', health: { status: 'degraded' }, ranking: { score: 1, itemCount: 2 } },
      { name: '@best', url: 'https://best.example/r/{name}.json', homepage: 'javascript:alert(1)', ranking: { score: 9 } },
      { name: '@gone', url: 'https://gone.example/r/{name}.json', health: { status: 'unavailable' } },
      { name: '@hidden', url: 'https://hidden.example/r/{name}.json', health: { hidden: true } },
      { name: '@magicui', url: 'https://magicui.design/r/{name}', homepage: 'https://magicui.design' },
      { name: '@plain', url: 'http://example.com/r/{name}.json' },
      { name: '@query', url: 'https://example.com/r?item={name}' },
      { name: '@tail', url: 'https://example.com/r/{name}/json' },
      { name: '@secret', url: 'https://user:pw@example.com/r/{name}.json' },
      { name: 7 },
      null,
    ];
    const body = req.url === '/directory.json' ? JSON.stringify(directory) : req.url === '/broken.json' ? '{}' : files[req.url!.replace('/r/', '')];
    res.statusCode = body ? 200 : 404;
    res.end(body ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  url = `${base}/directory.json`;
});

afterAll(() => {
  server.close();
  cleanupTempDirs();
});

const resolve = (name: string, options = {}) => resolveNamespace(name, DEFAULT_LIMITS, { url, ...options });

describe('the shadcn registry directory', () => {
  test('recognises names', () => {
    expect(['@cult-ui', '@8bitcn', '@a/b', 'owner/repo', './@x', '@', '@../x'].map(isNamespace)).toEqual([true, true, true, false, false, false, false]);
  });

  test('turns a name into its registry index', async () => {
    expect(await resolve('@fixture')).toMatchObject({ origin: `${base}/r/registry.json`, type: 'registry', id: 'fixture', warnings: [expect.stringContaining('degraded')] });
  });

  test('prefers the Git repository of a catalog library', async () => {
    expect(await resolve('@magicui')).toMatchObject({ origin: 'https://github.com/magicuidesign/magicui', type: 'git' });
    expect(await resolve('@magicui', { registryOnly: true })).toMatchObject({ origin: 'https://magicui.design/r/registry.json', type: 'registry' });
  });

  test('rejects what it cannot use safely', async () => {
    for (const name of ['@plain', '@query', '@tail', '@secret']) await expect(resolve(name)).rejects.toMatchObject({ code: 'INVALID_SOURCE' });
    await expect(resolve('@fixture/marquee')).rejects.toMatchObject({ code: 'USAGE', hint: expect.stringContaining('motif add @fixture') });
    await expect(resolve('@fix')).rejects.toMatchObject({ code: 'NOT_FOUND', hint: 'Did you mean @Fixture?' });
    await expect(resolve('@fixture', { url: `${base}/broken.json` })).rejects.toMatchObject({ code: 'NETWORK' });
  });

  test('lists what can be added, best first', async () => {
    expect(await listDirectory(DEFAULT_LIMITS, url)).toEqual([
      { name: '@best', description: '', website: null, components: null, origin: 'https://best.example/r/registry.json' },
      { name: '@Fixture', description: 'Two pieces', website: base, components: 2, origin: `${base}/r/registry.json` },
    ]);
  });

  test('motif catalog --directory', async () => {
    const listed = await cli(tempDir('directory-list-'), ['--json', 'catalog', 'two', 'pieces', '--directory'], { MOTIF_DIRECTORY_URL: url });
    expect(listed.json.data).toMatchObject([{ name: '@Fixture', components: 2, installed: false }]);
  });

  test('motif add @name', async () => {
    const home = tempDir('directory-home-');
    const added = await cli(home, ['--json', 'add', '@fixture'], { MOTIF_DIRECTORY_URL: url });
    expect(added.json.data).toMatchObject({ source: { id: 'fixture', type: 'registry', componentCount: 2 }, detectedBy: '@fixture in the shadcn registry directory' });
    expect(added.json.data.warnings[0]).toContain('degraded');
    expect((await cli(home, ['--json', 'add', '@fixture'], { MOTIF_DIRECTORY_URL: url })).json.error.code).toBe('ALREADY_EXISTS');
  });
});
