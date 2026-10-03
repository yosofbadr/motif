import { describe, expect, test } from 'vitest';
import { parseJsonc, removeMember, setMember } from '../../src/shared/jsonc.js';

const COMMENTED = `{
  // my servers
  "mcpServers": {
    "other": { "command": "x", "args": ["// not a comment", "a,}"] }, // keep
  },
  "theme": "dark" /* also keep */
}
`;

describe('parseJsonc', () => {
  test('reads comments, trailing commas and strings that look like them', () => {
    expect(parseJsonc(COMMENTED)).toEqual({ mcpServers: { other: { command: 'x', args: ['// not a comment', 'a,}'] } }, theme: 'dark' });
    expect(parseJsonc('\uFEFF[1, /* a */ 2,]')).toEqual([1, 2]);
    expect(parseJsonc('{"a":"\\"//"}')).toEqual({ a: '"//' });
  });

  test('rejects broken text', () => {
    for (const text of ['', '{', '{"a": 1', '{"a" 1}', '{"a": tru/**/e}', '{} x', '[1,,2]']) expect(() => parseJsonc(text)).toThrow();
  });
});

describe('setMember', () => {
  test('adds a member and keeps comments', () => {
    const out = setMember(COMMENTED, ['mcpServers', 'motif'], { command: 'motif', args: ['mcp'] });
    expect(parseJsonc(out)).toEqual({ ...(parseJsonc(COMMENTED) as object), mcpServers: { other: { command: 'x', args: ['// not a comment', 'a,}'] }, motif: { command: 'motif', args: ['mcp'] } } });
    for (const comment of ['// my servers', '// keep', '/* also keep */']) expect(out).toContain(comment);
  });

  test('replaces a value in place', () => {
    expect(setMember('{"a": {"b": 1}, "c": 2}', ['a', 'b'], 3)).toBe('{"a": {"b": 3}, "c": 2}');
  });

  test('creates missing objects, and strict JSON stays strict', () => {
    expect(setMember('{}\n', ['a', 'b'], 1)).toBe('{\n  "a": {\n    "b": 1\n  }\n}\n');
    expect(JSON.parse(setMember('{\n    "x": 1\n}', ['a'], [1]))).toEqual({ x: 1, a: [1] });
    expect(setMember('{\n    "x": 1\n}', ['a'], true)).toBe('{\n    "x": 1,\n    "a": true\n}');
  });

  test('refuses to write through something that is not an object', () => {
    expect(() => setMember('{"a": []}', ['a', 'b'], 1)).toThrow(/not an object/);
  });
});

describe('removeMember', () => {
  test('undoes setMember byte for byte', () => {
    for (const text of ['{\n  "a": {\n    "x": 1\n  }\n}\n', '{\n  "a": {}\n}\n', '{\n\t"a": {\n\t\t"x": [1, 2],\n\t\t"y": "z"\n\t}\n}']) {
      expect(removeMember(setMember(text, ['a', 'motif'], { command: 'm' }), ['a', 'motif'])).toBe(text);
    }
  });

  test('removes the first, middle and last member', () => {
    const text = '{\n  "a": 1,\n  "b": 2, // two\n  "c": 3\n}';
    expect(JSON.parse(removeMember(text, ['a']).replace('// two', ''))).toEqual({ b: 2, c: 3 });
    expect(JSON.parse(removeMember(text, ['b']).replace('// two', ''))).toEqual({ a: 1, c: 3 });
    const last = removeMember(text, ['c']);
    expect(last).toContain('// two');
    expect(JSON.parse(last.replace('// two', ''))).toEqual({ a: 1, b: 2 });
    expect(JSON.parse(removeMember('{"a":1,"b":2}', ['b']))).toEqual({ a: 1 });
    expect(JSON.parse(removeMember('{"a":1,"b":2}', ['a']))).toEqual({ b: 2 });
  });

  test('leaves text without the member alone', () => {
    expect(removeMember(COMMENTED, ['mcpServers', 'motif'])).toBe(COMMENTED);
    expect(removeMember(COMMENTED, ['nope', 'motif'])).toBe(COMMENTED);
  });
});
