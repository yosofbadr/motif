import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { parseRegistryItem } from '../src/core/analysis/registry.js';
import { DEFAULT_LIMITS } from '../src/core/config.js';
import { sampleProps } from '../src/core/render/samples.js';
import { unpackRegistry } from '../src/core/render/unpack.js';
import { fetchShadcnItems } from '../src/core/sources/shadcn.js';
import type { PropInfo, StoredComponent } from '../src/shared/types.js';
import { cleanupTempDirs, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

type File = { path?: string; type?: string; target?: string; content?: string };
const item = (name: string, files: File[], extra: object = {}) => JSON.stringify({ name, type: 'registry:ui', files, ...extra });

function unpack(documents: Record<string, string>) {
  const root = tempDir('unpack-');
  const dest = path.join(root, 'out/project');
  fs.mkdirSync(path.dirname(dest));
  unpackRegistry(writeTree(path.join(root, 'registry'), documents), dest, '/* defaults */');
  const read = (file: string) => (fs.existsSync(path.join(dest, file)) ? fs.readFileSync(path.join(dest, file), 'utf8') : null);
  return { root, dest, read };
}

describe('unpacking a registry', () => {
  test('files go to their own path and to their install path', () => {
    const { read } = unpack({
      'glow.json': item('glow', [
        { path: 'registry/ui/glow.tsx', type: 'registry:ui', content: 'glow' },
        { path: 'registry/hooks/use-glow.ts', type: 'registry:hook', content: 'hook' },
        { path: 'registry/blocks/page.tsx', type: 'registry:page', target: 'src/app/page.tsx', content: 'page' },
      ]),
    });
    expect(read('registry/ui/glow.tsx')).toBe('glow');
    expect(read('components/ui/glow.tsx')).toBe('glow');
    expect(read('hooks/use-glow.ts')).toBe('hook');
    expect(read('app/page.tsx')).toBe('page');
    expect(read('lib/utils.ts')).toContain('twMerge');
  });

  test('nothing is written outside the project, over its own files or into node_modules', () => {
    const { root, read } = unpack({
      'bad.json': item('bad', [
        { path: '../../escape.tsx', content: 'x' },
        { path: 'a/../../../escape.tsx', content: 'x' },
        { path: 'ok.tsx', target: '~/../../escape.tsx', content: 'x' },
        { path: 'C:\\escape.tsx', content: 'x' },
        { path: 'node_modules/react/index.js', content: 'x' },
        { path: 'package.json', content: 'x' },
      ]),
    });
    const all = fs.readdirSync(root, { recursive: true }).map(String);
    expect(all.filter((file) => /escape|node_modules/.test(file))).toEqual([]);
    expect(JSON.parse(read('package.json')!)).toEqual({ private: true, dependencies: {} });
  });

  test('declared versions and themes end up in the project', () => {
    const { read } = unpack({
      'glow.json': item('glow', [{ path: 'glow.tsx', content: 'x' }], {
        dependencies: ['motion@12.4.0', 'clsx'],
        cssVars: { light: { glow: 'red', evil: 'red; } body { display: none' }, dark: { glow: 'blue' } },
        css: { '@keyframes glow': { to: { opacity: '0' } } },
      }),
    });
    expect(JSON.parse(read('package.json')!).dependencies).toEqual({ motion: '12.4.0' });
    const css = read('styles/globals.css')!;
    expect(css).toContain('/* defaults */');
    expect(css).toMatch(/:root \{\s*--glow: red;\s*\}/);
    expect(css).toMatch(/\.dark \{\s*--glow: blue;\s*\}/);
    expect(css).toContain('--color-glow: var(--glow);');
    expect(css).toContain('@keyframes glow');
    expect(css).not.toContain('display: none');
  });
});

test('shadcn/ui parts are downloaded once, with the parts they need', async () => {
  const dest = tempDir('shadcn-');
  const asked: string[] = [];
  const parts: Record<string, string> = {
    dialog: item('dialog', [{ path: 'ui/dialog.tsx', content: 'import { Button } from "@/components/ui/button"' }]),
    button: item('button', [{ path: 'ui/button.tsx', content: 'x' }]),
  };
  const items = [
    parseRegistryItem(JSON.parse(item('own', [{ path: 'own.tsx', content: 'import "@/components/ui/dialog"; import "@/components/ui/card"' }], { registryDependencies: ['card', 'button', '@other/thing', 'https://evil.example/x.json'] })))!,
    parseRegistryItem(JSON.parse(item('card', [{ path: 'card.tsx', content: 'x' }])))!,
  ];
  await fetchShadcnItems(items, dest, DEFAULT_LIMITS, async (url) => {
    const name = /new-york-v4\/([a-z-]+)\.json$/.exec(url)![1]!;
    asked.push(name);
    if (!parts[name]) throw new Error('404');
    return parts[name];
  });
  expect(asked.sort()).toEqual(['button', 'dialog']);
  expect(fs.readdirSync(path.join(dest, '.shadcn')).sort()).toEqual(['button.json', 'dialog.json']);
});

describe('sample props', () => {
  const component = (props: PropInfo[]) => ({ name: 'Glow Card', api: { exports: [], props: [{ typeName: 'GlowCardProps', props }] } }) as unknown as StoredComponent;
  const required = (name: string, type: string): PropInfo => ({ name, type, optional: false });

  test('follow the declared type', () => {
    const samples = sampleProps(
      component([
        required('children', 'React.ReactNode'),
        required('colors', 'string[]'),
        required('data', 'number[]'),
        required('size', '"sm" | "lg"'),
        required('onChange', '(value: string) => void'),
        required('imageUrl', 'string'),
        { name: 'speed', type: 'number', optional: true },
        { name: 'delay', type: 'number', optional: false, defaultValue: '2' },
      ]),
      '',
    );
    expect(samples).toMatchObject({ children: 'Glow Card', size: 'sm', onChange: { $: 'noop' } });
    expect(samples.colors).toContain('#3b82f6');
    expect((samples.data as number[]).every((n) => typeof n === 'number')).toBe(true);
    expect(samples.imageUrl).toMatch(/^data:image\/svg/);
    expect(samples).not.toHaveProperty('speed');
    expect(samples).not.toHaveProperty('delay');
  });

  test('named types are read from the file, and unknown ones are left out', () => {
    const source = `type Key = string | { display: string };\ninterface Step { title: string; done?: boolean; onOpen: () => void }\n`;
    const samples = sampleProps(component([required('steps', 'Step[]'), required('keys', 'Key[]'), required('theme', 'ImportedTheme'), required('loop', 'Loop')]), `${source}type Loop = Loop;`);
    expect((samples.steps as { title: string }[])[0]).toMatchObject({ title: 'Design', onOpen: { $: 'noop' } });
    expect(samples.keys).toHaveLength(3);
    expect(samples).not.toHaveProperty('theme');
    expect(samples).not.toHaveProperty('loop');
  });
});
