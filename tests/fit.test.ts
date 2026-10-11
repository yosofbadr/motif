import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { checkFit } from '../src/core/fit/index.js';
import type { Motif } from '../src/core/motif.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

const marquee = `import { motion } from 'motion/react';
import { cn } from '@/lib/utils';
import { Button } from '@/registry/default/ui/button';
import { useGlow } from '../../shared/use-glow';
export function Marquee({ className }: { className?: string }) {
  return <motion.div className={cn('flex animate-marquee gap-4 p-2', className)}><Button /></motion.div>;
}
`;

let motif: Motif;

function library(): string {
  const item = (name: string, extra: object = {}) => ({ name, type: 'registry:ui', title: name, description: `The ${name}.`, files: [{ path: `registry/default/ui/${name}.tsx`, type: 'registry:ui' }], ...extra });
  return writeTree(tempDir('fit-library-'), {
    'package.json': JSON.stringify({ name: 'lib', license: 'MIT', dependencies: { react: '^19.0.0', motion: '^12.4.0' }, devDependencies: { tailwindcss: '^4.0.0' } }),
    'registry.json': JSON.stringify({
      name: 'lib',
      items: [
        item('marquee', { dependencies: ['motion', 'bad name; rm -rf ~', '../../escape'], registryDependencies: ['@lib/v1/ui-button', 'utils'], cssVars: { theme: { 'animate-marquee': 'marquee 4s linear infinite' }, light: {} }, css: { '@keyframes marquee': { to: { transform: 'translateX(-50%)' } } } }),
        item('button', { cssVars: { light: {}, dark: {} } }),
      ],
    }),
    'registry/default/ui/marquee.tsx': marquee,
    'registry/default/ui/button.tsx': `export function Button() { return <button className="flex p-2 text-sm" />; }\n`,
  });
}

const project = (manifest: object, files: Record<string, string> = {}): string => writeTree(tempDir('fit-project-'), { 'package.json': JSON.stringify({ name: 'web', ...manifest }), ...files });

const ready = () =>
  project(
    { dependencies: { react: '^19.1.0', motion: '^12.0.0', tailwindcss: '^4.1.0' }, devDependencies: { typescript: '^5' } },
    {
      'pnpm-lock.yaml': '',
      'tsconfig.json': '{ // editors write comments\n "extends": "./tsconfig.base.json", }',
      'tsconfig.base.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
      'components.json': JSON.stringify({ aliases: { ui: '@/ui', utils: '@/helpers/cn' } }),
      'src/ui/button.tsx': '',
      'src/helpers/cn.ts': '',
    },
  );

beforeAll(async () => {
  motif = openMotif();
  await motif.addSource(library(), { name: 'lib' });
});

afterAll(() => {
  motif.close();
  cleanupTempDirs();
});

const levels = (fit: ReturnType<typeof checkFit>) => Object.fromEntries(fit.checks.map((c) => [c.topic, c.level]));

