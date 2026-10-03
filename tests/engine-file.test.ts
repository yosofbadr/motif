import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { recordEngine } from '../src/cli/engine-file.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

test('engine.json is written once per change and names a bin that exists', () => {
  const home = tempDir('motif-home-');
  const file = path.join(home, 'engine.json');
  const bin = path.join(writeTree(tempDir('engine-'), { 'bin.js': '' }), 'bin.js');
  const engine = { node: '/usr/local/bin/node', bin, version: '0.1.0' };

  recordEngine(home, engine);
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(engine);
  const inode = fs.statSync(file).ino;
  recordEngine(home, engine);
  expect(fs.statSync(file).ino).toBe(inode);

  recordEngine(home, { ...engine, version: '0.2.0' });
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).version).toBe('0.2.0');
  recordEngine(home, { ...engine, bin: '/nowhere/bin.js' });
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).bin).toBe(bin);
  expect(fs.readdirSync(home)).toEqual(['engine.json']);
});

test('a run from the TypeScript sources records nothing', async () => {
  const home = tempDir('motif-home-');
  expect((await cli(home, ['init', '--json'])).code).toBe(0);
  expect(fs.existsSync(path.join(home, 'engine.json'))).toBe(false);
});
