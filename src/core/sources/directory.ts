import { MotifError } from '../../shared/errors.js';
import { slugify } from '../../shared/text.js';
import { CATALOG } from '../catalog.js';
import type { Limits } from '../config.js';
import { validateRemoteUrl } from './origin.js';
import { fetchText } from './registry-remote.js';

/**
 * shadcn's public registry directory: names such as `@cult-ui`, each with the
 * URL pattern of its items. Motif downloads the whole list when you add a name
 * or search it in the app, so it never sends what you typed.
 */

export const DIRECTORY_URL = 'https://ui.shadcn.com/r/registries.json';

const NAMESPACE = /^@([a-zA-Z0-9][\w-]{0,99})(\/.*)?$/;

export interface DirectoryMatch {
  /** What to give `addSource`. */
  origin: string;
  type: 'git' | 'registry';
  /** Source id for a registry. A catalog library keeps its own. */
  id?: string;
  detectedBy: string;
  warnings: string[];
}

export interface DirectoryLibrary {
  /** `@cult-ui`, which `motif add` accepts. */
  name: string;
  description: string;
  website: string | null;
  components: number | null;
  /** Where its index is, which is the origin of an added source. */
  origin: string;
}

interface Entry {
  name: string;
  url: string;
  homepage?: unknown;
  description?: unknown;
  health?: { status?: unknown; hidden?: unknown };
  ranking?: { score?: unknown; itemCount?: unknown };
}

export const isNamespace = (input: string): boolean => NAMESPACE.test(input.trim());

const hostOf = (url: unknown): string | null => {
  try {
    return new URL(String(url)).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};

function parseDirectory(text: string, url: string): Entry[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  if (!Array.isArray(value)) throw new MotifError('NETWORK', `${url} is not a registry directory.`);
  return value.filter((e): e is Entry => Boolean(e) && typeof e === 'object' && typeof (e as Entry).name === 'string' && typeof (e as Entry).url === 'string');
}

/** `https://x.dev/r/{name}.json` -> `https://x.dev/r/registry.json`, the index beside the items. */
function indexUrl(entry: Entry): string {
  const match = /^([^{}?#]+\/)\{name\}(?:\.json)?$/.exec(entry.url);
  if (!match) throw new MotifError('INVALID_SOURCE', `${entry.name} does not serve its items in a form motif can list.`, { hint: 'Add the library by its Git repository instead.' });
  return validateRemoteUrl(`${match[1]}registry.json`, 'registry').href;
}

function inCatalog(entry: Entry): (typeof CATALOG)[number] | undefined {
  const hosts = [hostOf(entry.homepage), hostOf(entry.url)];
  return CATALOG.find((c) => hosts.includes(hostOf(c.website)) && hostOf(c.website) !== 'github.com');
}

const LIST_LIFETIME_MS = 60 * 60 * 1000;
let lastList: { url: string; at: number; libraries: DirectoryLibrary[] } | null = null;

/** The libraries motif can add by name, best ranked first, without those already in its catalog. */
export async function listDirectory(limits: Limits, url: string = DIRECTORY_URL): Promise<DirectoryLibrary[]> {
  if (lastList?.url === url && Date.now() - lastList.at < LIST_LIFETIME_MS) return lastList.libraries;
  const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  const libraries = parseDirectory(await fetchText(url, limits), url)
    .filter((e) => isNamespace(e.name) && !e.name.includes('/') && e.health?.hidden !== true && e.health?.status !== 'unavailable' && !inCatalog(e))
    .sort((a, b) => (number(b.ranking?.score) ?? 0) - (number(a.ranking?.score) ?? 0))
    .flatMap((e): DirectoryLibrary[] => {
      try {
        const website = typeof e.homepage === 'string' && /^https?:\/\//.test(e.homepage) ? e.homepage : null;
        const description = typeof e.description === 'string' ? e.description.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
        return [{ name: e.name, description, website, components: number(e.ranking?.itemCount), origin: indexUrl(e) }];
      } catch {
        return [];
      }
    });
  lastList = { url, at: Date.now(), libraries };
  return libraries;
}

/**
 * Find a namespace in the directory. A library in motif's catalog resolves to
 * its Git repository, which also has the licence, docs and every variant;
 * `registryOnly` turns that off.
 */
export async function resolveNamespace(input: string, limits: Limits, options: { registryOnly?: boolean; url?: string } = {}): Promise<DirectoryMatch> {
  const [, name = '', item] = NAMESPACE.exec(input.trim()) ?? [];
  if (item) throw new MotifError('USAGE', `Motif indexes whole libraries, not single items such as "${input}".`, { hint: `Run \`motif add @${name}\`, then \`motif search\`.` });
  const url = options.url ?? DIRECTORY_URL;
  const entries = parseDirectory(await fetchText(url, limits), url);
  const entry = entries.find((e) => e.name.toLowerCase() === `@${name.toLowerCase()}`);
  if (!entry) {
    const close = entries.map((e) => e.name).filter((n) => /^@[\w-]+$/.test(n) && n.toLowerCase().replace(/[-_]/g, '').includes(name.toLowerCase().replace(/[-_]/g, '')));
    throw new MotifError('NOT_FOUND', `@${name} is not in the shadcn registry directory.`, { hint: close.length ? `Did you mean ${close.slice(0, 5).join(', ')}?` : 'Add it by its registry.json URL or its Git repository.' });
  }

  const known = options.registryOnly ? undefined : inCatalog(entry);
  if (known) return { origin: known.repository, type: 'git', detectedBy: `@${name}, the Git repository of ${known.name} from the catalog`, warnings: [] };

  const { status, hidden } = entry.health ?? {};
  const unwell = hidden === true || (typeof status === 'string' && /^(?:unavailable|degraded)$/.test(status));
  return {
    origin: indexUrl(entry),
    type: 'registry',
    id: slugify(name) || undefined,
    detectedBy: `@${name} in the shadcn registry directory`,
    warnings: unwell ? [`The directory reports @${name} as ${typeof status === 'string' && /^\w+$/.test(status) ? status : 'unhealthy'}, so some items may be missing.`] : [],
  };
}
