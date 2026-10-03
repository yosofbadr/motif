import type { ComponentRecord } from '../../shared/types.js';
import type { SearchDocument } from '../storage/store.js';

/** `AnimatedContent` -> `Animated Content`, `useScrollY` -> `use Scroll Y`. */
export function splitIdentifier(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_\-./@]+/g, ' ')
    .trim();
}

function joinUnique(values: Iterable<string>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out.join(' ');
}

/**
 * Project a component record into the FTS5 columns. Column weights are set at
 * query time (see search/engine.ts), so this only decides which text goes
 * where. Identifiers are split so `AnimatedList` matches "animated list".
 */
export function buildSearchDocument(record: ComponentRecord): SearchDocument {
  const exportNames = record.api.exports.filter((e) => e.kind === 'component' || e.kind === 'hook').map((e) => e.name);
  const propNames = record.api.props.flatMap((group) => group.props.map((p) => p.name));
  return {
    name: joinUnique([record.name, splitIdentifier(record.name), record.title, splitIdentifier(record.title), record.slug.replaceAll('-', ' ')]),
    keywords: joinUnique([...record.keywords, ...exportNames.map(splitIdentifier)]),
    description: joinUnique([record.description ?? '', ...record.docs.map((d) => d.description ?? '')]),
    tags: joinUnique([
      ...record.tags.map((t) => t.value.replaceAll('-', ' ')),
      ...(record.animation?.engines ?? []),
      ...record.styling,
      record.framework.value === 'unknown' ? '' : record.framework.value,
    ]),
    category: joinUnique([record.category?.value.replaceAll('-', ' ') ?? '']),
    dependencies: joinUnique([
      ...record.dependencies.runtime.map((d) => `${d.name} ${splitIdentifier(d.name)}`),
      ...record.dependencies.registry.map(splitIdentifier),
    ]),
    docs: joinUnique([...record.docs.map((d) => [d.title ?? '', ...d.headings].join(' ')), record.searchText]),
    path: joinUnique([...record.files.map((f) => splitIdentifier(f.label ?? f.path)), ...propNames.map(splitIdentifier)]),
  };
}
