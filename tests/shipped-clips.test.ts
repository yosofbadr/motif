import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { findTool } from '../src/core/clips.js';
import { shippedVideo } from '../src/core/shipped-clips.js';
import type { StoredComponent } from '../src/shared/types.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

const REACT_BITS = 'https://github.com/DavidHDev/react-bits';
const ffmpeg = findTool('ffmpeg');

const component = (name: string, file: string, framework = 'react') =>
  ({ name, slug: name.toLowerCase(), framework: { value: framework }, files: [{ path: file, role: 'source' }] }) as unknown as StoredComponent;

const card = (name: string) => `import { motion } from 'motion/react';\nexport default function ${name}() { return <motion.div animate={{ rotate: 360 }} />; }\n`;

/** A React Bits-shaped repository: two copies of FluxLines, Squares without a video. */
function reactBitsTree(): string {
  return writeTree(tempDir('fixture-rb-'), {
    'package.json': JSON.stringify({ name: 'react-bits', dependencies: { react: '^19.0.0', motion: '^12.0.0' } }),
    'src/ts-tailwind/Backgrounds/FluxLines/FluxLines.tsx': card('FluxLines'),
    'src/ts-default/Backgrounds/FluxLines/FluxLines.tsx': card('FluxLines'),
    'src/ts-tailwind/Backgrounds/Squares/Squares.tsx': card('Squares'),
  });
}

