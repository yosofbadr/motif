import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { MotifError } from '../src/shared/errors.js';
import { builtRegistryFiles, cleanupTempDirs, gitCommitAll, gitInit, localReactProject, openMotif, shadcnRegistryRepo, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

async function rejectsWith(promise: Promise<unknown>, code: string): Promise<MotifError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MotifError);
    expect((error as MotifError).code).toBe(code);
    return error as MotifError;
  }
  throw new Error(`expected ${code}`);
}

describe('git sources', () => {
  test('shallow clone, index, update and incremental reindex', async () => {
    const repo = shadcnRegistryRepo();
    const url = gitInit(repo);
    const motif = openMotif();
    const added = await motif.addSource(url, { name: 'fixture' });
    expect(added.source).toMatchObject({ type: 'git', status: 'ready', componentCount: 2 });
    expect(added.source.revision).toMatch(/^[0-9a-f]{40}$/);
    const clone = added.source.location;
    expect(clone.startsWith(motif.paths.sourcesDir)).toBe(true);
    expect(fs.existsSync(path.join(clone, 'registry.json'))).toBe(true);
    expect(fs.existsSync(path.join(clone, 'PWNED'))).toBe(false);
    expect(motif.getComponent('fixture/fancy-accordion').revision).toBe(added.source.revision);

    const unchanged = await motif.updateOne('fixture');
    expect(unchanged).toMatchObject({ ok: true, changed: false });
    expect(unchanged.index?.skipped).toBe(true);

    writeTree(repo, {
      'registry/ui/glow-button.tsx': `export default function GlowButton() { return <button className="glow" />; }\n`,
    });
    gitCommitAll(repo, 'change button');
    const changed = await motif.updateOne('fixture');
    expect(changed).toMatchObject({ ok: true, changed: true });
    expect(changed.revision).not.toBe(added.source.revision);
    expect(changed.index).toMatchObject({ skipped: false, updated: 1, unchanged: 1 });
    motif.close();
  });

  test('removing a git source deletes its clone and its components', async () => {
    const motif = openMotif();
    const added = await motif.addSource(gitInit(shadcnRegistryRepo()), { name: 'fixture' });
    const removed = motif.removeSource('fixture');
    expect(removed).toMatchObject({ id: 'fixture', removedComponents: 2, deletedFiles: added.source.location });
    expect(fs.existsSync(added.source.location)).toBe(false);
    expect(motif.listSources()).toEqual([]);
    expect(motif.search('accordion').results).toEqual([]);
    motif.close();
  });

  test('a failed clone leaves no source and no directory behind', async () => {
    const motif = openMotif({ networkTimeoutMs: 10_000 });
    await rejectsWith(motif.addSource('file:///nonexistent/motif-repo', { name: 'broken' }), 'GIT');
    expect(motif.listSources()).toEqual([]);
    expect(fs.readdirSync(motif.paths.sourcesDir)).toEqual([]);
    motif.close();
  });

  test('rejects unsafe refs before running git', async () => {
    const motif = openMotif();
    await rejectsWith(motif.addSource(gitInit(shadcnRegistryRepo()), { ref: '--upload-pack=touch /tmp/motif-pwned' }), 'INVALID_SOURCE');
    expect(fs.existsSync('/tmp/motif-pwned')).toBe(false);
    motif.close();
  });
});

describe('local sources', () => {
  test('registration, duplicate detection and removal without touching files', async () => {
    const motif = openMotif();
    const dir = localReactProject();
    const added = await motif.addSource(dir);
    expect(added.source.id).toMatch(/^fixture-app-/);
    expect(added.detectedBy).toBe('existing local directory');
    await rejectsWith(motif.addSource(dir), 'ALREADY_EXISTS');
    await rejectsWith(motif.addSource(localReactProject(), { name: 'Bad Name' }), 'USAGE');

    const removed = motif.removeSource(added.source.id);
    expect(removed.deletedFiles).toBeNull();
    expect(fs.existsSync(path.join(dir, 'src/components/Sidebar.tsx'))).toBe(true);
    expect(() => motif.removeSource(added.source.id)).toThrow(MotifError);
    motif.close();
  });

  test('update reindexes changed local files', async () => {
    const motif = openMotif();
    const dir = localReactProject();
    await motif.addSource(dir, { name: 'app' });
    writeTree(dir, { 'src/components/Tooltip.tsx': `export function Tooltip() { return <span role="tooltip" />; }\n` });
    const [result] = await motif.updateMany('all');
    expect(result).toMatchObject({ sourceId: 'app', ok: true });
    expect(result?.index?.added).toBe(1);
    motif.close();
  });

  test('subdir and exclude options narrow the scan', async () => {
    const motif = openMotif();
    const dir = localReactProject();
    await motif.addSource(dir, { name: 'sub', subdir: 'src/components/ui' });
    expect(motif.search('', { library: ['sub'] }).results.map((r) => r.id)).toEqual(['sub/button']);
    motif.removeSource('sub');
    await motif.addSource(dir, { name: 'ex', exclude: ['src/components/Modal/**'] });
    expect(motif.search('', { library: ['ex'] }).results.map((r) => r.id).sort()).toEqual(['ex/button', 'ex/sidebar']);
    motif.close();
  });
});

