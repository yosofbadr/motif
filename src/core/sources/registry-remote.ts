import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MotifError } from '../../shared/errors.js';
import type { Limits } from '../config.js';
import { parseRegistryIndex, parseRegistryItem } from '../analysis/registry.js';
import { isLoopback, validateRemoteUrl } from './origin.js';
import { fetchShadcnItems } from './shadcn.js';

/**
 * Downloads a shadcn-compatible registry: the `registry.json` index and one
 * `<name>.json` item document per entry, written side by side into the
 * source directory. Nothing in the downloaded JSON is executed. Item names
 * become file names only when they pass a strict pattern.
 */

const SAFE_ITEM_NAME = /^[a-zA-Z0-9][\w.@-]{0,127}$/;
const CONCURRENCY = 6;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'motif-index (local component indexer)';

export interface RegistryFetchResult {
  name: string | null;
  itemCount: number;
  fetched: number;
  failed: string[];
  /** Items that failed this time and keep the document of the previous download. */
  kept: string[];
  skipped: string[];
  /** sha1 over every downloaded document. */
  revision: string;
}

/**
 * Follows redirects one at a time, because each address is checked before it is
 * requested. A public registry must not send motif to a service on this machine.
 */
async function request(first: URL, timeoutMs: number): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = first;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
      redirect: 'manual',
      credentials: 'omit',
      signal,
    });
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!location) return response;
    await response.body?.cancel();
    const next = validateRemoteUrl(new URL(location, url).href, 'registry');
    if (isLoopback(next) && !isLoopback(first)) throw new Error(`it redirects to ${next.host}, which is this computer`);
    url = next;
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects`);
}

export async function fetchText(rawUrl: string, limits: Pick<Limits, 'maxRegistryBytes' | 'networkTimeoutMs'>): Promise<string> {
  const url = validateRemoteUrl(rawUrl, 'registry');
  let response: Response;
  try {
    response = await request(url, limits.networkTimeoutMs);
  } catch (error) {
    throw new MotifError('NETWORK', `Request failed for ${url.href}: ${(error as Error).message}`, { cause: error });
  }
  if (!response.ok) {
    throw new MotifError('NETWORK', `HTTP ${response.status} for ${url.href}`, {
      hint: response.status === 401 || response.status === 403 ? 'The registry requires authentication. Motif does not bypass access controls.' : undefined,
    });
  }
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > limits.maxRegistryBytes) {
    throw new MotifError('NETWORK', `${url.href} is larger than the ${limits.maxRegistryBytes} byte limit.`);
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limits.maxRegistryBytes) {
      await reader.cancel();
      throw new MotifError('NETWORK', `${url.href} is larger than the ${limits.maxRegistryBytes} byte limit.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string, url: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new MotifError('INVALID_SOURCE', `${url} is not valid JSON.`);
  }
}

/** `previous` is the folder of the last download, which stands in for items that fail this time. */
export async function fetchRegistry(indexUrl: string, dest: string, limits: Limits, previous?: string): Promise<RegistryFetchResult> {
  const indexText = await fetchText(indexUrl, limits);
  const index = parseRegistryIndex(parseJson(indexText, indexUrl));
  if (!index) {
    throw new MotifError('INVALID_SOURCE', `${indexUrl} is not a shadcn registry index (expected an "items" array).`);
  }
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'registry.json'), indexText);

  const hash = createHash('sha1').update(indexText);
  const skipped: string[] = [];
  const failed: string[] = [];
  const kept: string[] = [];
  const names: string[] = [];
  for (const item of index.items.slice(0, limits.maxRegistryItems)) {
    if (SAFE_ITEM_NAME.test(item.name) && item.name !== 'registry') names.push(item.name);
    else skipped.push(item.name);
  }
  if (index.items.length > limits.maxRegistryItems) skipped.push(`${index.items.length - limits.maxRegistryItems} items over the limit`);

  const base = new URL('.', indexUrl);
  const documents = new Map<string, string>();
  let cursor = 0;
  const worker = async () => {
    while (cursor < names.length) {
      const name = names[cursor++]!;
      const itemUrl = new URL(`${encodeURIComponent(name)}.json`, base).href;
      try {
        const text = await fetchText(itemUrl, limits);
        const item = parseRegistryItem(parseJson(text, itemUrl));
        if (item?.name !== name) throw new MotifError('INVALID_SOURCE', `${itemUrl} describes another item.`);
        documents.set(name, text);
      } catch {
        const old = previous && readDocument(path.join(previous, `${name}.json`));
        if (old) {
          documents.set(name, old);
          kept.push(name);
        } else {
          failed.push(name);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, names.length) }, worker));

  for (const name of [...documents.keys()].sort()) {
    const text = documents.get(name)!;
    hash.update(name).update(text);
    // The name passed SAFE_ITEM_NAME, so the joined path stays inside dest.
    fs.writeFileSync(path.join(dest, `${name}.json`), text);
  }
  if (!isLoopback(new URL(indexUrl))) {
    const items = [...documents.values()].flatMap((text) => parseRegistryItem(JSON.parse(text)) ?? []);
    await fetchShadcnItems(items, dest, limits, fetchText);
  }
  return {
    name: index.name,
    itemCount: index.items.length,
    fetched: documents.size - kept.length,
    failed: failed.sort(),
    kept: kept.sort(),
    skipped,
    revision: hash.digest('hex').slice(0, 16),
  };
}

function readDocument(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Public URL of a downloaded registry document. */
export function registryDocumentUrl(indexUrl: string, filePath: string): string | undefined {
  if (!/^[\w.@-]+\.json$/.test(filePath)) return undefined;
  try {
    return new URL(filePath === 'registry.json' ? indexUrl : filePath, new URL('.', indexUrl)).href;
  } catch {
    return undefined;
  }
}
