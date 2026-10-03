/**
 * Compares version ranges by breaking release: the major, or the minor below
 * 1.0. That is the question reuse asks, and it needs no semver dependency.
 */

interface Span {
  from: number;
  to: number;
}

/** Places a release on a line where one breaking release is one step. */
const position = (major: number, minor: number): number => (major > 0 ? major * 10_000 : Math.min(minor, 9_999));
const next = (major: number, minor: number | null): number => (major > 0 || minor === null ? (major + 1) * 10_000 : position(0, minor) + 1);

const SINGLE = /^(>=|>|<=|<|\^|~|=)?\s*v?(\d{1,6})(?:\.(\d{1,6}|[x*]))?/;

function spanOf(part: string): Span | null {
  const comparators = part.trim().replace(/([<>=^~])\s+/g, '$1').split(/\s+/);
  let from = 0;
  let to = Infinity;
  let bounded = false;
  for (const comparator of comparators) {
    const match = SINGLE.exec(comparator);
    if (!match) break;
    const operator = match[1] ?? '';
    const major = Number(match[2]);
    const minor = match[3] && /\d/.test(match[3]) ? Number(match[3]) : null;
    const at = position(major, minor ?? 0);
    if (operator === '<') to = at;
    else if (operator === '<=') to = next(major, minor);
    else if (operator.startsWith('>')) from = at;
    else return { from: at, to: next(major, minor) };
    bounded = true;
  }
  return bounded ? { from, to: Math.max(to, from + 1) } : null;
}

/** The releases a range allows, or null for tags, `*`, and protocols such as `workspace:` and `catalog:`. */
function spansOf(range: string): Span[] | null {
  if (range.length > 100) return null;
  const spans = range.split('||').map(spanOf);
  return spans.length && spans.every((s) => s !== null) ? (spans as Span[]) : null;
}

export type VersionMatch = 'same' | 'older' | 'newer' | 'unknown';

/** How the version or range `have` relates to what `wanted` allows. */
export function compareVersions(wanted: string | null | undefined, have: string | null | undefined): VersionMatch {
  const want = wanted ? spansOf(wanted) : null;
  const got = have ? spansOf(have) : null;
  if (!want || !got) return 'unknown';
  if (want.some((w) => got.some((g) => g.from < w.to && w.from < g.to))) return 'same';
  return Math.max(...got.map((g) => g.from)) < Math.min(...want.map((w) => w.from)) ? 'older' : 'newer';
}

/** The lowest major a range allows. */
export function majorOf(range: string | null | undefined): number | null {
  const spans = range ? spansOf(range) : null;
  return spans ? Math.floor(Math.min(...spans.map((s) => s.from)) / 10_000) : null;
}
