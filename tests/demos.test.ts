import { afterEach, describe, expect, test } from 'vitest';
import { expandTemplate, kebab, presetRules, validateDemoUrl } from '../src/core/demos.js';
import type { StoredComponent } from '../src/shared/types.js';
import { cli } from './helpers/cli.js';
import { cleanupTempDirs, localReactProject, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

const record = (path: string, name = 'TiltedCard', slug = 'tilted-card') =>
  ({ slug, name, files: [{ path, role: 'source' }] }) as unknown as Pick<StoredComponent, 'slug' | 'name' | 'files'>;

describe('demo URL templates', () => {
  test('placeholders take the slug, the name and path segments in kebab case', () => {
    expect(kebab('TextAnimations')).toBe('text-animations');
    expect(kebab('SVGIcon')).toBe('svg-icon');
    const tilted = record('src/ts-tailwind/Components/TiltedCard/TiltedCard.tsx');
    expect(expandTemplate('https://x.dev/{path:-3}/{slug}', tilted)).toBe('https://x.dev/components/tilted-card');
    expect(expandTemplate('https://x.dev/{path:2}/{path:-1}/{name}', tilted)).toBe('https://x.dev/ts-tailwind/tilted-card/tilted-card');
    expect(expandTemplate('https://x.dev/{path:-9}', tilted)).toBeNull();
    expect(expandTemplate('https://x.dev/{slug}', record('a.tsx', 'A', 'a b?c'))).toBe('https://x.dev/a%20b%3Fc');
    expect(() => expandTemplate('https://x.dev/{id}', tilted)).toThrow(/Unknown placeholder/);
  });

  test('only https, or http on this machine, without credentials', () => {
    expect(validateDemoUrl('https://magicui.design/docs/components/ripple')).toBe('https://magicui.design/docs/components/ripple');
    expect(validateDemoUrl('http://127.0.0.1:3000/x')).toBe('http://127.0.0.1:3000/x');
    expect(validateDemoUrl('http://localhost/x')).toBe('http://localhost/x');
    for (const bad of ['http://example.com/x', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@example.com/', 'not a url']) {
      expect(() => validateDemoUrl(bad), bad).toThrow();
    }
  });

  test('built-in rules are keyed by repository, whatever the URL form', () => {
    expect(presetRules({ origin: 'https://github.com/DavidHDev/react-bits' })).toHaveLength(1);
    expect(presetRules({ origin: 'https://github.com/DavidHDev/react-bits.git/' })).toHaveLength(1);
    expect(presetRules({ origin: 'https://github.com/someone/react-bits' })).toEqual([]);
    const [animate] = presetRules({ origin: 'https://github.com/imskyleen/animate-ui' });
    expect(expandTemplate(animate!.url, record('apps/v1/apps/www/registry/components/radix/sidebar/index.tsx', 'Sidebar', 'sidebar'))).toBe(
      'https://animate-ui.com/docs/components/radix/sidebar',
    );
  });
});

describe('demo pages', () => {
  test('a URL set for a component wins over rules; rules apply in order; removing the source removes its rules', async () => {
    const motif = openMotif();
    await motif.addSource(localReactProject(), { name: 'app' });
    const sidebar = motif.getComponent('app/sidebar');
    expect(motif.demoPage(sidebar)).toBeNull();
    expect(motif.search('sidebar').results[0]?.demoUrl).toBeNull();

    expect(() => motif.demos.addRule('app', { url: 'http://example.com/{slug}', match: null })).toThrow(/https/);
    expect(() => motif.demos.addRule('app', { url: 'https://x.dev/{nope}', match: null })).toThrow(/placeholder/);
    expect(() => motif.demos.addRule('nope', { url: 'https://x.dev/{slug}', match: null })).toThrow();

    motif.demos.addRule('app', { url: 'https://hooks.dev/{slug}', match: 'src/hooks/**' });
    motif.demos.addRule('app', { url: 'https://app.dev/{path:-2}/{name}', match: 'src/components/**' });
    expect(motif.demoPage(sidebar)).toEqual({ url: 'https://app.dev/components/sidebar', basis: 'rule' });
    expect(motif.search('sidebar').results.find((r) => r.id === 'app/sidebar')?.demoUrl).toBe('https://app.dev/components/sidebar');
    expect(motif.inspect('app/sidebar').demo?.url).toBe('https://app.dev/components/sidebar');

    motif.demos.setUrl('app/sidebar', 'https://app.dev/special/sidebar');
    expect(motif.demoPage(sidebar)).toEqual({ url: 'https://app.dev/special/sidebar', basis: 'component' });
    expect(() => motif.demos.setUrl('app/sidebar', 'file:///etc/passwd')).toThrow();
    expect(motif.demos.clearUrl('app/sidebar')).toBe(true);
    expect(motif.demoPage(sidebar)?.basis).toBe('rule');

    motif.demos.removeRule('app', 2);
    expect(motif.demoPage(sidebar)).toBeNull();
    expect(() => motif.demos.removeRule('app', 2)).toThrow(/no demo rule/);
    await motif.removeSource('app');
    expect(motif.demos.rules()).toEqual([]);
    motif.close();
  });

  test('a copy without a demo page borrows one from another copy', async () => {
    const motif = openMotif();
    const tooltip = `import { motion } from 'motion/react';\nexport function Tooltip() { return <motion.div role="tooltip" />; }\n`;
    const root = writeTree(tempDir('fixture-copies-'), {
      'package.json': JSON.stringify({ name: 'lib', dependencies: { react: '^19.0.0', motion: '^12.0.0' } }),
      'apps/www/tooltip.tsx': tooltip,
      'packages/ui/tooltip.tsx': tooltip,
    });
    await motif.addSource(root, { name: 'lib' });
    motif.demos.addRule('lib', { url: 'https://lib.dev/docs/{slug}', match: 'apps/www/*' });
    const [result] = motif.search('tooltip').results;
    expect(result?.copies).toHaveLength(1);
    expect(result?.demoUrl).toBe('https://lib.dev/docs/tooltip');
    for (const id of [result!.id, ...result!.copies]) expect(motif.demoPage(motif.getComponent(id))?.url).toBe('https://lib.dev/docs/tooltip');
    motif.close();
  });
});

describe('motif demo', () => {
  test('set, show, rules, add-rule, remove-rule, unset', async () => {
    const motif = openMotif();
    await motif.addSource(localReactProject(), { name: 'app' });
    const home = motif.paths.home;
    motif.close();

    const none = await cli(home, ['demo', 'app/sidebar']);
    expect(none.stdout).toContain('No demo page');
    const added = await cli(home, ['demo', 'add-rule', 'app', 'https://app.dev/{name}', '--match', 'src/components/*', '--json']);
    expect(added.json.data).toMatchObject({ position: 1, match: 'src/components/*' });
    expect((await cli(home, ['demo', 'show', 'app/sidebar', '--json'])).json.data.demo).toMatchObject({ url: 'https://app.dev/sidebar', basis: 'rule' });
    expect((await cli(home, ['demo', 'rules'])).stdout).toContain('1. https://app.dev/{name}');
    expect((await cli(home, ['demo', 'set', 'app/sidebar', 'http://example.com/x'])).code).toBe(2);
    expect((await cli(home, ['demo', 'set', 'app/sidebar', 'https://app.dev/s', '--json'])).json.data.demo.basis).toBe('component');
    expect((await cli(home, ['inspect', 'app/sidebar', '--json'])).json.data.demoUrl).toBe('https://app.dev/s');
    expect((await cli(home, ['inspect', 'app/sidebar'])).stdout).toContain('set for this component');
    expect((await cli(home, ['demo', 'unset', 'app/sidebar', '--json'])).json.data.removed).toBe(true);
    expect((await cli(home, ['demo', 'remove-rule', 'app', '1', '--json'])).json.ok).toBe(true);
    expect((await cli(home, ['demo', 'remove-rule', 'app', '1'])).code).toBe(3);
  });
});
