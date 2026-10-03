/**
 * The pattern Motif draws for a component: a Truchet tiling seeded by its id.
 * The app, the gallery and the Raycast extension draw the same one, so the
 * numbers here must not change alone. See src/gallery/web/pattern.js.
 */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

/** Which way each cell turns, row by row. */
export function flips(id, cells = 40) {
  let x = fnv1a(id) || 1;
  return Array.from({ length: cells }, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 16) & 1;
  });
}

/** One path for the whole tiling. A cell is two units wide, which keeps the numbers whole. */
export const patternPath = (id, columns = 8, rows = 5) =>
  flips(id, columns * rows)
    .map((flip, i) => {
      const x = (i % columns) * 2;
      const y = Math.floor(i / columns) * 2;
      return flip ? `M${x + 1} ${y}a1 1 0 0 0 1 1M${x} ${y + 1}a1 1 0 0 1 1 1` : `M${x + 1} ${y}a1 1 0 0 1-1 1M${x + 2} ${y + 1}a1 1 0 0 0-1 1`;
    })
    .join('');
