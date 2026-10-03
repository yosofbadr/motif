import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MotifError } from '../../shared/errors.js';
import { parseJsonc, removeMember, setMember } from '../../shared/jsonc.js';
import { readIfThere, writeAtomic } from './files.js';

/** How a client starts the MCP server. */
export interface Server {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface Place {
  /** The user's home folder. */
  home: string;
  env: NodeJS.ProcessEnv;
}

/** One change to a client's config: what the user sees, and what does it. */
export interface Step {
  show: string;
  run(): Promise<void>;
}

export interface Client {
  label: string;
  /** Folder with one subfolder per skill, for all of the user's projects. */
  skills(at: Place): string;
  /** The `motif` server in the user's config, whoever put it there. */
  read(at: Place): Promise<Server | null>;
  add(at: Place, server: Server, replaces: boolean): Step[];
  remove(at: Place): Step[];
  /** Throws when setup would get in the way of something the user already has. */
  check?(at: Place): Promise<void>;
}

const NAME = 'motif';
const COMMAND_TIMEOUT_MS = 30_000;

interface Output {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs from the home folder, so that no project config takes part. */
function run(at: Place, program: string, args: string[]): Promise<Output> {
  return new Promise((resolve, reject) => {
    execFile(program, args, { cwd: at.home, env: at.env, encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS }, (error, stdout, stderr) => {
      if (!error) return resolve({ code: 0, stdout, stderr });
      if (error.code === 'ENOENT') {
        return reject(new MotifError('MISSING_TOOL', `Could not find the \`${program}\` command.`, { hint: 'Install it, or add the server by hand as docs/agents.md shows.' }));
      }
      if (typeof error.code !== 'number') return reject(new MotifError('INTERNAL', `\`${program} ${args.join(' ')}\` did not finish: ${error.message}`));
      resolve({ code: error.code, stdout, stderr });
    });
  });
}

const quote = (arg: string) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`);

function command(at: Place, program: string, args: string[]): Step {
  const show = [program, ...args].map(quote).join(' ');
  return {
    show,
    async run() {
      const { code, stdout, stderr } = await run(at, program, args);
      if (code !== 0) throw new MotifError('INTERNAL', `\`${show}\` failed with exit code ${code}.`, { hint: (stderr || stdout).trim().slice(0, 500) || undefined });
    },
  };
}

