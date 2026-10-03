import { expect, test } from 'vitest';
import { displayName } from '../src/shared/text.js';

test.each([
  ['animated-list', 'Animated List'],
  ['ai-blob-warp', 'AI Blob Warp'],
  ['apple-iphone-17-pro', 'Apple iPhone 17 Pro'],
  ['3d_card', '3D Card'],
  ['github', 'GitHub'],
  // The library's own capitals win.
  ['BlurText', 'BlurText'],
  ['Ai input', 'Ai input'],
])('%s is shown as %s', (raw, shown) => {
  expect(displayName(raw)).toBe(shown);
});
