/**
 * Optional tests against the real target libraries. They clone public
 * repositories and download a public registry, so they need network access.
 *
 *   MOTIF_NETWORK_TESTS=1 npm run test:network
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Motif } from '../../src/core/motif.js';
import { cleanupTempDirs, openMotif } from '../helpers/fixtures.js';

const enabled = process.env.MOTIF_NETWORK_TESTS === '1';
const suite = enabled ? describe : describe.skip;

suite('real sources (network)', () => {
  let motif: Motif;

  beforeAll(() => {
    motif = openMotif();
  });

  afterAll(() => {
    motif?.close();
    cleanupTempDirs();
  });

  test.each([
    ['ibelick/motion-primitives', 'motion-primitives', 20, 'motion-primitives/accordion'],
    ['magicuidesign/magicui', 'magicui', 50, 'magicui/marquee'],
    ['DavidHDev/react-bits', 'react-bits', 100, 'react-bits/tilted-card'],
    ['imskyleen/animate-ui', 'animate-ui', 100, null],
  ])('git %s', async (input, id, minimum, expectedId) => {
    const added = await motif.addSource(input, { name: id });
    expect(added.source.status).toBe('ready');
    expect(added.source.componentCount).toBeGreaterThanOrEqual(minimum);
    if (expectedId) expect(motif.getComponent(expectedId).library).toBe(id);
    const update = await motif.updateOne(id);
    expect(update.ok).toBe(true);
  }, 300_000);

  test('remote shadcn registry (Magic UI)', async () => {
    const added = await motif.addSource('https://magicui.design/r/registry.json', { name: 'magicui-registry' });
    expect(added.source.type).toBe('registry');
    expect(added.source.componentCount).toBeGreaterThan(20);
    const marquee = motif.readSource('magicui-registry/marquee');
    expect(marquee.files[0]?.content).toBeTruthy();
  }, 300_000);

  test('cross-library queries', () => {
    expect(motif.search('3d tilt card').results[0]?.id).toBe('react-bits/tilted-card');
    expect(motif.search('animated number counter', { library: ['magicui'] }).results[0]?.id).toBe('magicui/number-ticker');
  });
});
