import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { MotifError } from '../../shared/errors.js';
import type { Source, SourceType } from '../../shared/types.js';
import type { Limits } from '../config.js';
import { cloneRepository, gitBlobUrl, updateRepository } from './git.js';
import { fetchRegistry, registryDocumentUrl } from './registry-remote.js';

export interface FetchOutcome {
  revision: string | null;
  changed: boolean;
  warnings: string[];
  /** Library name reported by the source itself (registry `name`), if any. */
  reportedName?: string | null;
}

export interface ProviderContext {
  limits: Limits;
  sourcesDir: string;
}

/**
 * Adapter for one kind of source. A provider only acquires files; it never
 * interprets them. Analysis happens in the indexer for every source type.
 */
export interface SourceProvider {
  readonly type: SourceType;
  /** Absolute directory where this source's files live. */
  locationFor(id: string, origin: string, ctx: ProviderContext): string;
  /** First download. Local sources only check that the folder exists. */
  fetch(source: Source, ctx: ProviderContext): Promise<FetchOutcome>;
  /** Manual update: pull new commits or re-download the registry. */
  update(source: Source, ctx: ProviderContext): Promise<FetchOutcome>;
  /** Maps a source-relative path to a public URL, when one exists. */
  upstream(source: Source): (relativePath: string) => string | undefined;
  /** Whether `motif remove` may delete `location`. False for local folders. */
  readonly ownsFiles: boolean;
}

/** Write into a temporary sibling directory, then swap it in, so a failed download never leaves a half-written source. */
async function replaceDirectory(target: string, write: (tmp: string) => Promise<void>): Promise<void> {
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const tmp = path.join(parent, `.${path.basename(target)}.tmp-${randomBytes(4).toString('hex')}`);
  try {
    await write(tmp);
    const old = fs.existsSync(target) ? `${tmp}-old` : null;
    if (old) fs.renameSync(target, old);
    try {
      fs.renameSync(tmp, target);
    } catch (error) {
      if (old) fs.renameSync(old, target);
      throw error;
    }
    if (old) fs.rmSync(old, { recursive: true, force: true });
  } catch (error) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
}

function prefixed(subdir: string | undefined, p: string): string {
  return subdir ? `${subdir}/${p}` : p;
}

export const gitProvider: SourceProvider = {
  type: 'git',
  ownsFiles: true,
  locationFor: (id, _origin, ctx) => path.join(ctx.sourcesDir, id),
  async fetch(source, ctx) {
    let commit = '';
    await replaceDirectory(source.location, async (tmp) => {
      const result = await cloneRepository(source.origin, tmp, { ref: source.options.ref, timeoutMs: ctx.limits.networkTimeoutMs });
      commit = result.commit;
    });
    return { revision: commit, changed: true, warnings: [] };
  },
  async update(source, ctx) {
    if (!fs.existsSync(path.join(source.location, '.git'))) return this.fetch(source, ctx);
    const result = await updateRepository(source.location, { ref: source.options.ref, timeoutMs: ctx.limits.networkTimeoutMs });
    return { revision: result.commit, changed: result.changed, warnings: [] };
  },
  upstream: (source) => (p) => gitBlobUrl(source.origin, source.revision, prefixed(source.options.subdir, p)),
};

export const localProvider: SourceProvider = {
  type: 'local',
  ownsFiles: false,
  locationFor: (_id, origin) => origin,
  async fetch(source) {
    if (!fs.existsSync(source.location) || !fs.statSync(source.location).isDirectory()) {
      throw new MotifError('NOT_FOUND', `Local directory not found: ${source.location}`);
    }
    return { revision: null, changed: true, warnings: [] };
  },
  async update(source, ctx) {
    return this.fetch(source, ctx);
  },
  upstream: () => () => undefined,
};

export const registryProvider: SourceProvider = {
  type: 'registry',
  ownsFiles: true,
  locationFor: (id, _origin, ctx) => path.join(ctx.sourcesDir, id),
  async fetch(source, ctx) {
    let outcome: FetchOutcome = { revision: null, changed: true, warnings: [] };
    await replaceDirectory(source.location, async (tmp) => {
      const result = await fetchRegistry(source.origin, tmp, ctx.limits, source.location);
      const warnings: string[] = [];
      if (result.failed.length > 0) warnings.push(`${result.failed.length} registry items could not be downloaded: ${result.failed.slice(0, 10).join(', ')}${result.failed.length > 10 ? ', …' : ''}`);
      if (result.kept.length > 0) warnings.push(`${result.kept.length} registry items could not be downloaded, so their previous copy stays: ${result.kept.slice(0, 10).join(', ')}${result.kept.length > 10 ? ', …' : ''}`);
      if (result.skipped.length > 0) warnings.push(`${result.skipped.length} registry items skipped (unsafe names or over the item limit): ${result.skipped.slice(0, 10).map((n) => JSON.stringify(n)).join(', ')}`);
      outcome = { revision: result.revision, changed: result.revision !== source.revision, warnings, reportedName: result.name };
    });
    return outcome;
  },
  async update(source, ctx) {
    return this.fetch(source, ctx);
  },
  upstream: (source) => (p) => registryDocumentUrl(source.origin, p),
};

const PROVIDERS: Record<SourceType, SourceProvider> = {
  git: gitProvider,
  local: localProvider,
  registry: registryProvider,
};

export function providerFor(type: SourceType): SourceProvider {
  return PROVIDERS[type];
}