describe('registry sources', () => {
  let server: http.Server;
  let base: string;
  const requests: string[] = [];
  const down = new Set<string>();
  const files: Record<string, string> = {
    ...Object.fromEntries(Object.entries(builtRegistryFiles()).map(([k, v]) => [`/r/${k}`, v])),
    '/bad/registry.json': JSON.stringify({ name: 'bad', items: [{ name: '../../escape', type: 'registry:ui', files: [] }, { name: 'ok-item', type: 'registry:ui', files: [{ path: 'ok.tsx', type: 'registry:ui' }] }] }),
    '/bad/ok-item.json': JSON.stringify({ name: 'different-name', type: 'registry:ui', files: [{ path: 'ok.tsx', type: 'registry:ui', content: 'export const X = 1;' }] }),
    '/notjson/registry.json': '<html>not a registry</html>',
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      requests.push(req.url ?? '');
      if (req.url === '/redirect/registry.json') {
        res.writeHead(302, { location: 'https://evil.example.com/registry.json' }).end();
        return;
      }
      if (down.has(req.url ?? '')) {
        res.writeHead(503).end();
        return;
      }
      if (req.url === '/private/registry.json') {
        res.writeHead(401).end();
        return;
      }
      const body = files[req.url ?? ''];
      if (body == null) res.writeHead(404).end();
      else res.writeHead(200, { 'content-type': 'application/json' }).end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  test('downloads the index and items, then groups variants from embedded content', async () => {
    const motif = openMotif();
    const added = await motif.addSource(`${base}/r/registry.json`, { name: 'remote' });
    expect(added.source).toMatchObject({ type: 'registry', status: 'ready', componentCount: 2 });
    expect(added.detectedBy).toBe('URL ends in .json');
    expect(added.source.revision).toMatch(/^[0-9a-f]{16}$/);

    const spinner = motif.getComponent('remote/orbit-spinner');
    expect(spinner.variants.map((v) => v.label).sort()).toEqual(['js-css', 'ts-tailwind']);
    expect(spinner.files.every((f) => f.embedded)).toBe(true);
    expect(spinner.license?.spdx ?? null).toBeNull();

    const ts = motif.readSource('remote/orbit-spinner', { variant: 'ts-tailwind' });
    expect(ts.files[0]?.content).toContain("from 'motion/react'");
    const js = motif.readSource('remote/orbit-spinner', { variant: 'js-css' });
    expect(js.files[0]?.content).toContain('className="orbit"');
    expect(js.licenseGuidance).toMatch(/unknown/i);

    expect(motif.search('animated number counter').results[0]?.id).toBe('remote/number-ticker');

    const update = await motif.updateOne('remote');
    expect(update).toMatchObject({ ok: true, changed: false });
    motif.close();
  });

  test('an update keeps the last copy of an item that fails to download', async () => {
    const motif = openMotif();
    await motif.addSource(`${base}/r/registry.json`, { name: 'flaky' });
    const before = motif.readSource('flaky/number-ticker').files[0]?.content;
    down.add('/r/number-ticker.json');
    const update = await motif.updateOne('flaky');
    down.clear();
    expect(update.warnings.join('\n')).toMatch(/number-ticker/);
    expect(motif.readSource('flaky/number-ticker').files[0]?.content).toBe(before);
    motif.close();
  });

  test('skips unsafe item names and items whose name does not match', async () => {
    const motif = openMotif();
    const added = await motif.addSource(`${base}/bad/registry.json`, { name: 'bad' });
    expect(requests.some((r) => r.includes('escape'))).toBe(false);
    expect(added.warnings.join('\n')).toMatch(/escape/);
    expect(added.warnings.join('\n')).toMatch(/ok-item/);
    // The index lists ok-item, but its item document was rejected, so there is no source to show.
    expect(added.index?.warnings.join('\n')).toMatch(/ok-item.*no files/);
    expect(added.source.componentCount).toBe(0);
    motif.close();
  });

  test('rejects non-registry documents, redirects off loopback http and auth walls', async () => {
    const motif = openMotif();
    await rejectsWith(motif.addSource(`${base}/notjson/registry.json`), 'INVALID_SOURCE');
    await rejectsWith(motif.addSource(`${base}/redirect/registry.json`, { name: 'redir' }), 'NETWORK');
    const auth = await rejectsWith(motif.addSource(`${base}/private/registry.json`, { name: 'private' }), 'NETWORK');
    expect(auth.hint).toMatch(/access|credentials|private|login/i);
    expect(motif.listSources()).toEqual([]);
    motif.close();
  });
});
