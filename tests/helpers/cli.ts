import { runCli } from '../../src/cli/run.js';

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
  json: any;
}

export async function cli(home: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<CliResult> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(['--home', home, ...args], {
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
    // Semantic search off unless a test turns it on: tests must not download the model.
    env: { MOTIF_SEMANTIC: 'off', ...env },
    cwd: process.cwd(),
    isTTY: false,
  });
  let json: unknown;
  if (args.includes('--json')) json = JSON.parse(stdout);
  return { code, stdout, stderr, json };
}
