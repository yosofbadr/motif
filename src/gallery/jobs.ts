import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { MotifError } from '../shared/errors.js';

/**
 * Adding, updating and removing a library. Indexing keeps a CPU busy for a
 * while, so each job is a `motif` command in its own process and the server
 * keeps answering. A job goes on when the page that started it is closed.
 */

export interface Job {
  id: number;
  /** "Adding Magic UI", for the page to show. */
  title: string;
  status: 'running' | 'done' | 'failed';
  error: string | null;
  hint: string | null;
}

/** Runs `motif <args> --json` and returns what it printed. */
export type RunCommand = (args: string[]) => Promise<string>;

export const cliFile = (): string => {
  const file = fileURLToPath(new URL('../cli/bin.js', import.meta.url));
  if (!fs.existsSync(file)) throw new MotifError('INTERNAL', `Cannot find the motif CLI at ${file}. Run \`npm run build\` first.`);
  return file;
};

export const commandRunner = (home: string): RunCommand => (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliFile(), '--json', '--quiet', '--home', home, ...args], {
      cwd: os.homedir(),
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => (stdout += text));
    child.once('error', reject);
    child.once('close', () => resolve(stdout));
  });

interface Failure {
  message: string;
  hint?: string | null;
}

/** `update` succeeds as a command and reports a failure per library. */
function failureIn(stdout: string): Failure | null {
  let answer: { ok: boolean; error?: Failure; data?: unknown };
  try {
    answer = JSON.parse(stdout);
  } catch {
    return { message: 'Motif stopped before it finished.' };
  }
  if (!answer.ok) return answer.error ?? { message: 'Motif could not finish.' };
  const results = Array.isArray(answer.data) ? (answer.data as { ok?: boolean; error?: Failure }[]) : [];
  const failed = results.find((result) => result.ok === false);
  return failed ? (failed.error ?? { message: 'The update failed.' }) : null;
}

export class Jobs {
  /** The running job, or the last one. */
  current: Job | null = null;

  constructor(private readonly run: RunCommand) {}

  start(title: string, args: string[]): Job {
    if (this.current?.status === 'running') {
      throw new MotifError('ALREADY_EXISTS', `${title} can't start yet.`, { hint: `${this.current.title} is still running. Try again when it finishes.` });
    }
    const job: Job = { id: (this.current?.id ?? 0) + 1, title, status: 'running', error: null, hint: null };
    this.current = job;
    this.run(args)
      .then(failureIn, (error: Error): Failure => ({ message: error.message }))
      .then((failure) => {
        job.status = failure ? 'failed' : 'done';
        job.error = failure?.message ?? null;
        job.hint = failure?.hint ?? null;
      });
    return job;
  }
}