const envFlags = (flag: string, env: Record<string, string>) => Object.entries(env).flatMap(([key, value]) => [flag, `${key}=${value}`]);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function memberAt(file: string, keys: string[]): unknown {
  const text = readIfThere(file);
  if (!text?.trim()) return undefined;
  let value: unknown;
  try {
    value = parseJsonc(text);
  } catch (error) {
    throw new MotifError('USAGE', `${file} is not valid JSON.`, { hint: 'Fix the file and run this again. Nothing was changed.', cause: error });
  }
  for (const key of keys) value = isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined;
  return value;
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

/** Clients name the same three things differently. A remote server has a URL in place of a command. */
function serverFrom(entry: unknown): Server | null {
  if (!isRecord(entry)) return null;
  const [first, ...rest] = strings(entry.command);
  const env = entry.env ?? entry.environment;
  return {
    command: first ?? String(entry.command ?? entry.url ?? ''),
    args: first === undefined ? strings(entry.args) : rest,
    env: isRecord(env) ? Object.fromEntries(Object.entries(env).map(([key, value]) => [key, String(value)])) : {},
  };
}

const sharedSkills = (at: Place) => path.join(at.home, '.agents', 'skills');

const claudeDir = (at: Place) => at.env.CLAUDE_CONFIG_DIR || path.join(at.home, '.claude');

const claudeCode: Client = {
  label: 'Claude Code',
  skills: (at) => path.join(claudeDir(at), 'skills'),
  // `claude mcp get` starts the servers it reports on, so read the file it writes.
  read: async (at) => serverFrom(memberAt(path.join(at.env.CLAUDE_CONFIG_DIR || at.home, '.claude.json'), ['mcpServers', NAME])),
  add: (at, server, replaces) => [
    ...(replaces ? claudeCode.remove(at) : []),
    command(at, 'claude', ['mcp', 'add', NAME, '--scope', 'user', ...envFlags('-e', server.env), '--', server.command, ...server.args]),
  ],
  remove: (at) => [command(at, 'claude', ['mcp', 'remove', NAME, '--scope', 'user'])],
  async check(at) {
    const plugins = memberAt(path.join(claudeDir(at), 'plugins', 'installed_plugins.json'), ['plugins']);
    const plugin = isRecord(plugins) ? Object.keys(plugins).find((key) => key.startsWith(`${NAME}@`)) : undefined;
    if (plugin) {
      throw new MotifError('ALREADY_EXISTS', 'The Motif plugin already gives Claude Code the server and the skill.', {
        hint: `To use this instead, first run: claude plugin uninstall ${plugin}`,
      });
    }
  },
};

const codex: Client = {
  label: 'Codex',
  skills: sharedSkills,
  async read(at) {
    const { code, stdout, stderr } = await run(at, 'codex', ['mcp', 'get', NAME, '--json']);
    if (code === 0) return serverFrom((JSON.parse(stdout) as { transport?: unknown }).transport);
    if (/no mcp server named/i.test(stderr)) return null;
    throw new MotifError('INTERNAL', 'Codex could not read its config.', { hint: stderr.trim().slice(0, 500) || undefined });
  },
  // Codex replaces an entry of the same name.
  add: (at, server) => [command(at, 'codex', ['mcp', 'add', NAME, ...envFlags('--env', server.env), '--', server.command, ...server.args])],
  remove: (at) => [command(at, 'codex', ['mcp', 'remove', NAME])],
};

const cursorFile = (at: Place) => path.join(at.home, '.cursor', 'mcp.json');

/** Cursor has no command for this, so motif edits the one member itself. */
const cursor: Client = {
  label: 'Cursor',
  skills: sharedSkills,
  read: async (at) => serverFrom(memberAt(cursorFile(at), ['mcpServers', NAME])),
  add: (at, server) => [
    {
      show: `set mcpServers.${NAME} in ${cursorFile(at)}`,
      async run() {
        const entry = { command: server.command, args: server.args, ...(Object.keys(server.env).length ? { env: server.env } : {}) };
        const text = readIfThere(cursorFile(at));
        writeAtomic(cursorFile(at), setMember(text?.trim() ? text : '{}\n', ['mcpServers', NAME], entry));
      },
    },
  ],
  remove: (at) => [dropMember(cursorFile(at), ['mcpServers', NAME])],
};

function dropMember(file: string, keys: string[]): Step {
  return {
    show: `remove ${keys.join('.')} from ${file}`,
    run: async () => writeAtomic(file, removeMember(readIfThere(file) ?? '{}', keys)),
  };
}

function openCodeFiles(at: Place): string[] {
  const dir = path.join(at.env.XDG_CONFIG_HOME || path.join(at.home, '.config'), 'opencode');
  return ['opencode.jsonc', 'opencode.json'].map((name) => path.join(dir, name)).filter((file) => fs.existsSync(file));
}

const OPENCODE_KEYS = ['mcp', 'servers', NAME];

const openCode: Client = {
  label: 'OpenCode',
  skills: sharedSkills,
  read: async (at) => serverFrom(openCodeFiles(at).map((file) => memberAt(file, OPENCODE_KEYS)).find(Boolean)),
  // OpenCode replaces an entry of the same name.
  add: (at, server) => [command(at, 'opencode', ['mcp', 'add', NAME, '--global', ...envFlags('--env', server.env), '--', server.command, ...server.args])],
  // It has no command to remove one.
  remove: (at) => openCodeFiles(at).filter((file) => memberAt(file, OPENCODE_KEYS)).map((file) => dropMember(file, OPENCODE_KEYS)),
  async check(at) {
    const { stdout } = await run(at, 'opencode', ['--version']);
    const major = Number(/(\d+)\./.exec(stdout)?.[1]);
    if (major < 2) throw new MotifError('MISSING_TOOL', `This needs OpenCode 2 or newer; you have ${stdout.trim()}.`, { hint: 'Update OpenCode, or add the server by hand as docs/agents.md shows.' });
  },
};

export const CLIENTS = { 'claude-code': claudeCode, codex, cursor, opencode: openCode };
export type ClientId = keyof typeof CLIENTS;
