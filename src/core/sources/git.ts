import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { MotifError } from '../../shared/errors.js';
import { assertSafeRef, validateRemoteUrl } from './origin.js';

/**
 * Git operations. Every call uses `execFile` with an argument array, so no
 * shell parses user input. Clones are shallow, skip submodules and LFS
 * content, check symlinks out as plain files, and never prompt for input.
 * Motif never runs scripts from the cloned repository.
 */

const HARDENING = [
  '-c', 'core.symlinks=false',
  '-c', 'core.fsmonitor=false',
  '-c', 'protocol.ext.allow=never',
  '-c', 'submodule.recurse=false',
  '-c', 'advice.detachedHead=false',
];

export interface GitRunOptions {
  timeoutMs: number;
  cwd?: string;
}

function gitEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_LFS_SKIP_SMUDGE: '1',
    GCM_INTERACTIVE: 'never',
    GIT_ASKPASS: process.platform === 'win32' ? 'echo' : 'true',
    SSH_ASKPASS: process.platform === 'win32' ? 'echo' : 'true',
    GIT_SSH_COMMAND: 'ssh -oBatchMode=yes',
  };
}

export function runGit(args: string[], options: GitRunOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...HARDENING, ...args],
      { cwd: options.cwd, env: gitEnv(), timeout: options.timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code === 'ENOENT') {
            reject(new MotifError('GIT', 'git is not installed or not on PATH.', { hint: 'Install git to add git sources.' }));
            return;
          }
          const detail = String(stderr || error.message).trim().split('\n').slice(-3).join(' ');
          const timedOut = (error as { killed?: boolean }).killed === true;
          reject(
            new MotifError('GIT', timedOut ? `git ${args[0]} timed out.` : `git ${args[0]} failed: ${detail}`, {
              hint: /could not read Username|Authentication failed|terminal prompts disabled|Repository not found/i.test(detail)
                ? 'The repository may be private or the URL may be wrong. Motif does not prompt for credentials; configure a git credential helper for private repositories.'
                : undefined,
              cause: error,
            }),
          );
          return;
        }
        resolve(String(stdout));
      },
    );
  });
}

export interface CloneResult {
  commit: string;
  commitDate: string | null;
}

export async function cloneRepository(url: string, dest: string, options: { ref?: string; timeoutMs: number }): Promise<CloneResult> {
  validateRemoteUrl(url, 'git');
  const args = ['clone', '--depth', '1', '--no-recurse-submodules', '--single-branch', '--no-tags'];
  if (options.ref) args.push('--branch', assertSafeRef(options.ref));
  args.push('--', url, dest);
  await runGit(args, { timeoutMs: options.timeoutMs });
  return headInfo(dest, options.timeoutMs);
}

/** Fetch the latest commit of the tracked ref and move the working tree to it. */
export async function updateRepository(dir: string, options: { ref?: string; timeoutMs: number }): Promise<CloneResult & { changed: boolean }> {
  if (!fs.existsSync(dir)) throw new MotifError('GIT', `Clone directory is missing: ${dir}`, { hint: 'Remove and re-add the source.' });
  const before = await headInfo(dir, options.timeoutMs);
  const refspec = options.ref ? assertSafeRef(options.ref) : 'HEAD';
  await runGit(['fetch', '--depth', '1', '--no-tags', '--no-recurse-submodules', 'origin', '--', refspec], { cwd: dir, timeoutMs: options.timeoutMs });
  await runGit(['reset', '--hard', '--quiet', 'FETCH_HEAD'], { cwd: dir, timeoutMs: options.timeoutMs });
  const after = await headInfo(dir, options.timeoutMs);
  return { ...after, changed: after.commit !== before.commit };
}

export async function headInfo(dir: string, timeoutMs: number): Promise<CloneResult> {
  const out = await runGit(['log', '-1', '--format=%H%n%cI'], { cwd: dir, timeoutMs });
  const [commit, date] = out.trim().split('\n');
  if (!commit || !/^[0-9a-f]{40,64}$/.test(commit)) throw new MotifError('GIT', `Unexpected git output in ${dir}.`);
  return { commit, commitDate: date ?? null };
}

/** Browser URL for a file at a commit, for common forges. Undefined for unknown hosts. */
export function gitBlobUrl(origin: string, commit: string | null, filePath: string): string | undefined {
  if (!commit) return undefined;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:') return undefined;
  const base = `${url.origin}${url.pathname.replace(/\.git$/, '').replace(/\/+$/, '')}`;
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  switch (url.hostname) {
    case 'github.com':
      return `${base}/blob/${commit}/${encoded}`;
    case 'gitlab.com':
      return `${base}/-/blob/${commit}/${encoded}`;
    case 'bitbucket.org':
      return `${base}/src/${commit}/${encoded}`;
    case 'codeberg.org':
    case 'gitea.com':
      return `${base}/src/commit/${commit}/${encoded}`;
    default:
      return undefined;
  }
}
