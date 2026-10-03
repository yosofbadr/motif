import { createHash } from 'node:crypto';
import { slugify } from '../../shared/text.js';
import type { ComponentRecord, DetectionMethod } from '../../shared/types.js';

const METHOD_RANK: Record<DetectionMethod, number> = {
  adapter: 0,
  registry: 0,
  'registry-item': 0,
  'meta-json': 1,
  convention: 2,
};

/** Path segments that never help tell two components apart. */
const GENERIC_SEGMENTS = new Set([
  'src', 'lib', 'app', 'apps', 'packages', 'package', 'components', 'component', 'ui', 'registry', 'index',
  'primitives', 'default', 'new-york', 'core', 'public', 'r', 'content', 'docs',
]);

/** Order used when two records want the same ID: the strongest evidence gets the short form. */
export function idPriority(a: ComponentRecord, b: ComponentRecord): number {
  return (
    METHOD_RANK[a.detection.method] - METHOD_RANK[b.detection.method] ||
    b.detection.confidence - a.detection.confidence ||
    (a.files[0]?.path.split('/').length ?? 99) - (b.files[0]?.path.split('/').length ?? 99) ||
    a.key.localeCompare(b.key)
  );
}

function qualifierSegments(record: ComponentRecord): string[] {
  const fromKey = record.key.replace(/^[a-z-]+:/, '').replace(/\.[a-z]+$/i, '').split(/[:/]/);
  const fromFile = (record.files[0]?.path ?? '').split('/').slice(0, -1);
  const segments: string[] = [];
  for (const raw of [...fromKey.reverse(), ...fromFile.reverse()]) {
    const segment = slugify(raw);
    if (!segment || segment === record.slug || GENERIC_SEGMENTS.has(segment) || segments.includes(segment)) continue;
    segments.push(segment);
  }
  return segments;
}

/**
 * Assign IDs of the form `<sourceId>/<slug>`. IDs already assigned to a
 * natural key are reused, so an ID keeps pointing at the same component
 * across reindexing. A new record whose slug is taken gets a qualifier from
 * its path (`animate-ui/vue-sidebar`), then a short hash as the last resort.
 * Assigned IDs are never handed to a different key.
 */
export function assignIds(sourceId: string, records: ComponentRecord[], existing: Map<string, string>): Map<string, string> {
  const result = new Map<string, string>();
  const taken = new Set(existing.values());
  for (const record of records) {
    const id = existing.get(record.key);
    if (id) result.set(record.key, id);
  }
  const pending = records.filter((record) => !result.has(record.key)).sort(idPriority);
  for (const record of pending) {
    const slug = record.slug || 'component';
    const options = [`${sourceId}/${slug}`, ...qualifierSegments(record).slice(0, 4).map((q) => `${sourceId}/${q}-${slug}`)];
    let id = options.find((option) => !taken.has(option));
    if (!id) id = `${sourceId}/${slug}-${createHash('sha1').update(record.key).digest('hex').slice(0, 6)}`;
    taken.add(id);
    result.set(record.key, id);
  }
  return result;
}
