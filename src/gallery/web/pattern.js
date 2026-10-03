/**
 * The picture of a component that has none: a Truchet pattern seeded by its
 * id. The macOS app and the Raycast extension draw the same one from the same
 * numbers, so nothing here can change alone.
 */
export const COLUMNS = 8;
export const ROWS = 5;

/** FNV-1a, 32 bit, over the text's UTF-8 bytes. */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

/** Which way each cell turns, row by row, from an xorshift32 generator. */
export function flips(componentId) {
  let x = fnv1a(componentId) || 1;
  return Array.from({ length: COLUMNS * ROWS }, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 16) & 1;
  });
}

/** SVG path data: two quarter circles around opposite corners of each cell, which is one unit wide. */
export function patternPath(componentId) {
  return flips(componentId)
    .map((flip, i) => {
      const x = i % COLUMNS;
      const y = Math.floor(i / COLUMNS);
      return flip
        ? `M${x + 0.5} ${y}a.5 .5 0 0 0 .5 .5M${x} ${y + 0.5}a.5 .5 0 0 1 .5 .5`
        : `M${x + 0.5} ${y}a.5 .5 0 0 1-.5 .5M${x + 1} ${y + 0.5}a.5 .5 0 0 0-.5 .5`;
    })
    .join('');
}
