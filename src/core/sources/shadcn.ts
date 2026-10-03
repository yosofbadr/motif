import fs from 'node:fs';
import path from 'node:path';
import { parseRegistryItem, registryRefName, type RegistryItem } from '../analysis/registry.js';
import type { Limits } from '../config.js';

/** Inside a downloaded registry. The indexer skips it: these are parts, not components of that library. */
export const SHADCN_ITEMS_DIR = '.shadcn';

const BASE = 'https://ui.shadcn.com/r/styles/new-york-v4/';
const MAX_ITEMS = 80;
/** `@/components/ui/button`, the way registry code imports shadcn/ui. */
const UI_IMPORT = /["']@\/(?:[\w-]+\/)*ui\/([a-z][a-z-]*)["']/g;

/**
 * Registry items build on shadcn/ui parts such as `button` that they name but
 * do not carry. This downloads the ones `items` need, so the items can run.
 * A part that fails to download costs only the previews that use it.
 */
export async function fetchShadcnItems(items: RegistryItem[], dest: string, limits: Limits, fetchText: (url: string, limits: Limits) => Promise<string>): Promise<void> {
  const own = new Set(items.map((item) => item.name));
  const queue: string[] = [];
  const seen = new Set<string>();
  const need = (item: RegistryItem) => {
    const named = (item.registryDependencies ?? []).filter((ref) => !ref.includes('/') || ref.startsWith('@shadcn/')).map(registryRefName);
    const imported = (item.files ?? []).flatMap((file) => [...(file.content ?? '').matchAll(UI_IMPORT)].map((match) => match[1]!));
    for (const name of [...named, ...imported]) {
      if (own.has(name) || seen.has(name) || seen.size >= MAX_ITEMS || !/^[a-z][a-z0-9-]*$/.test(name)) continue;
      seen.add(name);
      queue.push(name);
    }
  };
  items.forEach(need);
  if (!queue.length) return;

  const folder = path.join(dest, SHADCN_ITEMS_DIR);
  fs.mkdirSync(folder, { recursive: true });
  while (queue.length) {
    await Promise.all(
      queue.splice(0, 8).map(async (name) => {
        try {
          const text = await fetchText(`${BASE}${name}.json`, limits);
          const item = parseRegistryItem(JSON.parse(text));
          if (item?.name !== name) return;
          fs.writeFileSync(path.join(folder, `${name}.json`), text);
          need(item);
        } catch {
          // Not a shadcn/ui part, or offline.
        }
      }),
    );
  }
}
