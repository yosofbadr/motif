/** Convert a name such as `AnimatedList`, `animated_list` or `Animated List` to `animated-list`. */
export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Words that are not written with one leading capital. */
const SPELLINGS = new Map(
  [
    'AI', 'API', 'ASCII', 'BG', 'CLI', 'CRT', 'CSS', 'CTA', 'FAQ', 'GIF', 'GPU', 'HTML', 'JSON', 'KBD', 'LED', 'OTP', 'PDF',
    'QR', 'RGB', 'SVG', 'UI', 'URL', 'XDR', '2D', '3D', 'GitHub', 'iOS', 'iPad', 'iPhone', 'macOS', 'OpenAI', 'WebGL', 'YouTube',
  ].map((word) => [word.toLowerCase(), word]),
);

/**
 * A name fit to show, from a library's own words. One line, no control
 * characters, and `animated-list` reads `Animated List`,
 * `ai-input` reads `AI Input`. Names that already
 * have capitals or spaces stay as the library wrote them.
 */
export function displayName(raw: string): string {
  const name = truncate(collapseWhitespace(raw.replace(/\p{C}/gu, ' ')), 100);
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(name)) return name;
  return name
    .split(/[-_]/)
    .map((part) => SPELLINGS.get(part) ?? part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Split identifiers and prose into lowercase word tokens. `useSlidingTabs` -> `use sliding tabs`. */
export function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function uniq<T>(items: Iterable<T>): T[] {
  return [...new Set(items)];
}

export function sortedUniq(items: Iterable<string>): string[] {
  return uniq(items).sort((a, b) => a.localeCompare(b));
}
