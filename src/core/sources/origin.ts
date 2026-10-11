import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MotifError } from '../../shared/errors.js';
import { slugify } from '../../shared/text.js';
import type { SourceType } from '../../shared/types.js';

/** What the user asked to add, after validation and type detection. */
export interface OriginSpec {
  type: SourceType;
  /** Canonical origin stored in the database: a normalised URL or an absolute path. */
  origin: string;
  /** Suggested source id and display name. */
  suggestedId: string;
  displayName: string;
  /** Branch or tag parsed from a `/tree/<ref>` URL. */
  ref?: string;
  /** Subdirectory parsed from a `/tree/<ref>/<path>` URL. */
  subdir?: string;
  /** Why this type was chosen. */
  detectedBy: string;
}

const KNOWN_GIT_HOSTS = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org', 'gitea.com', 'sr.ht', 'git.sr.ht']);
export const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const SAFE_REF = /^(?!-)[\w.\/-]{1,200}$/;
const ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function isValidSourceId(id: string): boolean {
  return ID_PATTERN.test(id);
}

export function assertSafeRef(ref: string): string {
  if (!SAFE_REF.test(ref) || ref.includes('..')) {
    throw new MotifError('INVALID_SOURCE', `Invalid git ref "${ref}".`, { hint: 'Use a branch or tag name such as `main` or `v1.2.0`.' });
  }
  return ref;
}

export function assertSafeSubdir(subdir: string): string {
  const normalized = path.posix.normalize(subdir.replaceAll('\\', '/')).replace(/^(?:\.\/)+/, '').replace(/\/$/, '');
  if (normalized === '' || normalized === '.') return '';
  if (normalized.startsWith('/') || normalized === '..' || normalized.startsWith('../') || normalized.includes('\0') || /^[a-zA-Z]:/.test(normalized)) {
    throw new MotifError('UNSAFE_PATH', `Subdirectory "${subdir}" must be a relative path inside the source.`);
  }
  return normalized;
}

/**
 * Validate a remote URL. Only `https:` is accepted for remote hosts. `http:`
 * is accepted for loopback addresses, and `file:` only for git. URLs with
 * embedded credentials are rejected so secrets never land in the database.
 */
export const isLoopback = (url: URL): boolean => LOCAL_HOSTS.has(url.hostname);

export function validateRemoteUrl(raw: string, purpose: 'git' | 'registry'): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MotifError('INVALID_SOURCE', `"${raw}" is not a valid URL.`);
  }
  if (url.username || url.password) {
    throw new MotifError('INVALID_SOURCE', 'URLs with embedded credentials are not accepted.', {
      hint: 'Configure access with your git credential helper instead. Motif never stores secrets.',
    });
  }
  if (url.protocol === 'https:') return url;
  if (url.protocol === 'http:' && isLoopback(url)) return url;
  if (url.protocol === 'file:' && purpose === 'git') return url;
  throw new MotifError('INVALID_SOURCE', `Unsupported URL scheme "${url.protocol}" for a ${purpose} source.`, {
    hint: purpose === 'git' ? 'Use an https:// clone URL.' : 'Use an https:// URL that points at a registry.json file.',
  });
}

function expandHome(input: string): string {
  if (input === '~') return os.homedir();
  if (input.startsWith('~/') || input.startsWith('~\\')) return path.join(os.homedir(), input.slice(2));
  return input;
}

function looksLikeUrl(input: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(input);
}

/** `git@github.com:owner/repo.git` -> `https://github.com/owner/repo.git` */
function scpToHttps(input: string): string | null {
  const match = /^git@([\w.-]+):([\w.\/-]+?)(?:\.git)?\/?$/.exec(input);
  return match ? `https://${match[1]}/${match[2]}` : null;
}

function repoNameFrom(pathname: string): string {
  const segments = pathname.split('/').filter(Boolean);
  const last = segments.at(-1) ?? 'source';
  return last.replace(/\.git$/, '');
}

/**
 * Turn the argument of `motif add` into a validated origin. Detection order:
 * an explicit `--type`, an existing local directory, a `.json` URL
 * (registry), a known git host or `.git` URL (git), `owner/repo` shorthand
 * for GitHub, and finally any other https URL as git.
 */
