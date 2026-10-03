/**
 * Each library has one colour, named after a natural dye, so it looks the
 * same in the gallery, the macOS app and Raycast. The order is part of the
 * contract between them: libraries outside the catalog pick by hash. The hex
 * values live with whoever draws them (`gallery/web/style.css` here).
 */
export const DYES = ['indigo', 'madder', 'weld', 'verdigris', 'orchil', 'walnut', 'woad', 'lichen'] as const;

export type Dye = (typeof DYES)[number];

/** 32-bit FNV-1a over the UTF-8 bytes. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash;
}

export function hashedDye(sourceId: string): Dye {
  return DYES[fnv1a(sourceId) % DYES.length]!;
}
