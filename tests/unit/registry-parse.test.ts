import { describe, expect, test } from 'vitest';
import { parseDependency, parseRegistryIndex, parseRegistryItem, registryRefName } from '../../src/core/analysis/registry.js';

describe('registry parsing', () => {
  test('parses a valid index', () => {
    const index = parseRegistryIndex({ name: 'x', items: [{ name: 'button', type: 'registry:ui', files: [{ path: 'ui/button.tsx', type: 'registry:ui' }] }] });
    expect(index?.items).toHaveLength(1);
    expect(index?.name).toBe('x');
  });

  test.each([null, 42, 'string', [], {}, { items: 'nope' }, { items: [1, 2, null] }])('rejects malformed index %j', (value) => {
    expect(parseRegistryIndex(value)).toBeNull();
  });

  test('skips malformed items but keeps valid ones', () => {
    const index = parseRegistryIndex({ items: [{ name: 42 }, { name: 'ok', files: [] }, 'x'] });
    expect(index?.items.map((i) => i.name)).toEqual(['ok']);
  });

  test('ignores non-string fields inside items', () => {
    const item = parseRegistryItem({ name: 'a', description: { evil: true }, dependencies: ['motion', 7], files: [{ path: 5 }, { path: 'a.tsx' }] });
    expect(item?.description).toBeUndefined();
    expect(item?.dependencies).toEqual(['motion']);
    expect(item?.files?.map((f) => f.path)).toEqual(['a.tsx']);
  });

  test('paths from the registry root, and files that name only an install target', () => {
    const item = parseRegistryItem({ name: 'a', files: [{ path: '/components/a.tsx' }, { target: 'components/b.tsx', content: '' }] });
    expect(item?.files?.map((f) => f.path)).toEqual(['components/a.tsx', 'components/b.tsx']);
  });

  test('dependency specs and registry refs', () => {
    expect(parseDependency('motion@^12.0.0')).toEqual({ name: 'motion', version: '^12.0.0' });
    expect(parseDependency('@radix-ui/react-slot')).toEqual({ name: '@radix-ui/react-slot' });
    expect(parseDependency('@radix-ui/react-slot@1.0.0')).toEqual({ name: '@radix-ui/react-slot', version: '1.0.0' });
    expect(registryRefName('@magicui/marquee')).toBe('marquee');
    expect(registryRefName('https://x.dev/r/marquee.json?v=1')).toBe('marquee');
  });
});
