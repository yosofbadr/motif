import { describe, expect, test } from 'vitest';
import { compareVersions, majorOf } from '../../src/core/fit/versions.js';

describe('compareVersions', () => {
  test.each([
    ['^12.0.0', '12.23.1', 'same'],
    ['^12.0.0', '^11.2.0', 'older'],
    ['^18', '19.1.0', 'newer'],
    ['^18 || ^19', '19.1.0', 'same'],
    ['>=18', '19.0.0', 'same'],
    ['>=16.8 <19', '19.0.0', 'newer'],
    ['>= 18', '^17.0.2', 'older'],
    ['^0.4.0', '0.5.1', 'newer'],
    ['^0.4.0', '0.4.9', 'same'],
    ['3.x', '3.4.17', 'same'],
    ['19.0.0-rc.1', '19.0.0', 'same'],
    ['<=17', '18.0.0', 'newer'],
  ])('wants %s, has %s: %s', (wanted, have, expected) => {
    expect(compareVersions(wanted, have)).toBe(expected);
  });

  test('says unknown instead of guessing', () => {
    for (const range of ['*', 'latest', 'workspace:*', 'catalog:', 'npm:motion@12', 'github:a/b', '', null, undefined, `^1${' '.repeat(200)}`]) expect(compareVersions(range, '1.0.0')).toBe('unknown');
  });

  test('majorOf', () => {
    expect([majorOf('^4.3.5'), majorOf('3.x || 4'), majorOf('^0.5'), majorOf('next'), majorOf(null)]).toEqual([4, 3, 0, null, null]);
  });
});
