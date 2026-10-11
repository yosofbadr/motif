import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Motif } from '../src/core/motif.js';
import { createMcpServer } from '../src/mcp/server.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

/** Like Animate UI: one library that ships the same component for React and for Vue, and pins versions in a pnpm catalog. */
function library(): string {
  return writeTree(tempDir('fixture-duo-'), {
    'package.json': JSON.stringify({ name: 'duo', private: true, license: 'MIT' }),
    'pnpm-workspace.yaml': 'packages:\n  - packages/*\ncatalog:\n  motion: ^12.3.0\ncatalogs:\n  three:\n    vue: ^3.5.0\n',
    'packages/react/package.json': JSON.stringify({ name: '@duo/react', license: 'MIT', dependencies: { react: '^19.0.0', motion: 'catalog:' } }),
    'packages/react/src/tilt/tilt.tsx': `import { motion } from 'motion/react';\n/** A card that tilts toward the pointer. */\nexport function Tilt({ max = 10 }: { max?: number }) {\n  return <motion.div data-max={max} />;\n}\n`,
    'packages/react/src/dock/dock.tsx': `/** A row of icons that grow under the pointer. */\nexport function Dock() { return <nav />; }\n`,
    'packages/vue/package.json': JSON.stringify({ name: '@duo/vue', license: 'MIT', dependencies: { vue: 'catalog:three' } }),
    'packages/vue/src/tilt/Tilt.vue': `<script setup lang="ts">\n/** A card that tilts toward the pointer. */\ndefineProps<{ max?: number }>();\n</script>\n<template><div><slot /></div></template>\n`,
    'docs/react/tilt.md': '# Tilt\n\nA React card that tilts.\n',
    'docs/vue/tilt.md': '# Tilt\n\nA Vue card that tilts.\n',
    'demos/react/tilt.tsx': `import { Tilt } from '@duo/react';\nexport default function Demo() { return <Tilt />; }\n`,
    'demos/vue/tilt.vue': '<template><Tilt /></template>\n',
  });
}

let motif: Motif;
const tiltFor = (framework: string) => motif.search('tilt', { framework: [framework] }).results[0]!;

beforeAll(async () => {
  motif = openMotif();
  await motif.addSource(library(), { name: 'duo' });
});

afterAll(() => {
  motif.close();
  cleanupTempDirs();
});

describe('indexing', () => {
  test('each version keeps to the docs and examples of its framework', () => {
    for (const [framework, extension] of [['react', '.tsx'], ['vue', '.vue']] as const) {
      const { component } = motif.inspect(tiltFor(framework).id);
      expect(component.docs.map((d) => d.path)).toEqual([`docs/${framework}/tilt.md`]);
      expect(component.examples.map((e) => path.extname(e.path)).filter((e) => e !== extension)).toEqual([]);
    }
  });

  test('a version from the pnpm catalog is the version, not the word "catalog:"', () => {
    const { component } = motif.inspect(tiltFor('react').id);
    expect(component.dependencies.runtime).toContainEqual(expect.objectContaining({ name: 'motion', version: '^12.3.0' }));
  });
});

describe('search', () => {
  test('the versions are separate results, and a framework in the query puts its version first', () => {
    const both = motif.search('tilt').results.filter((r) => r.name === 'Tilt');
    expect(both.map((r) => r.framework).sort()).toEqual(['react', 'vue']);
    expect(both.flatMap((r) => r.copies)).toEqual([]);
    for (const [word, framework] of [['react', 'react'], ['nextjs', 'react'], ['vue', 'vue'], ['nuxt', 'vue']]) {
      expect(motif.search(`${word} tilt card`).results[0]).toMatchObject({ name: 'Tilt', framework });
    }
  });

  test('the terminal names the frameworks, and says how to see one', async () => {
    const home = motif.paths.home;
    expect((await cli(home, ['search', 'tilt'])).stdout).toMatch(/These are for (react and vue|vue and react)\. Use --framework to see one\./);
    expect((await cli(home, ['search', 'tilt', '-f', 'vue'])).stdout).not.toContain('Use --framework');
    expect((await cli(home, ['categories', '-f', 'vue'])).stdout).toMatch(/duo 1 component\n[\s\S]*frameworks in the index: react 2, vue 1/);
  });

  test('an agent is told to pass the framework, and sees it on every result', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer(motif).connect(serverSide);
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(clientSide);
    expect(client.getInstructions()).toContain('pass its framework to every search');
    const call = async (name: string, args: Record<string, unknown>) => {
      const { content } = await client.callTool({ name, arguments: args });
      return JSON.parse((content as { text: string }[])[0]!.text).results as { id: string; framework: string }[];
    };
    expect((await call('search_components', { query: 'tilt' })).map((r) => r.framework).sort()).toContain('vue');
    const react = await call('search_components', { query: 'tilt', framework: ['react'] });
    expect(new Set(react.map((r) => r.framework))).toEqual(new Set(['react']));
    expect((await call('find_similar_components', { id: tiltFor('vue').id, framework: ['react'] }))[0]?.id).toBe(tiltFor('react').id);
    await client.close();
  });
});
