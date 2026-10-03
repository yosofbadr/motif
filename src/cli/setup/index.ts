import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MotifError } from '../../shared/errors.js';
import { CLIENTS, type ClientId, type Place, type Server, type Step } from './clients.js';
import { hashOf, readIfThere, writeAtomic } from './files.js';

export interface SetupOptions {
  /** Motif's data folder, where `setup.json` records what this added. */
  home: string;
  /** The server gets the folder too when it is not the default. */
  customHome?: boolean;
  env: NodeJS.ProcessEnv;
  undo?: boolean;
  dryRun?: boolean;
  /** Replace, or remove, what this did not add. */
  force?: boolean;
  server?: Server;
  /** Called with the plan before anything changes. */
  onPlan?: (plan: SetupPlan) => void;
}

export interface Change {
  part: 'server' | 'skill';
  /** `kept`: the user's own version stays, because `force` was not given. */
  action: 'add' | 'update' | 'remove' | 'none' | 'kept';
  /** Commands and file changes, in order. */
  steps: string[];
  note?: string;
}

export interface SetupPlan {
  client: ClientId;
  label: string;
  undo: boolean;
  dryRun: boolean;
  changes: Change[];
}

interface ClientRecord {
  server?: Server;
  skill?: { file: string; hash: string };
}
type Records = Partial<Record<ClientId, ClientRecord>>;

type Planned = Omit<Change, 'steps'> & { run: Step[]; done(): void };

const SKILL = fileURLToPath(new URL('../../../skills/motif/SKILL.md', import.meta.url));

const same = (a: Server | null | undefined, b: Server | null | undefined) => {
  const key = (s: Server) => JSON.stringify([s.command, s.args, Object.entries(s.env).sort()]);
  return Boolean(a && b) && key(a!) === key(b!);
};

/** The user wrote `motif mcp` by hand, as the docs show. That works too. */
const isByHand = (server: Server) => /^motif(\.cmd|\.exe)?$/.test(path.basename(server.command)) && server.args.includes('mcp');

const describe = (server: Server) => [server.command, ...server.args].join(' ');

/**
 * Apps start servers without the user's shell, so both paths are absolute.
 * The `node` on PATH outlives an upgrade when it is a link to this one, as
 * with Homebrew. The links fnm makes last only as long as one shell.
 */
export function serverFor(env: NodeJS.ProcessEnv, motifHome: string | undefined): Server {
  const bin = fileURLToPath(new URL('../bin.js', import.meta.url));
  if (!fs.existsSync(bin)) throw new MotifError('MISSING_TOOL', 'This copy of motif is not built.', { hint: 'Run `npm run build`, then `node dist/cli/bin.js setup`.' });
  if (bin.includes(`${path.sep}_npx${path.sep}`)) {
    throw new MotifError('USAGE', 'npx keeps motif in a cache that can go away.', { hint: 'Install it with `npm install -g motif-index`, then run `motif setup` again.' });
  }
  const linked = (env.PATH ?? '')
    .split(path.delimiter)
    .filter((dir) => path.isAbsolute(dir) && !dir.includes('fnm_multishells'))
    .map((dir) => path.join(dir, 'node'))
    .find((file) => fs.existsSync(file));
  const node = linked && fs.realpathSync(linked) === fs.realpathSync(process.execPath) ? linked : process.execPath;
  return { command: node, args: [bin, 'mcp'], env: motifHome ? { MOTIF_HOME: motifHome } : {} };
}

