import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { findTool } from '../src/core/clips.js';
import { lookAt } from '../src/core/look.js';
import type { Motif } from '../src/core/motif.js';
import { POSTER_SUFFIX, previewStem } from '../src/core/previews.js';
import { cleanupTempDirs, openMotif, shadcnRegistryRepo } from './helpers/fixtures.js';

const ffmpeg = findTool('ffmpeg');
const png = (bytes = 100) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes)]);
const A = 'reg/fancy-accordion';
const B = 'reg/glow-button';
let motif: Motif;

const posterFile = (id: string) => path.join(motif.paths.previewsDir, previewStem(id) + POSTER_SUFFIX);
const clipFile = (id: string) => path.join(motif.paths.previewsDir, `${previewStem(id)}.gif`);

beforeAll(async () => {
  motif = openMotif();
  await motif.addSource(shadcnRegistryRepo(), { name: 'reg' });
});

beforeEach(() => {
  fs.rmSync(motif.paths.previewsDir, { recursive: true, force: true });
  fs.mkdirSync(motif.paths.previewsDir, { recursive: true });
});

afterAll(() => {
  motif.close();
  cleanupTempDirs();
});

describe('lookAt', () => {
  test('returns posters, and says which components have none', async () => {
    fs.writeFileSync(clipFile(A), 'GIF89a');
    fs.writeFileSync(posterFile(A), png());
    const looks = await lookAt(motif, [A, B, A]);
    expect(looks.map((l) => [l.id, l.shows, l.image?.length ?? null])).toEqual([[A, 'poster', 108], [B, null, null]]);
    expect(looks[1]!.note).toBe('Motif has no picture of it.');
  });

  test('uses the thumbnail of the macOS app when there is no clip', async () => {
    fs.mkdirSync(motif.paths.thumbnailsDir, { recursive: true });
    fs.writeFileSync(motif.previews.thumbnailTarget(B), png());
    expect((await lookAt(motif, [B]))[0]!.shows).toBe('poster');
    fs.rmSync(motif.previews.thumbnailTarget(B));
  });

  test('leaves out pictures that are too large, not PNG, or links', async () => {
    fs.writeFileSync(clipFile(A), 'GIF89a');
    for (const [content, note] of [[png(1024 * 1024), /larger than 1024 KB/], [Buffer.from('<svg/>'), /not a PNG/]] as const) {
      fs.writeFileSync(posterFile(A), content);
      expect((await lookAt(motif, [A]))[0]).toMatchObject({ image: null, note: expect.stringMatching(note) });
    }
    fs.rmSync(posterFile(A));
    fs.symlinkSync(motif.paths.database, posterFile(A));
    expect((await lookAt(motif, [A]))[0]).toMatchObject({ image: null, note: expect.stringMatching(/not a regular file/) });
  });

  test('limits the request', async () => {
    await expect(lookAt(motif, ['nope'])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(lookAt(motif, [A, B], { frames: true })).rejects.toMatchObject({ code: 'USAGE' });
  });

  test('frames fall back to the still, with the reason', async () => {
    expect((await lookAt(motif, [A], { frames: true }))[0]).toMatchObject({ shows: null, note: 'No frames: It has no clip. Motif has no picture of it.' });
    fs.writeFileSync(clipFile(A), 'not a gif');
    fs.writeFileSync(posterFile(A), png());
    const [look] = await lookAt(motif, [A], { frames: true });
    expect(look).toMatchObject({ shows: 'poster', note: expect.stringMatching(/^No frames: ffmpeg/) });
  });

  test.skipIf(!ffmpeg)('frames come from the clip on disk', async () => {
    execFileSync(ffmpeg!, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=120x80:rate=8', clipFile(A)]);
    const [look] = await lookAt(motif, [A], { frames: true });
    expect(look!.shows).toBe('frames');
    // Width and height from the PNG header: three frames of 320x214 each way, with 4 px between them.
    expect([look!.image!.readUInt32BE(16), look!.image!.readUInt32BE(20)]).toEqual([968, 650]);
  });
});
