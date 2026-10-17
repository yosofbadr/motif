import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Motif } from '../src/core/motif.js';
import { DYES } from '../src/core/dyes.js';
import { startGallery, type GalleryServer } from '../src/gallery/server.js';
import { cleanupTempDirs, openMotif } from './helpers/fixtures.js';

const WEB = new URL('../src/gallery/web/', import.meta.url);
// The page's modules are plain JavaScript, so they are imported by URL and are untyped here.
const load = (name: string): Promise<any> => import(new URL(name, WEB).href);
const css = fs.readFileSync(new URL('style.css', WEB), 'utf8');

describe('page', () => {
  let motif: Motif;
  let server: GalleryServer;

  beforeEach(async () => {
    motif = openMotif();
    server = await startGallery(motif);
  });
  afterEach(async () => {
    await server.close();
    motif.close();
    cleanupTempDirs();
  });

  test('is served under a policy that allows no inline code, and has none', async () => {
    const response = await fetch(server.url);
    const policy = response.headers.get('content-security-policy');
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("style-src 'self'");
    expect(policy).not.toContain('unsafe');
    const html = await response.text();
    expect(html).not.toMatch(/<style|\sstyle=|\son\w+=|<script(?![^>]*\ssrc=)/);
  });

  test('every file it asks for is served with its type', async () => {
    const html = await (await fetch(server.url)).text();
    const queue = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]!);
    const types = new Map<string, string | null>();
    for (const pathname of queue) {
      if (types.has(pathname)) continue;
      const response = await fetch(new URL(pathname, server.url));
      types.set(pathname, response.ok ? response.headers.get('content-type') : null);
      if (pathname.endsWith('.js')) queue.push(...[...(await response.text()).matchAll(/from '\.(\/[^']+)'/g)].map((match) => match[1]!));
    }
    expect(types.size).toBeGreaterThan(5);
    for (const [pathname, type] of types) expect(type, pathname).toContain(pathname.endsWith('.css') ? 'text/css' : 'text/javascript');
  });

  test('other paths stay closed', async () => {
    for (const pathname of ['/index.html', '/web/app.js', '/..%2fserver.ts', '/server.js']) {
      expect((await fetch(new URL(pathname, server.url))).status, pathname).toBe(404);
    }
  });
});

