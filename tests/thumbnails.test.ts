import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { Motif } from '../src/core/motif.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

const component = (name: string, colour = 'red') => `export function ${name}() {\n  return <div style={{ color: '${colour}' }}>${name}</div>;\n}\n`;

/** Two components, and a thumbnail for each as the macOS app would leave it. */
async function withThumbnails(): Promise<{ motif: Motif; root: string; dock: string; menu: string }> {
  const root = writeTree(tempDir('fixture-thumbnails-'), {
    'package.json': JSON.stringify({ name: 'lib', dependencies: { react: '^19.0.0' } }),
    'components/dock.tsx': component('Dock'),
    'components/menu.tsx': component('Menu'),
  });
  const motif = openMotif();
  await motif.addSource(root, { name: 'lib', clips: false });
  fs.mkdirSync(motif.paths.thumbnailsDir);
  const [dock, menu] = ['lib/dock', 'lib/menu'].map((id) => motif.previews.thumbnailTarget(id)) as [string, string];
  for (const file of [dock, menu]) fs.writeFileSync(file, 'PNG');
  return { motif, root, dock, menu };
}

test('the thumbnail is the poster wherever a component has no clip', async () => {
  const { motif, dock } = await withThumbnails();
  expect(dock).toBe(path.join(motif.paths.home, 'thumbnails', 'lib__dock.png'));
  expect(motif.search('dock').results[0]).toMatchObject({ id: 'lib/dock', preview: null, poster: dock });
  expect(motif.inspect('lib/dock').poster).toBe(dock);
  expect(motif.favourites.add('lib/dock').poster).toBe(dock);
  const shortlist = motif.shortlists.create({ createdBy: 'user', origin: 'user', options: [{ id: 'lib/dock' }] });
  expect(shortlist.items[0]?.poster).toBe(dock);
  // A thumbnail is not a clip.
  expect(motif.search('', { hasPreview: true }).results).toEqual([]);

  // A clip's own poster wins.
  fs.mkdirSync(motif.paths.previewsDir);
  fs.writeFileSync(motif.previews.target('lib/dock'), 'RIFF');
  expect(motif.inspect('lib/dock').poster).toBe(dock);
  const poster = path.join(motif.paths.previewsDir, 'lib__dock.poster.png');
  fs.writeFileSync(poster, 'PNG');
  expect(motif.inspect('lib/dock').poster).toBe(poster);

  const home = motif.paths.home;
  motif.close();
  expect((await cli(home, ['inspect', 'lib/menu', '--json'])).json.data.poster).toBe(path.join(home, 'thumbnails', 'lib__menu.png'));
});

test('a reindex deletes the thumbnails of changed and removed components only', async () => {
  const { motif, root, dock, menu } = await withThumbnails();
  motif.indexOne('lib', { force: true });
  expect([dock, menu].map((f) => fs.existsSync(f))).toEqual([true, true]);

  // Same length, same exports: only the file's hash tells the two apart.
  const file = path.join(root, 'components/dock.tsx');
  fs.writeFileSync(file, component('Dock', 'tan'));
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  motif.indexOne('lib');
  expect([dock, menu].map((f) => fs.existsSync(f))).toEqual([false, true]);

  fs.rmSync(path.join(root, 'components/menu.tsx'));
  expect(motif.indexOne('lib').removed).toBe(1);
  expect(fs.existsSync(menu)).toBe(false);
  motif.close();
});

test('removing a source deletes its thumbnails', async () => {
  const { motif, dock, menu } = await withThumbnails();
  const other = motif.previews.thumbnailTarget('other/dock');
  fs.writeFileSync(other, 'PNG');
  motif.removeSource('lib');
  expect([dock, menu, other].map((f) => fs.existsSync(f))).toEqual([false, false, true]);
  motif.close();
});