/** Add the MCP server and the skill to one client, or take back what an earlier run added. */
export async function setup(id: ClientId, options: SetupOptions): Promise<SetupPlan> {
  const { undo = false, dryRun = false, force = false } = options;
  const client = CLIENTS[id];
  const at: Place = { home: options.env.HOME || os.homedir(), env: options.env };
  const recordFile = path.join(options.home, 'setup.json');
  const records = readRecords(recordFile);
  const mine: ClientRecord = (records[id] ??= {});

  if (!undo) await client.check?.(at);
  const current = await client.read(at);
  const wanted = options.server ?? (undo ? undefined : serverFor(options.env, options.customHome ? options.home : undefined));

  const planned: Planned[] = [undo ? removeServer() : addServer(wanted!), undo ? removeSkill() : addSkill()];
  const plan: SetupPlan = { client: id, label: client.label, undo, dryRun, changes: planned.map(({ part, action, run, note }) => ({ part, action, steps: run.map((s) => s.show), ...(note ? { note } : {}) })) };
  options.onPlan?.(plan);
  if (dryRun) return plan;

  for (const change of planned) {
    for (const step of change.run) await step.run();
    change.done();
    saveRecords(recordFile, records);
  }
  if (wanted && planned[0]!.run.length && !undo && !same(await client.read(at), wanted)) {
    throw new MotifError('INTERNAL', `${client.label} did not keep the server as it was added.`, { hint: `Look at its config, or run \`motif setup ${id} --undo\`.` });
  }
  return plan;

  function addServer(server: Server): Planned {
    const base = { part: 'server' as const, run: [], done: () => {} };
    if (same(current, server)) return { ...base, action: 'none', note: 'already set up' };
    if (current && !same(current, mine.server) && !force) {
      if (isByHand(current)) return { ...base, action: 'none', note: `already set up by hand: ${describe(current)}` };
      return { ...base, action: 'kept', note: `a different server is named motif: ${describe(current)}. --force replaces it.` };
    }
    const run = client.add(at, server, Boolean(current));
    return { ...base, action: current ? 'update' : 'add', run, done: () => void (mine.server = server) };
  }

  function removeServer(): Planned {
    const base = { part: 'server' as const, run: [], done: () => void delete mine.server };
    if (!current) return { ...base, action: 'none', note: 'not there' };
    if (!same(current, mine.server) && !force) {
      return { ...base, action: 'kept', done: () => {}, note: `${mine.server ? 'it changed since motif added it' : 'motif did not add it'}: ${describe(current)}. --force removes it.` };
    }
    const run = client.remove(at);
    return { ...base, action: 'remove', run };
  }

  function addSkill(): Planned {
    const file = path.join(client.skills(at), 'motif', 'SKILL.md');
    const text = fs.readFileSync(SKILL, 'utf8');
    const hash = hashOf(text);
    const there = readIfThere(file);
    const recorded = recordedSkill(file);
    // Clients that read the same folder share one copy, and each one records it.
    const done = () => {
      for (const record of Object.values(records)) if (record.skill?.file === file) record.skill.hash = hash;
      mine.skill = { file, hash };
    };
    const base = { part: 'skill' as const, run: [], done: () => {} };
    if (there === text) return { ...base, action: 'none', note: 'already there', done: recorded ? done : base.done };
    if (there !== null && hashOf(there) !== recorded && !force) return { ...base, action: 'kept', note: `${file} is not the version motif wrote. --force replaces it.` };
    return {
      ...base,
      action: there === null ? 'add' : 'update',
      run: [{ show: `write ${file}`, run: async () => writeAtomic(file, text) }],
      done,
    };
  }

  function removeSkill(): Planned {
    const file = mine.skill?.file ?? path.join(client.skills(at), 'motif', 'SKILL.md');
    const there = readIfThere(file);
    const base = { part: 'skill' as const, run: [], done: () => void delete mine.skill };
    if (there === null) return { ...base, action: 'none', note: 'not there' };
    const other = (Object.keys(records) as ClientId[]).find((key) => key !== id && records[key]?.skill?.file === file);
    if (other) return { ...base, action: 'none', note: `${CLIENTS[other].label} still uses ${file}` };
    if (hashOf(there) !== mine.skill?.hash && !force) {
      return { ...base, action: 'kept', done: () => {}, note: `${file} ${mine.skill ? 'changed since motif wrote it' : 'was not written by motif'}. --force removes it.` };
    }
    return {
      ...base,
      action: 'remove',
      run: [
        {
          show: `delete ${file}`,
          async run() {
            fs.rmSync(file);
            if (fs.readdirSync(path.dirname(file)).length === 0) fs.rmdirSync(path.dirname(file));
          },
        },
      ],
    };
  }

  function recordedSkill(file: string): string | undefined {
    return Object.values(records).find((record) => record.skill?.file === file)?.skill?.hash;
  }
}

function readRecords(file: string): Records {
  const text = readIfThere(file);
  if (!text) return {};
  try {
    return JSON.parse(text) as Records;
  } catch (error) {
    throw new MotifError('STORAGE', `${file} is damaged.`, { hint: 'Delete it to start again. Motif then treats what it added as yours.', cause: error });
  }
}

function saveRecords(file: string, records: Records): void {
  const kept = Object.entries(records).filter(([, record]) => record.server || record.skill);
  const text = kept.length ? `${JSON.stringify(Object.fromEntries(kept), null, 2)}\n` : null;
  if (text === readIfThere(file)) return;
  if (text === null) fs.rmSync(file);
  else writeAtomic(file, text);
}
