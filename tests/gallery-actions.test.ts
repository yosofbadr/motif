import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Motif } from '../src/core/motif.js';
import { sourceName } from '../src/gallery/actions.js';
import { pageUrl, runningGallery, serveGallery } from '../src/gallery/launch.js';
import { startGallery, type GalleryServer, type GalleryState } from '../src/gallery/server.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

const button = (name: string) => `import { motion } from 'motion/react';\nexport default function ${name}() { return <motion.button whileHover={{ scale: 1.1 }}>Go</motion.button>; }\n`;

const library = (name: string, ...components: string[]) =>
  writeTree(tempDir(`${name}-`), {
    'package.json': JSON.stringify({ name, license: 'MIT', dependencies: { react: '^19.0.0', motion: '^12.0.0' } }),
    ...Object.fromEntries(components.map((component) => [`src/components/${component}.tsx`, button(component)])),
  });

let motif: Motif;
let server: GalleryServer;
/** The library commands the server ran. Each one first waits for `gate`. */
let ran: string[][];
let gate: Promise<void>;

beforeEach(async () => {
  motif = openMotif();
  await motif.addSource(library('glowkit', 'GlowButton', 'ShineButton'), { name: 'glowkit', clips: false });
  ran = [];
  gate = Promise.resolve();
  server = await startGallery(motif, {
    run: async (args) => {
      ran.push(args);
      await gate;
      return (await cli(motif.paths.home, ['--json', ...args])).stdout;
    },
  });
});

afterEach(async () => {
  await server.close();
  motif.close();
  cleanupTempDirs();
});

interface Answer {
  status: number;
  body: any;
}

/** `fetch` sets some of these headers itself, so requests are made one level lower. */
function send(pathname: string, body: unknown, headers: Record<string, string | undefined> = {}, method = 'POST'): Promise<Answer> {
  const host = `127.0.0.1:${server.port}`;
  const all = { Host: host, Origin: `http://${host}`, 'X-Motif-Key': server.key, 'Content-Type': 'application/json', ...headers };
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: server.port, path: pathname, method, headers: { ...Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)), 'Content-Length': Buffer.byteLength(text) } },
      (res) => {
        let answer = '';
        res.on('data', (chunk) => (answer += chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: res.headers['content-type']?.startsWith('application/json') ? JSON.parse(answer) : answer }));
      },
    );
    req.on('error', reject);
    req.end(text);
  });
}

const get = async (pathname: string): Promise<any> => (await fetch(server.url + pathname)).json();
const star = { id: 'glowkit/GlowButton', favourite: true };