function webm(file: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync(ffmpeg!, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x200:rate=10', '-t', '1', '-c:v', 'libvpx-vp9', file]);
}

describe('shipped videos', () => {
  test('presets map components to video paths inside the checkout', () => {
    const root = writeTree(tempDir('fixture-videos-'), {
      'public/assets/video/fluxlines.webm': 'x',
      'apps/v2/public/previews/primitives/morphing-text-dark.webm': 'x',
      'apps/v2/public/previews/vue/backgrounds/bubble-dark.webm': 'x',
    });
    const rb = { origin: REACT_BITS, location: root };
    expect(shippedVideo(rb, component('FluxLines', 'src/ts-tailwind/Backgrounds/FluxLines/FluxLines.tsx'))).toMatchObject({ relative: 'public/assets/video/fluxlines.webm', format: 'matroska' });
    expect(shippedVideo(rb, component('Squares', 'src/ts-tailwind/Backgrounds/Squares/Squares.tsx'))).toBeNull();
    expect(shippedVideo({ origin: 'https://github.com/someone/react-bits', location: root }, component('FluxLines', 'x/FluxLines.tsx'))).toBeNull();

    const animate = { origin: 'https://github.com/imskyleen/animate-ui.git', location: root };
    expect(shippedVideo(animate, component('morphing', 'packages/react/src/primitives/texts/morphing/index.tsx'))?.relative).toBe('apps/v2/public/previews/primitives/morphing-text-dark.webm');
    expect(shippedVideo(animate, component('Bubble', 'packages/vue/src/components/backgrounds/bubble/Bubble.vue', 'vue'))?.relative).toBe('apps/v2/public/previews/vue/backgrounds/bubble-dark.webm');
    expect(shippedVideo(animate, component('Bubble', 'packages/react/src/components/backgrounds/bubble/index.tsx'))).toBeNull();
  });

  test('symlinks, empty files and oversized files are not used', () => {
    const outside = writeTree(tempDir('fixture-outside-'), { 'secret.webm': 'x' });
    const root = writeTree(tempDir('fixture-videos-'), { 'public/assets/video/empty.webm': '', 'public/assets/video/real.webm': 'x' });
    fs.symlinkSync(path.join(outside, 'secret.webm'), path.join(root, 'public/assets/video/escape.webm'));
    fs.symlinkSync(path.join(root, 'public/assets/video/real.webm'), path.join(root, 'public/assets/video/inside.webm'));
    fs.writeFileSync(path.join(root, 'public/assets/video/huge.webm'), '');
    fs.truncateSync(path.join(root, 'public/assets/video/huge.webm'), 26 * 1024 * 1024);
    const rb = { origin: REACT_BITS, location: root };
    for (const name of ['Escape', 'Inside', 'Empty', 'Huge']) expect(shippedVideo(rb, component(name, `src/${name}.tsx`)), name).toBeNull();
    expect(shippedVideo(rb, component('Real', 'src/Real.tsx'))).not.toBeNull();
  });
});

describe('motif clips', () => {
  test('one clip per copy group, after add and with the clips command', async (ctx) => {
    if (!ffmpeg) return ctx.skip();
    const root = reactBitsTree();
    webm(path.join(root, 'public/assets/video/fluxlines.webm'));
    const motif = openMotif();
    // Local sources have their path as origin; give this one React Bits' so the preset applies.
    await motif.addSource(root, { name: 'rb', clips: false });
    motif.store.db.prepare('UPDATE sources SET origin = ? WHERE id = ?').run(REACT_BITS, 'rb');

    const queue = motif.shippedClipQueue();
    expect(queue.targets.map((t) => t.video)).toEqual(['public/assets/video/fluxlines.webm']);
    expect(queue.withoutVideo).toBe(1);
    const [outcome] = await motif.importShippedClips(queue.targets);
    expect(outcome).toMatchObject({ ok: true });
    const result = motif.search('flux').results[0]!;
    expect(result.copies).toHaveLength(1);
    expect(result.preview).toMatch(/\.gif$/);
    expect(fs.readFileSync(result.preview!).subarray(0, 6).toString()).toBe('GIF89a');
    // Each clip gets a still poster for grids.
    expect(result.poster).toMatch(/\.poster\.png$/);
    expect(fs.readFileSync(result.poster!).subarray(1, 4).toString()).toBe('PNG');
    expect(motif.shippedClipQueue().targets).toEqual([]);

    // makePosters backfills clips made before posters existed.
    fs.rmSync(result.poster!);
    expect(motif.search('flux').results[0]?.poster).toBeNull();
    expect(await motif.makePosters()).toEqual({ made: 1, failed: 0 });
    expect(motif.search('flux').results[0]?.poster).toBe(result.poster);
    expect(motif.shippedClipQueue({ force: true }).targets).toHaveLength(1);

    // update makes clips for components that have none.
    fs.rmSync(result.preview!);
    expect((await motif.updateOne('rb')).clips).toEqual({ made: 1, failed: 0 });
    expect((await motif.updateOne('rb')).clips).toBeUndefined();

    const home = motif.paths.home;
    motif.close();
    const plan = await cli(home, ['clips', '--force', '--dry-run', '--json']);
    expect(plan.json.data).toEqual({ shipped: { targets: [{ componentId: expect.any(String), video: 'public/assets/video/fluxlines.webm' }], skipped: 0, withoutVideo: 1 } });
    const made = await cli(home, ['clips', '--force', '--json']);
    expect(made.code).toBe(0);
    expect(made.json.data.shipped.made).toHaveLength(1);
  }, 60_000);

  test('a file that is not a real video fails without reading other files', async (ctx) => {
    if (!ffmpeg) return ctx.skip();
    const root = reactBitsTree();
    // An HLS playlist named .webm: forcing the container makes ffmpeg reject it.
    writeTree(root, { 'public/assets/video/fluxlines.webm': '#EXTM3U\n#EXTINF:1,\n/etc/hosts\n' });
    const motif = openMotif();
    await motif.addSource(root, { name: 'rb', clips: false });
    motif.store.db.prepare('UPDATE sources SET origin = ? WHERE id = ?').run(REACT_BITS, 'rb');
    const [outcome] = await motif.importShippedClips(motif.shippedClipQueue().targets);
    expect(outcome).toMatchObject({ ok: false, error: { code: 'CLIP' } });
    expect(motif.search('flux').results[0]?.preview).toBeNull();
    expect(fs.readdirSync(motif.paths.previewsDir)).toEqual([]);
    motif.close();
  });
});
