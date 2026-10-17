import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { Motif } from '../src/core/motif.js';
import { startGallery, type GalleryServer } from '../src/gallery/server.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

let motif: Motif;
let server: GalleryServer;

afterEach(async () => {
  await server.close();
  motif.close();
  cleanupTempDirs();
});

const button = (name: string) => `'use client';
import { motion } from 'motion/react';

interface IconProps {
  size: number;
}

export interface ${name}Props {
  /** Text on the button. */
  label: string;
  tone?: 'calm' | 'loud';
}

function Icon({ size }: IconProps) {
  return <svg width={size} />;
}

/** A glowing button. */
export default function ${name}({ label, tone = 'calm' }: ${name}Props) {
  return <motion.button whileHover={{ scale: 1.1 }} className={tone}><Icon size={12} />{label}</motion.button>;
}
`;

/** A gallery over one library with two related buttons. */
async function gallery(): Promise<void> {
  const root = writeTree(tempDir('gallery-fixture-'), {
    'package.json': JSON.stringify({ name: 'glowkit', license: 'MIT', dependencies: { react: '^19.0.0', motion: '12.4.0' } }),
    'src/components/glow-button.tsx': button('GlowButton'),
    'src/components/shine-button.tsx': button('ShineButton'),
  });
  motif = openMotif();
  await motif.addSource(root, { name: 'glowkit', clips: false });
  server = await startGallery(motif);
}

const get = async (pathname: string): Promise<any> => (await fetch(server.url + pathname)).json();

