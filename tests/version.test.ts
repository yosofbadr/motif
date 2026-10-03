import fs from 'node:fs';
import { expect, test } from 'vitest';
import { VERSION } from '../src/version.js';

test.each(['package.json', '.claude-plugin/plugin.json'])('VERSION matches %s', (file) => {
  const pkg = JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')) as { version: string };
  expect(VERSION).toBe(pkg.version);
});
