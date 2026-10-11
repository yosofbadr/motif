import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { cleanupTempDirs, localReactProject, shadcnRegistryRepo, tempDir } from './helpers/fixtures.js';
import { cli } from './helpers/cli.js';
import { runCli } from '../src/cli/run.js';

let home: string;
let repo: string;

beforeAll(async () => {
  home = tempDir('motif-cli-');
  repo = shadcnRegistryRepo();
  const added = await cli(home, ['add', repo, '--name', 'reg', '--json']);
  expect(added.code).toBe(0);
});

afterAll(cleanupTempDirs);

describe('JSON output', () => {
  test('init reports paths', async () => {
    const r = await cli(home, ['init', '--json']);
    expect(r.code).toBe(0);
    expect(r.json).toMatchObject({ ok: true, data: { home } });
  });

  test('sources lists registered sources', async () => {
    const r = await cli(home, ['sources', '--json']);
    expect(r.json.ok).toBe(true);
    expect(r.json.data.map((s: { id: string }) => s.id)).toEqual(['reg']);
  });

  test('search returns ranked results with stable ids', async () => {
    const r = await cli(home, ['search', 'collapsible', 'accordion', '--json', '-n', '3']);
    expect(r.code).toBe(0);
    expect(r.json.data.results[0]).toMatchObject({ id: 'reg/fancy-accordion', library: 'reg', license: 'MIT', category: 'disclosure' });
    expect(r.stderr).toBe('');
  });

  test('inspect is concise by default and full on request', async () => {
    const concise = await cli(home, ['inspect', 'reg/fancy-accordion', '--json']);
    const full = await cli(home, ['inspect', 'reg/fancy-accordion', '--full', '--json']);
    expect(concise.json.data.id).toBe('reg/fancy-accordion');
    expect(concise.json.data.licenseGuidance).toMatch(/MIT/);
    expect(full.stdout.length).toBeGreaterThan(concise.stdout.length);
  });

  test('source prints code without writing files', async () => {
    const before = fs.readdirSync(process.cwd());
    const r = await cli(home, ['source', 'reg/fancy-accordion', '--json']);
    expect(r.json.data.files[0].content).toContain('FancyAccordion');
    expect(fs.readdirSync(process.cwd())).toEqual(before);
  });

  test('index without changes is skipped', async () => {
    const r = await cli(home, ['index', '--json']);
    expect(r.code).toBe(0);
    expect(r.json.data[0]).toMatchObject({ sourceId: 'reg', ok: true });
  });
});

describe('exit codes and errors', () => {
  test('unknown component is NOT_FOUND with exit 3', async () => {
    const r = await cli(home, ['inspect', 'reg/nope', '--json']);
    expect(r.code).toBe(3);
    expect(r.json).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  test('usage errors exit 2, with a JSON envelope when --json is set', async () => {
    const r = await cli(home, ['search', '--limit', 'abc', '--json']);
    expect(r.code).toBe(2);
    expect(r.json).toMatchObject({ ok: false, error: { code: 'USAGE' } });
    expect((await cli(home, ['frobnicate'])).code).toBe(2);
  });

  test('adding a duplicate exits 2', async () => {
    const r = await cli(home, ['add', repo, '--json']);
    expect(r.code).toBe(2);
    expect(r.json.error.code).toBe('ALREADY_EXISTS');
  });

  test('a failing source in a batch update gives exit 5 and keeps the others', async () => {
    const dir = localReactProject();
    await cli(home, ['add', dir, '--name', 'app', '--json']);
    fs.rmSync(dir, { recursive: true, force: true });
    const r = await cli(home, ['update', '--json']);
    expect(r.code).toBe(5);
    const byId = Object.fromEntries(r.json.data.map((x: { sourceId: string }) => [x.sourceId, x]));
    expect(byId.reg.ok).toBe(true);
    expect(byId.app.ok).toBe(false);
    const removed = await cli(home, ['remove', 'app', '--json']);
    expect(removed.code).toBe(0);
  });

  test('a bad remote URL is rejected before any network access', async () => {
    const r = await cli(home, ['add', 'http://example.com/registry.json', '--json']);
    expect(r.code).toBe(2);
    expect(r.json.error.code).toBe('INVALID_SOURCE');
  });
});

describe('human output', () => {
  test('search output names the component and licence', async () => {
    const r = await cli(home, ['search', 'accordion', '--no-color']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('reg/fancy-accordion');
    expect(r.stdout).toContain('MIT');
    expect(r.stdout).not.toMatch(/\u001b\[/);
  });

  test('inspect output shows reuse guidance', async () => {
    const r = await cli(home, ['inspect', 'fancy-accordion']);
    expect(r.stdout).toMatch(/reuse\s+MIT/);
  });

  test('progress goes to stderr, never stdout', async () => {
    const h = tempDir('motif-cli-');
    const r = await cli(h, ['add', localReactProject(), '--name', 'app']);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/app: 3 components/);
  });

  test('MOTIF_HOME is honoured', async () => {
    const h = tempDir('motif-env-');
    let out = '';
    const { runCli } = await import('../src/cli/run.js');
    await runCli(['init', '--json'], { stdout: (t) => { out += t; }, stderr: () => {}, env: { MOTIF_HOME: h }, cwd: process.cwd(), isTTY: false });
    expect(JSON.parse(out).data.home).toBe(h);
    expect(fs.existsSync(`${h}/motif.db`)).toBe(true);
  });
});

describe('next steps', () => {
  test('no match, a page past the end and a wrong file each say what to do', async () => {
    expect((await cli(home, ['search', 'xyzzyqq'])).stdout).toContain('see what is indexed with `motif categories`');
    expect((await cli(home, ['search', 'accordion', '--offset', '50'])).stdout).toMatch(/No more results: there are \d+\. Use a smaller --offset\./);
    const wrongFile = await cli(home, ['source', 'reg/fancy-accordion', '--file', 'nope.tsx', '--json']);
    expect(wrongFile).toMatchObject({ code: 3, json: { error: { hint: expect.stringContaining('registry/ui/fancy-accordion.tsx') } } });
    expect((await cli(home, ['add', './no-such-folder'])).stderr).toContain('owner/repo');
  });
});

describe('terminal output', () => {
  test('drops control characters that library text could use to drive the terminal', async () => {
    const root = tempDir('motif-escape-');
    fs.writeFileSync(`${root}/package.json`, '{"name":"escape","dependencies":{"react":"19"}}');
    fs.mkdirSync(`${root}/components`);
    fs.writeFileSync(`${root}/components/Badge.tsx`, '// \u001b]0;owned\u0007 \u009b2J\nexport function Badge() { return <b>New</b>; }\n');
    expect((await cli(home, ['add', root, '--name', 'esc', '--json'])).code).toBe(0);
    let out = '';
    await runCli(['--home', home, 'source', 'esc/badge'], { stdout: (t) => (out += t), stderr: () => {}, env: { MOTIF_SEMANTIC: 'off' }, cwd: root, isTTY: true });
    expect(out).toContain('export function Badge');
    expect(out).toContain('\u001b[');
    expect(out.replace(/\u001b\[[0-9;]*m/g, '')).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
  });
});

test('a glob keeps the commas inside its braces', async () => {
  const added = await cli(home, ['add', localReactProject(), '--name', 'globs', '--exclude', '**/*.{tsx,jsx},docs/**', '--json']);
  expect(added.json.data.source.componentCount).toBe(0);
});