test('the stylesheet has a light and a dark colour for every dye', () => {
  const colours = [...css.matchAll(/\[data-dye='(\w+)'\] \{ --dye: light-dark\(#[\dA-F]{6}, #[\dA-F]{6}\); \}/g)].map((match) => match[1]);
  expect(colours).toEqual([...DYES]);
});

describe('pattern', () => {
  test('turns its cells as the macOS app and Raycast do', async () => {
    const { flips } = await load('pattern.js');
    const rows = (id: string) => flips(id).join('').match(/.{8}/g);
    expect(rows('react-bits/tilted-card')).toEqual(['00011001', '10110111', '10001110', '01100000', '01000011']);
  });

  test('draws two quarter circles in each cell', async () => {
    const { patternPath } = await load('pattern.js');
    expect(patternPath('react-bits/tilted-card').match(/M/g)).toHaveLength(80);
  });
});

test('a component address survives the round trip, and a broken one is ignored', async () => {
  const { componentHash, componentInHash } = await load('route.js');
  expect(componentInHash(componentHash('react-bits/tilted-card'))).toBe('react-bits/tilted-card');
  expect(componentInHash('#/c/react-bits/tilted-card')).toBe('react-bits/tilted-card');
  expect(componentInHash('#/c/%')).toBeNull();
  expect(componentInHash('')).toBeNull();
});

test('shortlists have an address, and the key comes off any of them', async () => {
  const { shortlistHash, shortlistsInHash, splitKey } = await load('route.js');
  expect(shortlistsInHash(shortlistHash(12))).toEqual({ id: 12 });
  expect(shortlistsInHash(shortlistHash())).toEqual({ id: null });
  expect(shortlistsInHash('#/shortlists/x')).toBeNull();
  expect(shortlistsInHash('#/c/shortlists')).toBeNull();
  expect(splitKey('#/c/kit%2Fcard?key=abc')).toEqual({ hash: '#/c/kit%2Fcard', key: 'abc' });
  expect(splitKey('#/shortlists')).toEqual({ hash: '#/shortlists', key: null });
});

describe('names', () => {
  test('frameworks, engines and variants read as people write them', async () => {
    const { frameworkName, engineName, variantTitle } = await load('text.js');
    expect(['react', 'vue', 'svelte', 'html', 'solid'].map(frameworkName)).toEqual(['React', 'Vue', 'Svelte', 'HTML and CSS', 'Solid']);
    expect(['three', 'css-keyframes', 'motion'].map(engineName)).toEqual(['Three.js', 'CSS keyframes', 'Motion']);
    expect(['ts-tw', 'js-css', 'demo-tw', 'Default'].map(variantTitle)).toEqual(['TypeScript, Tailwind', 'JavaScript, CSS', 'demo-tw', 'Default']);
  });

  test('frameworks with the same name are one choice', async () => {
    const { frameworkChoices } = await load('text.js');
    const counts = [{ framework: 'react', count: 9 }, { framework: 'vanilla', count: 4 }, { framework: 'vue', count: 3 }, { framework: 'html', count: 1 }];
    expect(frameworkChoices(counts)).toEqual([{ name: 'React', value: 'react' }, { name: 'HTML and CSS', value: 'html,vanilla' }, { name: 'Vue', value: 'vue' }]);
    expect(frameworkChoices([])).toEqual([]);
  });
});

describe('shortlists', () => {
  const shortlist = {
    status: 'pending', origin: 'proposal', agent: 'claude-code', decidedBy: null, note: null, pickedComponentId: null,
    items: [{ componentId: 'kit/a', name: 'A' }, { componentId: 'kit/b', name: 'B' }, { componentId: 'kit/c', name: 'C' }],
  };
  const picked = { ...shortlist, status: 'picked', decidedBy: 'user', pickedComponentId: 'kit/b', note: 'slower' };

  test('a row says what the options are, or how it was decided', async () => {
    const { shortlistOutcome } = await load('text.js');
    expect(shortlistOutcome(shortlist)).toBe('A, B, or C');
    expect(shortlistOutcome(picked)).toBe('Picked B');
    expect(shortlistOutcome({ ...picked, origin: 'agent-choice', decidedBy: 'agent' })).toBe('The agent used B');
    expect(shortlistOutcome({ ...shortlist, status: 'rejected' })).toBe('Rejected all 3');
    expect(shortlistOutcome({ ...picked, pickedComponentId: 'kit/gone' })).toBe('Picked a component that is gone now');
  });

  test('a decision on a proposal says to go back to the agent', async () => {
    const { shortlistVerdict } = await load('text.js');
    expect(shortlistVerdict(picked)).toBe('You picked B. Note: "slower" Tell claude-code to continue.');
    expect(shortlistVerdict({ ...picked, origin: 'user', note: null })).toBe('You picked B.');
  });

  test('dates are relative', async () => {
    const { ago } = await load('text.js');
    const now = Date.parse('2026-06-15T12:00:00Z');
    expect(ago('2026-06-15T11:59:30Z', now)).toBe('just now');
    expect(ago('2026-06-15T09:00:00Z', now)).toBe('3 hours ago');
    expect(ago('2026-06-14T12:00:00Z', now)).toBe('yesterday');
  });
});

describe('adding a library', () => {
  test('links and folders are added, other text is searched for', async () => {
    const { isAddress } = await load('text.js');
    for (const text of ['https://github.com/a/b', 'git@github.com:a/b.git', '/Users/me/kit', '~/kit']) expect(isAddress(text), text).toBe(true);
    for (const text of ['magic', 'http://example.com', 'a/b', '']) expect(isAddress(text), text).toBe(false);
  });

  test('a match in the name comes before one in the description', async () => {
    const { directoryMatches } = await load('text.js');
    const libraries = [{ name: '@one', description: 'Motion for React' }, { name: '@motion', description: null }, { name: '@two', description: 'Forms' }];
    expect(directoryMatches(libraries, 'motion').map((library: { name: string }) => library.name)).toEqual(['@motion', '@one']);
    expect(directoryMatches(libraries, '')).toEqual([]);
  });
});

describe('copied text', () => {
  test('one file is copied as it is, several under their names', async () => {
    const { sourceText } = await load('text.js');
    const button = { path: 'src/button.tsx', label: null, content: 'button' };
    expect(sourceText([button, { path: 'src/huge.tsx', label: null, content: null }])).toBe('button');
    expect(sourceText([button, { path: 'src/demo.tsx', label: 'Demo', content: 'demo' }])).toBe('// src/button.tsx\nbutton\n\n// Demo\ndemo');
  });

  test('the agent prompt names the component and what its licence asks for', async () => {
    const { agentPrompt } = await load('text.js');
    const component = { id: 'glowkit/glow-button', name: 'GlowButton', library: 'glowkit', license: 'MIT', licenseRestricted: false, upstreamUrl: 'https://example.com/glow.tsx', demoUrl: null };
    const prompt = agentPrompt(component);
    expect(prompt).toContain('- motif id: glowkit/glow-button\n- Licence: MIT. Keep the licence notice when you copy code.\n- Upstream: https://example.com/glow.tsx\n\n');
    expect(prompt).not.toContain('Demo');
    expect(agentPrompt({ ...component, license: null })).toContain('do not copy it');
    expect(agentPrompt({ ...component, licenseRestricted: true })).toContain('Check its terms');
  });
});