describe('API', () => {
  test('search rows carry what the page and the macOS app need', async () => {
    await gallery();
    const thumbnail = motif.previews.thumbnailTarget('glowkit/glow-button');
    const before = await get('api/search?q=glow');
    expect(before).toMatchObject({ total: 2, totalIsLowerBound: false, notes: [] });
    expect(before.results[0]).toEqual({
      id: 'glowkit/glow-button',
      name: 'GlowButton',
      library: 'glowkit',
      sourceId: 'glowkit',
      description: 'A glowing button.',
      category: 'button',
      framework: 'react',
      license: 'MIT',
      licenseRestricted: false,
      engines: ['motion'],
      copies: [],
      renderable: true,
      favourite: false,
      poster: false,
      clip: false,
      posterPath: null,
      clipPath: null,
      thumbnailPath: thumbnail,
      demoUrl: null,
      upstreamUrl: null,
    });
    expect((await fetch(`${server.url}media/poster?id=glowkit/glow-button`)).status).toBe(404);

    fs.mkdirSync(motif.paths.thumbnailsDir);
    fs.writeFileSync(thumbnail, 'PNG');
    expect((await get('api/search?q=glow')).results[0]).toMatchObject({ poster: true, posterPath: thumbnail, clip: false });
    const poster = await fetch(`${server.url}media/poster?id=glowkit/glow-button`);
    expect(poster.headers.get('content-type')).toBe('image/png');
    expect(await poster.text()).toBe('PNG');
  });

  test('a running server sees what another process changes', async () => {
    await gallery();
    const ids = async (query: string) => (await get(`api/search?${query}`)).results.map((r: { id: string }) => r.id);
    expect(await ids('q=glow')).toHaveLength(2);
    expect(await ids('clips=1')).toEqual([]);

    const other = Motif.open({ home: motif.paths.home, env: { MOTIF_SEMANTIC: 'off' } });
    const root = writeTree(tempDir('gallery-other-'), { 'package.json': JSON.stringify({ name: 'other', dependencies: { react: '^19.0.0' } }), 'src/components/glow-card.tsx': button('GlowCard') });
    await other.addSource(root, { name: 'other', clips: false });
    expect(await ids('q=glow')).toContain('other/glow-card');
    other.favourites.add('other/glow-card');
    expect(await ids('favourites=1')).toEqual(['other/glow-card']);
    other.removeSource('glowkit');
    expect(await ids('q=glow')).toEqual(['other/glow-card']);
    other.close();

    fs.mkdirSync(motif.paths.previewsDir, { recursive: true });
    fs.writeFileSync(path.join(motif.paths.previewsDir, path.basename(motif.previews.thumbnailTarget('other/glow-card')).replace(/\.png$/, '.webp')), 'WEBP');
    expect(await ids('clips=1')).toEqual(['other/glow-card']);
  });

  test('libraries, similar and component', async () => {
    await gallery();
    const libraries = await get('api/libraries');
    expect(libraries.sources).toEqual([
      expect.objectContaining({ id: 'glowkit', name: 'glowkit', count: 2, type: 'local', license: 'MIT', licenseRestricted: false, status: 'ready', statusMessage: null, dye: motif.listSources()[0]!.dye }),
    ]);
    expect(libraries.categories).toEqual([{ sourceId: 'glowkit', category: 'button', count: 2 }]);
    expect(libraries.frameworks).toEqual([{ framework: 'react', count: 2 }]);

    const vue = await get('api/libraries?framework=vue');
    expect(vue.sources).toEqual([expect.objectContaining({ id: 'glowkit', count: 0 })]);
    expect(vue.categories).toEqual([]);
    expect(vue.frameworks).toEqual(libraries.frameworks);
    expect((await get('api/search?framework=vue')).total).toBe(0);
    expect((await get('api/search?framework=vue,react')).total).toBe(2);

    expect((await get('api/similar?id=glowkit/glow-button')).results.map((r: { id: string }) => r.id)).toEqual(['glowkit/shine-button']);

    const component = await get('api/component?id=glowkit/glow-button');
    expect(component).toMatchObject({
      sourceId: 'glowkit',
      engines: ['motion'],
      dependencies: { runtime: expect.arrayContaining(['motion']), registry: [] },
      variants: [],
      copies: [],
      favourite: false,
      renderable: true,
      licenseRestricted: false,
      posterPath: null,
      clipPath: null,
      install: 'npm install motion',
    });
    // Its own props, not those of the icon defined above it in the file.
    expect(component.props).toEqual([
      { name: 'label', type: 'string', default: null, required: true },
      { name: 'tone', type: "'calm' | 'loud'", default: "'calm'", required: false },
    ]);

    const missing = await fetch(`${server.url}api/component?id=glowkit/nope`);
    expect(missing.status).toBe(404);
    expect((await fetch(`${server.url}api/source?id=glowkit/glow-button&variant=nope`)).status).toBe(404);
  });

  test('shortlists put undecided ones first and survive a removed component', async () => {
    await gallery();
    const options = [{ id: 'glowkit/glow-button', reason: 'glows' }];
    const pending = motif.shortlists.create({ task: 'cta', createdBy: 'agent', origin: 'proposal', options });
    const picked = motif.shortlists.create({ createdBy: 'agent', origin: 'agent-choice', options, pickedComponentId: 'glowkit/glow-button' });
    const ids = async (query: string) => (await get(`api/shortlists${query}`)).shortlists.map((s: { id: number }) => s.id);
    expect(await ids('')).toEqual([pending.id, picked.id]);
    expect(await ids('?limit=1')).toEqual([pending.id]);
    expect(await ids('?status=picked,rejected')).toEqual([picked.id]);
    expect(await ids('?origin=user')).toEqual([]);

    const item = { componentId: 'glowkit/glow-button', reason: 'glows', sourceId: 'glowkit', thumbnailPath: motif.previews.thumbnailTarget('glowkit/glow-button'), demoUrl: null };
    expect((await get('api/shortlists')).shortlists[0].items).toEqual([expect.objectContaining({ ...item, available: true, renderable: true })]);
    motif.removeSource('glowkit');
    expect((await get('api/shortlists')).shortlists[0].items).toEqual([expect.objectContaining({ ...item, available: false, renderable: false })]);
  });

  test('the catalog leaves out how demo pages are found', async () => {
    await gallery();
    const { entries } = await get('api/catalog');
    expect(Object.keys(entries[0]).sort()).toEqual(['description', 'dye', 'frameworks', 'id', 'installed', 'license', 'name', 'note', 'repository', 'stars', 'website']);
    expect(entries.find((e: { id: string }) => e.id === 'magicui')).toMatchObject({ note: null, installed: null });
  });

  test('a foreign Host header gets 421 and POST to a page or data route gets 405', async () => {
    await gallery();
    const request = (method: string, host: string) =>
      new Promise<number>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: server.port, path: '/api/ping', method, headers: { Host: host } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
    expect(await request('GET', 'evil.example:80')).toBe(421);
    expect(await request('POST', `127.0.0.1:${server.port}`)).toBe(405);
    expect(await request('GET', `localhost:${server.port}`)).toBe(200);
  });
});

test('/render returns a sandboxed page', async () => {
  await gallery();
  const response = await fetch(`${server.url}render?id=glowkit/glow-button`);
  expect(response.headers.get('content-security-policy')).toContain('sandbox allow-scripts');
  const html = await response.text();
  expect(html).toContain('<script type="importmap">');
  expect(html).toContain('esm.sh/motion@12.4.0');
  // With only a min-height here, components that fill their parent collapse to nothing.
  expect(html).toMatch(/#root \{ height: 100%/);
});
