import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { bundleEntry } from '../src/core/render/bundle.js';
import { renderEntries } from '../src/core/render/entries.js';
import { importMap, packageVersions, workspaceTargets } from '../src/core/render/packages.js';
import { compileStyles, topLevel } from '../src/core/render/styles.js';
import type { StoredComponent } from '../src/shared/types.js';
import { cleanupTempDirs, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

const glow = `'use client';
import Link from 'next/link';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';

export default function Glow() {
  return (
    <Link href="/x" className={cn('flex', 'items-center')}>
      <motion.span animate={{ opacity: 1 }} className="text-sm">Glow</motion.span>
    </Link>
  );
}
`;

function fixture() {
  return writeTree(tempDir('render-fixture-'), {
    'package.json': JSON.stringify({ name: 'glowkit', dependencies: { react: '^19.0.0', motion: '12.4.0', clsx: '^2.1.1' } }),
    'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['./src/*'] }, jsx: 'react-jsx' } }),
    'src/lib/utils.ts': `import { clsx } from 'clsx';\nexport function cn(...inputs: string[]) { return clsx(inputs); }\n`,
    'src/components/glow/glow.tsx': glow,
  });
}

describe('bundling', () => {
  test('local imports are bundled, packages stay external, next/link is shimmed', async () => {
    const root = fixture();
    const bundle = await bundleEntry(root, path.join(root, 'src/components/glow/glow.tsx'), 'Glow', 1_000_000);
    expect(bundle.js).toContain('function cn(');
    expect(bundle.js).toMatch(/from\s*"motion\/react"/);
    expect(bundle.js).not.toMatch(/from\s*"next\/link"/);
    expect(bundle.packages.sort()).toEqual(expect.arrayContaining(['clsx', 'motion/react', 'react']));
  });

  test('an import that leaves the library is refused', async () => {
    const outside = writeTree(tempDir('render-outside-'), { 'secret.ts': 'export const secret = 1;\n' });
    const root = tempDir('render-escape-');
    const rel = path.relative(path.join(root, 'src'), path.join(outside, 'secret.ts'));
    writeTree(root, {
      'package.json': '{}',
      'src/Escape.tsx': `import { secret } from ${JSON.stringify(rel)};\nexport default function Escape() { return <b>{secret}</b>; }\n`,
    });
    await expect(bundleEntry(root, path.join(root, 'src/Escape.tsx'), 'Escape', 1_000_000)).rejects.toThrow(/outside the library/);
  });

  test('a symlink pointing out of the library is refused', async () => {
    const outside = writeTree(tempDir('render-outside-'), { 'secret.ts': 'export const secret = 1;\n' });
    const root = writeTree(tempDir('render-link-'), {
      'package.json': '{}',
      'src/Linked.tsx': `import { secret } from './secret';\nexport default function Linked() { return <b>{secret}</b>; }\n`,
    });
    fs.symlinkSync(path.join(outside, 'secret.ts'), path.join(root, 'src/secret.ts'));
    await expect(bundleEntry(root, path.join(root, 'src/Linked.tsx'), 'Linked', 1_000_000)).rejects.toThrow(/outside the library/);
  });
});

describe('entries', () => {
  /** What the picker lists for a component with these examples, best first. */
  function labels(examples: Record<string, string>) {
    const root = writeTree(tempDir('render-entries-'), { 'src/Glow.tsx': glow, ...examples });
    const component = {
      slug: 'glow',
      framework: { value: 'react' },
      files: [{ path: 'src/Glow.tsx', role: 'source' }],
      examples: Object.keys(examples).map((file) => ({ path: file, role: 'example' })),
    } as unknown as StoredComponent;
    return renderEntries(component, root, 1_000_000).map((entry) => entry.label);
  }

  test('a demo comes before the component', () => {
    expect(labels({ 'demo/glow-demo.tsx': `import Glow from '../src/Glow';\nexport default function GlowDemo() { return <Glow />; }\n` })).toEqual(['glow-demo', 'Glow (component)']);
  });

  test('presets, tests and docs pages are left out', () => {
    const parts = ['Tabs', 'PropTable', 'Slider', 'Switch', 'CodeExample', 'Dependencies'];
    expect(labels({
      'demo/presets/Glow.js': `export const LOOK = { color: '#fff' };\nexport const presetProps = (name) => ({ ...LOOK, name });\n`,
      'tests/glow.spec.ts': `import { test } from '@playwright/test';\ntest('glows', () => {});\n`,
      'demo/GlowDemo.jsx': `${parts.map((part) => `import ${part} from '../components/${part}';`).join('\n')}\nexport default function GlowDemo() { return <Tabs />; }\n`,
    })).toEqual(['Glow (component)']);
  });

  test('a demo made of its own parts stays, and so does one that assigns its exports', () => {
    const parts = ['one', 'two', 'three', 'four', 'five', 'six'];
    expect(labels({
      'demo/glow-page.tsx': `${parts.map((part) => `import ${part} from './parts/${part}';`).join('\n')}\nexport default function GlowPage() { return null; }\n`,
      'demo/glow-old.js': `module.exports = function GlowOld() { return null; };\n`,
    }).sort()).toEqual(['Glow (component)', 'glow-old', 'glow-page']);
  });
});

describe('packages', () => {
  test('the import map pins versions from package.json and shares one React', () => {
    const root = fixture();
    const versions = packageVersions(root, path.join(root, 'src/components/glow'), 1_000_000);
    const map = importMap(['motion/react', 'clsx', 'react'], versions);
    expect(map['motion/react']).toMatch(/^https:\/\/esm\.sh\/motion@12\.4\.0\/react/);
    expect(map['clsx']).toBe('https://esm.sh/clsx@%5E2.1.1?external=react,react-dom');
    expect(map['react']).toBe('https://esm.sh/react@%5E19.0.0');
    expect(map['motion/react']).toContain('?external=react,react-dom');
  });

  test('workspace exports resolve exact and wildcard subpaths', () => {
    const pkg = { dir: '/repo/packages/ui', exports: { './lib/*': './src/lib/*.ts', './button': { import: './dist/button.js', source: './src/button.tsx' } } };
    expect(workspaceTargets(pkg, '/lib/utils')[0]).toBe('./src/lib/utils.ts');
    expect(workspaceTargets(pkg, '/button')[0]).toBe('./src/button.tsx');
  });
});

describe('styles', () => {
  test('Tailwind compiles the classes the code uses', async () => {
    const root = fixture();
    const { css } = await compileStyles(root, path.join(root, 'src/components/glow'), glow, 1_000_000);
    expect(css).toMatch(/\.flex\s*\{/);
    expect(css).toMatch(/\.items-center\s*\{/);
  });

  test('Tailwind compiles classes with commas, quotes and > in brackets', async () => {
    const code = `
      const a = "[&>svg]:size-4 transition-[opacity,filter] before:content-['']";
      const b = 'after:content-["x"] bg-(--dye)';
      const c = open ? \`bg-[length:250%_100%,auto]\` : null;`;
    const { css } = await compileStyles(fixture(), fixture(), code, 1_000_000);
    expect(css).toMatch(/>\s*svg/);
    expect(css).toContain('transition-property: opacity,filter');
    expect(css).toMatch(/--tw-content:\s*''/);
    expect(css).toMatch(/--tw-content:\s*"x"/);
    expect(css).toContain('background-color: var(--dye)');
    expect(css).toMatch(/background-size:\s*250% 100%,\s*auto/);
  });

  test('topLevel keeps semicolons inside strings and url()', () => {
    const parts = topLevel(`@import "a;b.css"; .x { background: url(data:image/png;base64,AA); } .y { content: ";"; }`);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toContain('a;b.css');
  });
});
