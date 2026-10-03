import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { acquireLock, queuePending, takePending } from '../src/cli/background.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

const card = (name: string) => `import { motion } from 'motion/react';\nexport default function ${name}() { return <motion.div animate={{ rotate: 360 }} />; }\n`;

async function motifWithCards() {
  const root = writeTree(tempDir('fixture-cards-'), {
    'package.json': JSON.stringify({ name: 'cards', dependencies: { react: '^19.0.0', motion: '^12.0.0' } }),
    'src/components/Spinner/Spinner.tsx': card('Spinner'),
    'src/components/Flipper/Flipper.tsx': card('Flipper'),
  });
  const motif = openMotif();
  await motif.addSource(root, { name: 'cards', clips: false });
  return motif;
}

describe('clips lock', () => {
  test('a live holder blocks, a dead holder is taken over', () => {
    const file = path.join(tempDir('lock-'), 'clips.lock');
    const lock = acquireLock(file);
    expect(lock).not.toBeNull();
    expect(acquireLock(file)).toBeNull();
    lock!.release();
    expect(fs.existsSync(file)).toBe(false);

    fs.writeFileSync(file, '2147483646');
    const taken = acquireLock(file);
    expect(taken).not.toBeNull();
    expect(fs.readFileSync(file, 'utf8')).toBe(String(process.pid));
    taken!.release();
  });

  test('pending sources are taken once; any "all" wins', () => {
    const file = path.join(tempDir('pending-'), 'clips.pending');
    expect(takePending(file)).toBeNull();
    queuePending(file, ['a', 'b']);
    queuePending(file, ['a']);
    expect(takePending(file)).toEqual(['a', 'b']);
    expect(takePending(file)).toBeNull();
    queuePending(file, ['a']);
    queuePending(file, []);
    expect(takePending(file)).toEqual([]);
  });

  test('motif clips leaves its sources for the run holding the lock', async () => {
    const motif = await motifWithCards();
    const home = motif.paths.home;
    motif.close();
    fs.writeFileSync(path.join(home, 'clips.lock'), String(process.pid));
    const run = await cli(home, ['clips', 'cards', '--json']);
    expect(run.code).toBe(0);
    expect(run.json.data).toEqual({ queued: true, pid: process.pid });
    expect(takePending(path.join(home, 'clips.pending'))).toEqual(['cards']);
  });
});