async function finishedJob() {
  for (;;) {
    const { job } = await get('api/job');
    if (job.status !== 'running') return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('who may change things', () => {
  beforeEach(async () => {
    star.id = (await get('api/search')).results[0].id;
  });

  test.each<[string, Record<string, string | undefined>, number]>([
    ['no key', { 'X-Motif-Key': undefined }, 403],
    ['a wrong key', { 'X-Motif-Key': 'x'.repeat(32) }, 403],
    ['another website', { Origin: 'https://evil.example' }, 403],
    ['another local server', { Origin: 'http://127.0.0.1:1' }, 403],
    ['a rendered component', { Origin: 'null' }, 403],
    ['no origin', { Origin: undefined }, 403],
    ['a form', { 'Content-Type': 'text/plain' }, 415],
    ['a rebound host name', { Host: 'evil.example', Origin: 'http://evil.example' }, 421],
  ])('%s is refused', async (_who, headers, status) => {
    expect((await send('/api/favourite', star, headers)).status).toBe(status);
    expect(motif.favourites.list()).toEqual([]);
  });

  test('a change is never a GET, and a page is never a POST', async () => {
    expect((await fetch(`${server.url}api/favourite`)).status).toBe(405);
    expect((await send('/api/search', {})).status).toBe(405);
    expect((await send('/', {})).status).toBe(405);
  });

  test('a body that is too large or not an object is refused', async () => {
    expect((await send('/api/favourite', { ...star, padding: 'x'.repeat(70_000) })).status).toBe(413);
    for (const body of ['{', '[]', 'null', '"text"']) expect((await send('/api/favourite', body)).status, body).toBe(400);
  });

  test('the page can ask whether its key is good', async () => {
    const canChange = async (key: string) => ((await (await fetch(`${server.url}api/session`, { headers: { 'X-Motif-Key': key } })).json()) as { canChange: boolean }).canChange;
    expect(await canChange(server.key)).toBe(true);
    expect(await canChange('old')).toBe(false);
  });
});

test('star and unstar, twice each', async () => {
  const [{ id }] = (await get('api/search')).results;
  for (const favourite of [true, true, false, false]) {
    expect(await send('/api/favourite', { id, favourite })).toEqual({ status: 200, body: { id, favourite } });
    expect((await get(`api/component?id=${id}`)).favourite).toBe(favourite);
  }
  expect((await send('/api/favourite', { id: 'glowkit/nope', favourite: true })).status).toBe(404);
});

test('make a shortlist, pick, reject and remove', async () => {
  const ids = (await get('api/search')).results.map((r: { id: string }) => r.id);
  const made = await send('/api/shortlists/new', { task: 'Checkout button', ids });
  const { id } = made.body;
  const saved = async () => (await get('api/shortlists')).shortlists.find((s: { id: number }) => s.id === id);
  expect(await saved()).toMatchObject({ task: 'Checkout button', origin: 'user', createdBy: 'user', status: 'pending' });

  await send('/api/shortlists/pick', { id, component: ids[1], note: 'slower' });
  expect(await saved()).toMatchObject({ status: 'picked', pickedComponentId: ids[1], decidedBy: 'user', note: 'slower' });
  await send('/api/shortlists/reject', { id });
  expect(await saved()).toMatchObject({ status: 'rejected', pickedComponentId: null, note: null });
  await send('/api/shortlists/remove', { id });
  expect(await saved()).toBeUndefined();

  expect((await send('/api/shortlists/remove', { id })).status).toBe(404);
  expect((await send('/api/shortlists/new', { task: ' ', ids })).status).toBe(400);
  expect((await send('/api/shortlists/new', { task: 'x', ids: [] })).status).toBe(400);
  expect((await send('/api/shortlists/new', { task: 'x', ids: [1] })).status).toBe(400);
  expect((await send('/api/shortlists/pick', { id: '1 OR 1', component: ids[0] })).status).toBe(400);
});

describe('libraries', () => {
  test('add, update and remove, one job at a time', async () => {
    const root = library('dialkit', 'DialKnob');
    let open = () => {};
    gate = new Promise((resolve) => (open = resolve));
    const { body } = await send('/api/libraries/add', { source: root });
    expect(body.job).toEqual({ id: 1, title: `Adding ${path.basename(root)}`, status: 'running', error: null, hint: null });
    const early = await send('/api/libraries/update', { id: 'glowkit' });
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ error: "Updating glowkit can't start yet.", hint: expect.stringContaining('is still running') });
    open();
    expect(await finishedJob()).toMatchObject({ id: 1, status: 'done', error: null });
    const added = (await get('api/libraries')).sources.find((s: { id: string }) => s.id !== 'glowkit');
    expect(added.count).toBe(1);

    expect((await send('/api/libraries/update', { id: added.id })).body.job).toMatchObject({ id: 2, title: `Updating ${added.name}` });
    expect(await finishedJob()).toMatchObject({ id: 2, status: 'done' });
    await send('/api/libraries/remove', { id: added.id });
    expect(await finishedJob()).toMatchObject({ id: 3, status: 'done' });
    expect((await get('api/libraries')).sources.map((s: { id: string }) => s.id)).toEqual(['glowkit']);
    expect(ran).toEqual([['add', '--', root], ['update', '--', added.id], ['remove', '--', added.id]]);
  });

  test('text that looks like an option stays a source, and the job says why it failed', async () => {
    await send('/api/libraries/add', { source: '--type=local' });
    expect(await finishedJob()).toMatchObject({ status: 'failed', error: expect.stringMatching(/./) });
    expect(ran).toEqual([['add', '--', '--type=local']]);
    expect((await send('/api/libraries/remove', { id: '--all' })).status).toBe(404);
  });

  test('a library that cannot be updated fails the job', async () => {
    const root = library('gone', 'GoneButton');
    await motif.addSource(root, { name: 'gone', clips: false });
    fs.rmSync(root, { recursive: true });
    await send('/api/libraries/update', { id: 'gone' });
    expect(await finishedJob()).toMatchObject({ status: 'failed', error: expect.stringMatching(/./) });
  });
});

test('a job is named after what it adds', () => {
  expect(sourceName('https://github.com/owner/name.git')).toBe('name');
  expect(sourceName('https://ui.example.com/registry.json')).toBe('ui.example.com');
  expect(sourceName('@magicui')).toBe('@magicui');
  expect(sourceName('~/Projects/kit/')).toBe('kit');
});

test('the address carries the key where it is not sent, and the state file is private', async () => {
  expect(pageUrl({ url: 'http://127.0.0.1:80/', key: 'k' })).toBe('http://127.0.0.1:80/#/?key=k');
  expect(pageUrl({ url: 'http://127.0.0.1:80/', key: 'k' }, 'a/b')).toBe('http://127.0.0.1:80/#/c/a%2Fb?key=k');

  const home = motif.paths.home;
  const file = path.join(home, 'gallery.json');
  fs.writeFileSync(file, '{}', { mode: 0o644 });
  const state = await new Promise<GalleryState>((resolve) => void serveGallery(motif, { onListening: resolve }));
  if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  expect(await runningGallery(home)).toEqual(state);
  const { json } = await cli(home, ['gallery', '--no-open', '--detach', '--json']);
  expect(json.data).toMatchObject({ url: state.url, page: `${state.url}#/?key=${state.key}`, reused: true });
  process.emit('SIGTERM');
  await expect.poll(() => fs.existsSync(file)).toBe(false);
});
