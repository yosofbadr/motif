import { describe, expect, test } from 'vitest';
import { containsAll, parseQuery, stemTokens } from '../../src/core/search/query.js';

describe('query parsing', () => {
  test('drops stopwords and filler', () => {
    const q = parseQuery('I need a component for an animated sidebar please');
    expect(q.concepts.map((c) => c.term)).toEqual(['animated', 'sidebar']);
  });

  test('keeps known phrases together', () => {
    const q = parseQuery('command palette with fuzzy search');
    expect(q.concepts[0]!.term).toBe('command palette');
    expect(q.concepts[0]!.related).toContain('cmdk');
  });

  test('adds related words from the vocabulary', () => {
    const q = parseQuery('collapsible');
    expect(q.concepts[0]!.related.length).toBeGreaterThan(0);
  });

  test('builds a safe FTS expression from hostile input', () => {
    const q = parseQuery('" OR 1=1; DROP TABLE components; -- NEAR(');
    const match = q.match ?? '';
    for (const part of match.split(' OR ')) expect(part).toMatch(/^"[^"]*"$/);
  });

  test('only stopwords gives an empty match', () => {
    expect(parseQuery('the a an of').match).toBeFalsy();
  });

  test('flags icon and sound intent', () => {
    expect(parseQuery('arrow icon').wantsIcons).toBe(true);
    expect(parseQuery('click sound').wantsSounds).toBe(true);
    expect(parseQuery('button').wantsIcons).toBe(false);
  });

  test('stemmed phrase matching', () => {
    const tokens = stemTokens('Animated collapsing sidebars');
    expect(containsAll(tokens, stemTokens('sidebar'))).toBe(true);
    expect(containsAll(tokens, stemTokens('collapse'))).toBe(true);
    expect(containsAll(tokens, stemTokens('modal'))).toBe(false);
  });
});