describe('checkFit', () => {
  test('a plain component in a matching project fits', () => {
    const fit = checkFit(motif, 'lib/button', ready());
    expect(fit).toMatchObject({ verdict: 'fits', packages: [], local: [], css: null, install: null, project: { packageManager: 'pnpm', frameworks: ['react'], shadcn: true, aliases: ['@/*'] } });
    expect(levels(fit)).toEqual({ react: 'ok', tailwind: 'ok' });
  });

  test("finds local files through the project's own aliases, and names the CSS a copy misses", () => {
    const fit = checkFit(motif, 'lib/marquee', ready());
    expect(fit.packages).toEqual([{ name: 'motion', wanted: '^12.4.0', have: '^12.0.0', status: 'ok' }]);
    expect(fit.local).toEqual([
      { name: 'utils', import: '@/lib/utils', status: 'present', path: 'src/helpers/cn.ts', importAs: '@/helpers/cn' },
      { name: 'button', import: '@/registry/default/ui/button', status: 'present', path: 'src/ui/button.tsx', importAs: '@/ui/button' },
    ]);
    expect(fit.css).toEqual({ cssVars: { theme: { 'animate-marquee': 'marquee 4s linear infinite' } }, css: { '@keyframes marquee': { to: { transform: 'translateX(-50%)' } } } });
    expect(levels(fit)).toEqual({ react: 'ok', tailwind: 'ok', animation: 'ok', aliases: 'warn', files: 'warn', css: 'warn' });
    expect(fit.verdict).toBe('needs-changes');
  });

  test('missing and conflicting packages, versions and files', () => {
    const dir = project({ dependencies: { react: '^18.2.0', tailwindcss: '^3.4.0', gsap: '^3.12.0' } }, { 'yarn.lock': '', 'jsconfig.json': '{"compilerOptions":{"baseUrl":"src","paths":{"@/*":["*"]}}}' });
    const fit = checkFit(motif, 'lib/marquee', dir);
    expect(fit.packages).toMatchObject([{ name: 'motion', have: null, status: 'missing' }]);
    // Names that are not npm names never reach the command.
    expect(fit.install).toBe('yarn add motion@^12.4.0');
    expect(fit.local).toMatchObject([{ name: 'utils', status: 'missing' }, { name: 'button', status: 'missing', componentId: 'lib/button' }]);
    expect(levels(fit)).toMatchObject({ react: 'warn', tailwind: 'warn', language: 'warn', animation: 'warn' });

    const old = checkFit(motif, 'lib/marquee', project({ dependencies: { react: '^19', motion: '^10.0.0' } }));
    expect(old.packages).toMatchObject([{ have: '^10.0.0', status: 'conflict' }]);
    expect(levels(old)).toMatchObject({ tailwind: 'problem', aliases: 'warn' });
    const renamed = checkFit(motif, 'lib/marquee', project({ dependencies: { react: '^19', 'framer-motion': '^12.0.0' } }));
    expect(renamed.packages[0]!.note).toContain('framer-motion ^12.0.0');
    expect(levels(renamed).animation).toBe('ok');
  });

  test('prefers the installed version, also from the top of a workspace', () => {
    const root = writeTree(tempDir('fit-workspace-'), {
      'package.json': JSON.stringify({ workspaces: ['apps/*'] }),
      'bun.lock': '',
      'node_modules/motion/package.json': JSON.stringify({ version: '11.0.3' }),
      'packages/ui/package.json': JSON.stringify({ dependencies: { react: '^19' } }),
      'packages/ui/src/button.tsx': '',
      'apps/web/package.json': JSON.stringify({ dependencies: { react: 'catalog:', motion: 'catalog:' } }),
      'apps/web/tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@acme/ui/*': ['../../packages/ui/src/*'] } } }),
      'apps/web/components.json': JSON.stringify({ aliases: { ui: '@acme/ui' } }),
      'apps/web/src/index.ts': '',
    });
    const fit = checkFit(motif, 'lib/marquee', path.join(root, 'apps/web/src'));
    expect(fit.project).toMatchObject({ dir: fs.realpathSync(path.join(root, 'apps/web')), packageManager: 'bun', react: 'catalog:' });
    expect(fit.packages).toMatchObject([{ have: '11.0.3', status: 'conflict' }]);
    expect(fit.local.find((l) => l.name === 'button')).toMatchObject({ status: 'present', path: '../../packages/ui/src/button.tsx', importAs: '@acme/ui/button' });
    expect(checkFit(motif, 'lib/marquee', root).notes.join()).toContain('apps/web, packages/ui');
  });

  test('another framework ends the check', () => {
    expect(checkFit(motif, 'lib/marquee', project({ dependencies: { vue: '^3' } }))).toMatchObject({ verdict: 'does-not-fit', packages: [], install: null, checks: [{ topic: 'framework', level: 'problem' }] });
  });

  test('a framework that is installed but not declared is a warning, not a refusal', () => {
    const plugin = project({ dependencies: { '@host/api': '^1' } }, { 'package-lock.json': '{}', 'node_modules/react/package.json': JSON.stringify({ version: '19.1.0' }) });
    const { verdict, checks } = checkFit(motif, 'lib/marquee', plugin);
    expect(verdict).toBe('needs-changes');
    expect(checks.find((c) => c.topic === 'framework')).toEqual({ topic: 'framework', level: 'warn', message: 'It needs react. The project does not declare it, but react 19.1.0 is installed, probably through another package.' });
  });

  test('a missing project folder says how to name another', () => {
    expect(() => checkFit(motif, 'lib/marquee', path.join(project({}), 'nope'))).toThrow(expect.objectContaining({ code: 'NOT_FOUND', hint: expect.any(String) }));
  });

  test('a hostile project cannot point outside itself', () => {
    const outside = writeTree(tempDir('fit-outside-'), { 'lib/utils.ts': '', 'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./*"]}}}' });
    const dir = project({ dependencies: { react: '^19' } }, { 'package-lock.json': '{}', 'components.json': '{ nope', 'tsconfig.json': JSON.stringify({ extends: `../${path.basename(outside)}/tsconfig.json`, compilerOptions: { paths: { '@/*': [`${outside}/*`, `../${path.basename(outside)}/*`] } } }) });
    const fit = checkFit(motif, 'lib/marquee', dir);
    expect(fit.local.every((l) => l.status === 'unknown')).toBe(true);
    expect(fit.notes).toEqual(['components.json is not valid JSON, so it was ignored.']);
    fs.rmSync(path.join(dir, 'tsconfig.json'));
    fs.symlinkSync(path.join(outside, 'tsconfig.json'), path.join(dir, 'tsconfig.json'));
    expect(checkFit(motif, 'lib/marquee', dir).project.aliases).toEqual([]);
  });

  test('changes nothing in the project', () => {
    const dir = ready();
    const before = fs.readdirSync(dir, { recursive: true }).sort();
    checkFit(motif, 'lib/marquee', dir);
    expect(fs.readdirSync(dir, { recursive: true }).sort()).toEqual(before);
  });
});

test('motif fit', async () => {
  const home = tempDir('fit-home-');
  await cli(home, ['add', library(), '--name', 'lib']);
  const human = await cli(home, ['fit', 'lib/marquee', '--project', ready()]);
  expect(human.code).toBe(0);
  expect(human.stdout).toContain('needs changes');
  expect(human.stdout).toContain('import it from @/ui/button');
  expect((await cli(home, ['--json', 'fit', 'lib/button', '-p', ready()])).json.data.verdict).toBe('fits');
  const none = await cli(home, ['--json', 'fit', 'lib/button', '-p', path.join(home, 'missing')]);
  expect([none.code, none.json.error.code]).toEqual([3, 'NOT_FOUND']);
});
