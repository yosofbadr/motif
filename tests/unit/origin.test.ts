import { afterEach, describe, expect, test } from 'vitest';
import { assertSafeRef, assertSafeSubdir, isValidSourceId, resolveOrigin, uniqueSourceId, validateRemoteUrl } from '../../src/core/sources/origin.js';
import { MotifError } from '../../src/shared/errors.js';
import { cleanupTempDirs, tempDir } from '../helpers/fixtures.js';

afterEach(cleanupTempDirs);

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return error instanceof MotifError ? error.code : 'OTHER';
  }
  return undefined;
}

describe('source type detection', () => {
  test('owner/repo shorthand is GitHub', () => {
    const spec = resolveOrigin('ibelick/motion-primitives', { cwd: tempDir() });
    expect(spec).toMatchObject({ type: 'git', origin: 'https://github.com/ibelick/motion-primitives', suggestedId: 'motion-primitives', detectedBy: 'owner/repo shorthand for GitHub' });
  });

  test('GitHub tree URLs give ref and subdir', () => {
    const spec = resolveOrigin('https://github.com/DavidHDev/react-bits/tree/main/src/content');
    expect(spec).toMatchObject({ type: 'git', ref: 'main', subdir: 'src/content', suggestedId: 'react-bits' });
  });

  test('scp-style git URLs become https', () => {
    expect(resolveOrigin('git@github.com:magicuidesign/magicui.git').origin).toBe('https://github.com/magicuidesign/magicui');
  });

  test('.json URLs are registries; the id comes from the host', () => {
    const spec = resolveOrigin('https://animate-ui.com/r/registry.json');
    expect(spec).toMatchObject({ type: 'registry', suggestedId: 'animate-ui' });
  });

  test('--type registry appends registry.json', () => {
    expect(resolveOrigin('https://ui.example.com/r', { type: 'registry' }).origin).toBe('https://ui.example.com/r/registry.json');
  });

  test('existing directories are local', () => {
    const dir = tempDir();
    expect(resolveOrigin(dir)).toMatchObject({ type: 'local', origin: dir });
  });

  test('missing local paths are rejected', () => {
    expect(code(() => resolveOrigin('./does-not-exist', { cwd: tempDir() }))).toBe('NOT_FOUND');
  });
});

describe('remote URL validation', () => {
  test.each([
    ['http://example.com/repo.git', 'git'],
    ['https://user:secret@github.com/a/b.git', 'git'],
    ['ftp://example.com/x', 'git'],
    ['file:///tmp/registry.json', 'registry'],
    ['ext::sh -c touch% /tmp/pwned', 'git'],
    ['javascript:alert(1)', 'registry'],
  ] as const)('rejects %s for %s', (url, purpose) => {
    expect(code(() => validateRemoteUrl(url, purpose))).toBe('INVALID_SOURCE');
  });

  test('allows https, loopback http and file:// git', () => {
    expect(validateRemoteUrl('https://github.com/a/b', 'git').protocol).toBe('https:');
    expect(validateRemoteUrl('http://127.0.0.1:8080/r/registry.json', 'registry').hostname).toBe('127.0.0.1');
    expect(validateRemoteUrl('file:///tmp/repo', 'git').protocol).toBe('file:');
  });
});

describe('identifiers and refs', () => {
  test('source ids', () => {
    expect(isValidSourceId('react-bits')).toBe(true);
    expect(isValidSourceId('a')).toBe(true);
    expect(isValidSourceId('-bad')).toBe(false);
    expect(isValidSourceId('Bad')).toBe(false);
    expect(isValidSourceId('../x')).toBe(false);
  });

  test('unique ids get a numeric suffix', () => {
    expect(uniqueSourceId('magicui', new Set(['magicui']))).toBe('magicui-2');
  });

  test('refs cannot be options or contain traversal', () => {
    expect(assertSafeRef('v1.2.0')).toBe('v1.2.0');
    expect(code(() => assertSafeRef('--upload-pack=touch /tmp/x'))).toBeDefined();
    expect(code(() => assertSafeRef('a..b'))).toBeDefined();
  });

  test('subdirs must stay inside the source', () => {
    expect(assertSafeSubdir('src/components')).toBe('src/components');
    expect(code(() => assertSafeSubdir('../outside'))).toBe('UNSAFE_PATH');
    expect(code(() => assertSafeSubdir('./../outside'))).toBe('UNSAFE_PATH');
    expect(assertSafeSubdir('./src/')).toBe('src');
    expect(code(() => assertSafeSubdir('/etc'))).toBeDefined();
  });
});
