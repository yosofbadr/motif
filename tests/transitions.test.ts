import { afterEach, expect, test } from 'vitest';
import { TRANSITIONS_DATA } from '../src/core/analysis/transitions.js';
import { cleanupTempDirs, openMotif, tempDir, writeTree } from './helpers/fixtures.js';

afterEach(cleanupTempDirs);

const react = (name: string) =>
  `import { useState } from "react";\nexport function ${name}() {\n  const [on, setOn] = useState(false);\n  return <button className="t-toggle" aria-pressed={on} onClick={() => setOn(!on)} />;\n}\n`;
const css = (cls: string) => `.${cls} { transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1); }\n@media (prefers-reduced-motion: reduce) { .${cls} { transition: none; } }\n`;

/** A transitions.dev-shaped repository: transitions as strings in one JSON file. */
function transitionsRepo(): string {
  return writeTree(tempDir('fixture-transitions-'), {
    'package.json': JSON.stringify({ name: 'transitions-dev', private: true }),
    [TRANSITIONS_DATA]: JSON.stringify([
      { slug: 'toggle', name: 'Toggle', sub: 'Thumb slides with a double bounce', pro: false, css: css('t-toggle'), react: react('Toggle') },
      { slug: 'shimmer-text', name: 'Shimmer text', sub: 'Masked gradient sweep across text', pro: false, css: css('t-shimmer'), react: '' },
      { slug: 'confetti-burst', name: 'Confetti burst', sub: 'Physics confetti', pro: true, css: '', react: '' },
      { slug: 'broken' },
      'not an entry',
    ]),
  });
}

test('transitions.dev entries become components with embedded React and CSS', async () => {
  const motif = openMotif();
  const added = await motif.addSource(transitionsRepo(), { name: 'transitions', clips: false });
  expect(added.index?.detectors['transitions-dev']).toBe(2);

  const names = motif.search('', {}, { allCopies: true }).results.map((r) => r.name).sort();
  expect(names).toEqual(['Shimmer text', 'Toggle']);

  const toggle = motif.inspect('transitions/toggle').component;
  expect(toggle.detection.method).toBe('adapter');
  expect(toggle.description).toBe('Thumb slides with a double bounce');
  expect(toggle.files.map((f) => [f.label, f.role])).toEqual([['toggle.tsx', 'source'], ['toggle.css', 'style']]);

  const source = motif.readSource('transitions/toggle');
  expect(source.files.map((f) => f.content)).toEqual([react('Toggle'), css('t-toggle')]);

  // A CSS-only entry still has its style file.
  expect(motif.readSource('transitions/shimmer-text').files.map((f) => f.label)).toEqual(['shimmer-text.css']);
  expect(motif.search('toggle').results[0]?.name).toBe('Toggle');
  motif.close();
});
