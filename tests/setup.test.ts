import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import type { Server } from '../src/cli/setup/clients.js';
import { serverFor, setup, type SetupOptions } from '../src/cli/setup/index.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, tempDir } from './helpers/fixtures.js';

/**
 * Stand-ins for the clients' own commands. Each writes the file the real one
 * writes, in the same shape, and logs its arguments. They need no shell.
 */
const FAKE = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const name = path.basename(process.argv[1]), args = process.argv.slice(2), home = process.env.HOME;
fs.appendFileSync(path.join(home, 'calls.log'), [name, ...args].join(' ') + '\\n');
const fail = (text) => { console.error(text); process.exit(1); };
if (args[0] === '--version') { console.log(process.env.FAKE_VERSION ?? 'opencode v2.5.1'); process.exit(0); }
const file = { claude: '.claude.json', codex: '.codex.json', opencode: '.config/opencode/opencode.json' }[name];
const full = path.join(home, file);
const config = fs.existsSync(full) ? JSON.parse(fs.readFileSync(full, 'utf8')) : {};
const servers = name === 'opencode' ? ((config.mcp ??= {}).servers ??= {}) : (config.mcpServers ??= {});
const dash = args.indexOf('--'), [command, ...rest] = args.slice(dash + 1), env = {};
args.slice(0, dash).forEach((a, i) => { if (a === '-e' || a === '--env') { const [k, ...v] = args[i + 1].split('='); env[k] = v.join('='); } });
if (args[1] === 'add') {
  if (name === 'claude' && servers.motif) fail('MCP server motif already exists');
  servers.motif = name === 'opencode' ? { type: 'local', command: [command, ...rest], environment: env } : { type: 'stdio', command, args: rest, env };
}
if (args[1] === 'remove') { if (name === 'claude' && !servers.motif) fail('none'); delete servers.motif; }
if (args[1] === 'get') { if (!servers.motif) fail("Error: No MCP server named 'motif' found."); console.log(JSON.stringify({ transport: servers.motif })); process.exit(0); }
fs.mkdirSync(path.dirname(full), { recursive: true });
fs.writeFileSync(full, JSON.stringify(config));
`;

const server: Server = { command: '/opt/node', args: ['/opt/motif/bin.js', 'mcp'], env: { MOTIF_HOME: '/data/my motif' } };
const skill = fs.readFileSync(new URL('../skills/motif/SKILL.md', import.meta.url), 'utf8');

let user: string;
let options: SetupOptions;

beforeEach(() => {
  user = tempDir('motif-setup-');
  const bin = path.join(user, 'bin');
  fs.mkdirSync(bin);
  for (const name of ['claude', 'codex', 'opencode']) fs.writeFileSync(path.join(bin, name), FAKE, { mode: 0o755 });
  options = { home: path.join(user, 'motif'), env: { HOME: user, PATH: bin }, server };
});
afterAll(cleanupTempDirs);

const at = (...parts: string[]) => path.join(user, ...parts);
const read = (file: string) => fs.readFileSync(file, 'utf8');
const json = (file: string) => JSON.parse(read(file));
const actions = (plan: { changes: { action: string }[] }) => plan.changes.map((change) => change.action);
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
/** Every file under the user's home, so a test can prove that nothing changed. */
const tree = () =>
  Object.fromEntries(
    fs
      .readdirSync(user, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name !== 'calls.log')
      .map((entry) => [path.join(entry.parentPath, entry.name), read(path.join(entry.parentPath, entry.name))]),
  );

describe.each([
  ['claude-code', '.claude/skills', () => json(at('.claude.json')).mcpServers.motif],
  ['codex', '.agents/skills', () => json(at('.codex.json')).mcpServers.motif],
  ['cursor', '.agents/skills', () => json(at('.cursor/mcp.json')).mcpServers.motif],
  ['opencode', '.agents/skills', () => json(at('.config/opencode/opencode.json')).mcp.servers.motif],
] as const)('%s', (id, skills, entry) => {
  test('a dry run changes nothing, a run adds both parts, a repeat does nothing and undo takes them back', async () => {
    const before = tree();
    const dry = await setup(id, { ...options, dryRun: true });
    expect(actions(dry)).toEqual(['add', 'add']);
    expect(dry.changes.every((change) => change.steps.length > 0)).toBe(true);
    expect(tree()).toEqual(before);

    let shown: unknown;
    await setup(id, { ...options, onPlan: (plan) => (shown = { plan, tree: tree() }) });
    expect(shown).toEqual({ plan: { ...dry, dryRun: false }, tree: before });
    expect(JSON.stringify(entry())).toContain('/opt/motif/bin.js');
    expect(JSON.stringify(entry())).toContain('/data/my motif');
    expect(read(at(skills, 'motif/SKILL.md'))).toBe(skill);

    const after = tree();
    expect(actions(await setup(id, options))).toEqual(['none', 'none']);
    expect(tree()).toEqual(after);

    expect(actions(await setup(id, { ...options, undo: true }))).toEqual(['remove', 'remove']);
    expect(entry()).toBeUndefined();
    expect(fs.existsSync(at(skills, 'motif'))).toBe(false);
    expect(fs.existsSync(at('motif/setup.json'))).toBe(false);
    expect(actions(await setup(id, { ...options, undo: true }))).toEqual(['none', 'none']);
  });

  test('a moved motif replaces its own entry', async () => {
    await setup(id, options);
    const moved = { ...server, command: '/new/node' };
    expect(actions(await setup(id, { ...options, server: moved }))).toEqual(['update', 'none']);
    expect(JSON.stringify(entry())).toContain('/new/node');
    expect(actions(await setup(id, { ...options, undo: true }))).toEqual(['remove', 'remove']);
  });
});

describe("the user's own config", () => {
  const theirs = '{\n  // my servers\n  "mcpServers": {\n    "other": { "command": "other" }, // keep\n  },\n}\n';

  test('comments, other servers and a linked file survive a run and an undo', async () => {
    write(at('dotfiles/mcp.json'), theirs);
    fs.chmodSync(at('dotfiles/mcp.json'), 0o640);
    fs.mkdirSync(at('.cursor'));
    fs.symlinkSync(at('dotfiles/mcp.json'), at('.cursor/mcp.json'));
    await setup('cursor', options);
    expect(read(at('dotfiles/mcp.json'))).toContain('// my servers');
    expect(read(at('dotfiles/mcp.json'))).toContain('"other": { "command": "other" }');
    expect(read(at('dotfiles/mcp.json'))).toContain('/opt/motif/bin.js');
    await setup('cursor', { ...options, undo: true });
    expect(fs.lstatSync(at('.cursor/mcp.json')).isSymbolicLink()).toBe(true);
    expect(fs.statSync(at('dotfiles/mcp.json')).mode & 0o777).toBe(0o640);
    expect(read(at('dotfiles/mcp.json'))).toContain('// keep');
    expect(read(at('dotfiles/mcp.json'))).not.toContain('motif');
  });

  test('a different server named motif stays unless --force is given', async () => {
    const own = '{ "mcpServers": { "motif": { "command": "motif-video", "env": { "TOKEN": "s3cret" } } } }';
    write(at('.cursor/mcp.json'), own);
    const plan = await setup('cursor', options);
    expect(actions(plan)).toEqual(['kept', 'add']);
    expect(JSON.stringify(plan)).not.toContain('s3cret');
    expect(actions(await setup('cursor', { ...options, undo: true }))).toEqual(['kept', 'remove']);
    expect(read(at('.cursor/mcp.json'))).toBe(own);
    expect(actions(await setup('cursor', { ...options, force: true }))).toEqual(['update', 'add']);
    expect(json(at('.cursor/mcp.json')).mcpServers.motif.command).toBe('/opt/node');
  });

  test('`motif mcp` added by hand counts as set up', async () => {
    write(at('.claude.json'), '{"mcpServers":{"motif":{"type":"stdio","command":"motif","args":["mcp"]}}}');
    expect(actions(await setup('claude-code', options))).toEqual(['none', 'add']);
    expect(actions(await setup('claude-code', { ...options, undo: true }))).toEqual(['kept', 'remove']);
  });

  test('a skill the user edited stays, and an old one that motif wrote is replaced', async () => {
    const file = at('.claude/skills/motif/SKILL.md');
    await setup('claude-code', options);
    fs.appendFileSync(file, 'mine\n');
    expect(actions(await setup('claude-code', options))).toEqual(['none', 'kept']);
    expect(actions(await setup('claude-code', { ...options, undo: true }))).toEqual(['remove', 'kept']);
    expect(read(file)).toBe(`${skill}mine\n`);

    const record = json(at('motif/setup.json'));
    const { hashOf } = await import('../src/cli/setup/files.js');
    record['claude-code'].skill.hash = hashOf(read(file));
    write(at('motif/setup.json'), JSON.stringify(record));
    expect(actions(await setup('claude-code', options))).toEqual(['add', 'update']);
    expect(read(file)).toBe(skill);
  });

  test('a file that is not JSON stops the run before any change', async () => {
    write(at('.cursor/mcp.json'), '{ "mcpServers": ');
    const before = tree();
    await expect(setup('cursor', options)).rejects.toMatchObject({ code: 'USAGE' });
    expect(tree()).toEqual(before);
  });
});

test('clients that read the same skill folder share it until the last one is undone', async () => {
  await setup('codex', options);
  expect(actions(await setup('cursor', options))).toEqual(['add', 'none']);
  expect(actions(await setup('codex', { ...options, undo: true }))).toEqual(['remove', 'none']);
  expect(read(at('.agents/skills/motif/SKILL.md'))).toBe(skill);
  expect(actions(await setup('cursor', { ...options, undo: true }))).toEqual(['remove', 'remove']);
});

test('setup stops when the plugin, an old OpenCode or a missing command is in the way', async () => {
  write(at('.claude/plugins/installed_plugins.json'), '{"version":2,"plugins":{"motif@motif":[{}]}}');
  await expect(setup('claude-code', options)).rejects.toMatchObject({ code: 'ALREADY_EXISTS', hint: expect.stringContaining('motif@motif') });
  await expect(setup('opencode', { ...options, env: { ...options.env, FAKE_VERSION: '1.4.0' } })).rejects.toMatchObject({ code: 'MISSING_TOOL' });
  await expect(setup('codex', { ...options, env: { HOME: user, PATH: at('empty') } })).rejects.toMatchObject({ code: 'MISSING_TOOL' });
  expect(fs.existsSync(at('motif'))).toBe(false);
});

test('a copy that is not built cannot be set up', async () => {
  expect(() => serverFor({}, undefined)).toThrow('not built');
  const env = { HOME: user, PATH: options.env.PATH };
  expect(await cli(options.home, ['setup', 'cursor', '--json'], env)).toMatchObject({ code: 1, json: { error: { code: 'MISSING_TOOL' } } });
  expect((await cli(options.home, ['setup', 'emacs', '--json'], env)).code).toBe(2);
  const undo = await cli(options.home, ['setup', 'cursor', '--undo'], env);
  expect(undo).toMatchObject({ code: 0, stderr: '' });
  expect(undo.stdout).toContain('not there');
});
