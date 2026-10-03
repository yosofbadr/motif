import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { Previews, previewStem } from '../src/core/previews.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, localReactProject, openMotif, shadcnRegistryRepo } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

describe('preview clips', () => {
  test('file names stay inside the previews directory', () => {
    expect(previewStem('react-bits/tilted-card')).toBe('react-bits__tilted-card');
    expect(previewStem('../../etc/passwd')).toBe('___..__etc__passwd');
    expect(previewStem('a b/c:d')).toBe('a_b__c_d');
    const previews = new Previews('/data/previews', '/data/thumbnails');
    expect(path.dirname(previews.target('../../x'))).toBe('/data/previews');
  });

  test('search, inspect and shortlists return the clip path; WebP wins over GIF', async () => {
    const motif = openMotif();
    await motif.addSource(shadcnRegistryRepo(), { name: 'reg' });
    await motif.addSource(localReactProject(), { name: 'app' });
    fs.mkdirSync(motif.paths.previewsDir, { recursive: true });
    const gif = motif.previews.target('reg/fancy-accordion', '.gif');
    fs.writeFileSync(gif, 'GIF89a');
    expect(motif.inspect('reg/fancy-accordion').preview).toBe(gif);

    const webp = motif.previews.target('reg/fancy-accordion');
    fs.writeFileSync(webp, 'RIFF');
    const result = motif.search('accordion').results.find((r) => r.id === 'reg/fancy-accordion');
    expect(result?.preview).toBe(webp);
    expect(motif.search('sidebar').results.find((r) => r.id === 'app/sidebar')?.preview).toBeNull();
    expect(motif.inspect('reg/fancy-accordion').preview).toBe(webp);

    const shortlist = motif.shortlists.create({ task: 't', createdBy: 'user', origin: 'user', options: [{ id: 'reg/fancy-accordion' }, { id: 'app/sidebar' }] });
    expect(shortlist.items.map((i) => i.preview)).toEqual([webp, null]);
    motif.close();
  });

  test('browsing lists favourites and clips first; --with-clips keeps only clips', async () => {
    const motif = openMotif();
    await motif.addSource(localReactProject(), { name: 'app' });
    const ids = () => motif.search('').results.map((r) => r.id);
    const before = ids();
    expect(before.length).toBeGreaterThan(1);
    const first = before[0];
    const last = before.at(-1);
    fs.mkdirSync(motif.paths.previewsDir, { recursive: true });
    fs.writeFileSync(motif.previews.target(last!), 'RIFF');
    expect(ids()[0]).toBe(last);
    expect(motif.search('', { hasPreview: true }).results.map((r) => r.id)).toEqual([last]);
    expect(motif.search('', { hasPreview: true }).total).toBe(1);
    expect(motif.search('zzznomatch', { hasPreview: true }).results).toEqual([]);

    const home = motif.paths.home;
    motif.close();
    const listed = await cli(home, ['search', '--with-clips', '--json']);
    expect(listed.json.data.results.map((r: { id: string }) => r.id)).toEqual([last]);
    expect(first).not.toBe(last);
  });

  test('a missing previews directory means no clips, not an error', async () => {
    const motif = openMotif();
    await motif.addSource(localReactProject(), { name: 'app' });
    expect(fs.existsSync(motif.paths.previewsDir)).toBe(false);
    expect(motif.search('sidebar').results[0]?.preview).toBeNull();
    motif.close();
  });
});

test('shortlist new --agent records a proposal that waits for the user', async () => {
  const motif = openMotif();
  await motif.addSource(localReactProject(), { name: 'app' });
  const home = motif.paths.home;
  motif.close();
  const created = await cli(home, ['shortlist', 'new', 'nav', 'app/sidebar', '--agent', 'codex', '--json'], { MOTIF_CWD: '/work/site' });
  expect(created.json.data).toMatchObject({ origin: 'proposal', createdBy: 'agent', agent: 'codex', project: '/work/site', status: 'pending' });
});