export function resolveOrigin(input: string, options: { type?: SourceType; cwd?: string } = {}): OriginSpec {
  const raw = input.trim();
  if (!raw) throw new MotifError('USAGE', 'A source URL or path is required.');
  if (raw.includes('\0')) throw new MotifError('INVALID_SOURCE', 'Source contains a NUL byte.');
  const cwd = options.cwd ?? process.cwd();

  const asScp = scpToHttps(raw);
  const candidate = asScp ?? raw;

  if (!looksLikeUrl(candidate) && options.type !== 'git' && options.type !== 'registry') {
    const absolute = path.resolve(cwd, expandHome(candidate));
    if (fs.existsSync(absolute) || options.type === 'local' || /^(?:\.{1,2}[\\/]|[\\/]|~|[a-zA-Z]:\\)/.test(candidate)) {
      return localOrigin(absolute);
    }
  }

  if (!looksLikeUrl(candidate)) {
    const shorthand = /^([\w.-]+)\/([\w.-]+)$/.exec(candidate);
    if (shorthand && options.type !== 'registry' && options.type !== 'local') {
      return gitOrigin(`https://github.com/${shorthand[1]}/${shorthand[2]}`, options.type ? 'explicit --type git' : 'owner/repo shorthand for GitHub');
    }
    if (options.type === 'local') return localOrigin(path.resolve(cwd, expandHome(candidate)));
    throw new MotifError('INVALID_SOURCE', `"${raw}" is not an existing directory or a URL.`, {
      hint: 'Pass an https:// URL, owner/repo for GitHub, or a path to a local folder.',
    });
  }

  if (options.type === 'local') {
    if (candidate.startsWith('file://')) return localOrigin(new URL(candidate).pathname);
    throw new MotifError('INVALID_SOURCE', 'A local source must be a directory path.');
  }

  const isJson = /\.json(?:$|[?#])/i.test(candidate);
  const type: SourceType = options.type ?? (isJson ? 'registry' : 'git');
  if (type === 'registry') return registryOrigin(candidate, options.type ? 'explicit --type registry' : 'URL ends in .json');
  return gitOrigin(candidate, options.type ? 'explicit --type git' : asScp ? 'scp-style git address' : undefined);
}

function localOrigin(absolute: string): OriginSpec {
  let real: string;
  try {
    real = fs.realpathSync(absolute);
  } catch {
    throw new MotifError('NOT_FOUND', `Local directory not found: ${absolute}`, { hint: 'Check the path. For a GitHub repository, pass `owner/repo` or its URL.' });
  }
  if (!fs.statSync(real).isDirectory()) throw new MotifError('INVALID_SOURCE', `Not a directory: ${real}`);
  const name = path.basename(real) || 'local';
  return { type: 'local', origin: real, suggestedId: slugify(name) || 'local', displayName: name, detectedBy: 'existing local directory' };
}

function gitOrigin(raw: string, detectedBy?: string): OriginSpec {
  const url = validateRemoteUrl(raw, 'git');
  url.hash = '';
  url.search = '';
  let ref: string | undefined;
  let subdir: string | undefined;
  const host = url.hostname.toLowerCase();
  let pathname = url.pathname.replace(/\/+$/, '');
  if (host === 'github.com' || host === 'gitlab.com' || host === 'codeberg.org') {
    // https://github.com/owner/repo/tree/<ref>/<subdir> (GitLab uses /-/tree/)
    const match = /^\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/(?:-\/)?(?:tree|src\/branch)\/([^/]+)(?:\/(.+))?)?$/.exec(pathname);
    if (match) {
      pathname = `/${match[1]}/${match[2]}`;
      if (match[3]) ref = assertSafeRef(decodeURIComponent(match[3]));
      if (match[4]) subdir = assertSafeSubdir(decodeURIComponent(match[4]));
    } else if (host === 'github.com') {
      throw new MotifError('INVALID_SOURCE', `"${raw}" is not a GitHub repository URL.`, { hint: 'Expected https://github.com/<owner>/<repo>.' });
    }
  }
  url.pathname = pathname;
  const origin = url.protocol === 'file:' ? url.href : url.href.replace(/\.git$/, '');
  const name = repoNameFrom(pathname);
  const reason = detectedBy ?? (KNOWN_GIT_HOSTS.has(host) ? `known git host ${host}` : raw.endsWith('.git') ? 'URL ends in .git' : 'URL is not a .json registry file; treated as git');
  return { type: 'git', origin, suggestedId: slugify(name) || 'repo', displayName: name, ref, subdir, detectedBy: reason };
}

function registryOrigin(raw: string, detectedBy: string): OriginSpec {
  const url = validateRemoteUrl(raw, 'registry');
  url.hash = '';
  if (!/\.json$/i.test(url.pathname)) {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/registry.json`;
  }
  const host = url.hostname.replace(/^www\./, '');
  const label = host.split('.').slice(0, -1).join('-') || host;
  return { type: 'registry', origin: url.href, suggestedId: slugify(label) || 'registry', displayName: host, detectedBy };
}

/** Pick a free source id: the suggestion, then `-2`, `-3`, ... */
export function uniqueSourceId(suggested: string, taken: Set<string>): string {
  const base = slugify(suggested).slice(0, 56) || 'source';
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const id = `${base}-${n}`;
    if (!taken.has(id)) return id;
  }
  throw new MotifError('ALREADY_EXISTS', `Cannot find a free id for "${suggested}".`, { hint: 'Pass --name.' });
}
