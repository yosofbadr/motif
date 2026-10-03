import type { ComponentFile } from '../../shared/types.js';
import { slugify } from '../../shared/text.js';
import { embeddedKey, type Candidate, type Claims, type ComponentDetector } from './candidate.js';
import type { Workspace } from './workspace.js';

/** The data file transitions.dev builds its site from. */
export const TRANSITIONS_DATA = 'scripts/transitions-data.json';

interface TransitionEntry {
  slug: string;
  name: string;
  sub?: string;
  pro?: boolean;
  css?: string;
  react?: string;
}

/**
 * Adapter for transitions.dev (github.com/Jakubantalik/transitions.dev).
 * The repository keeps each transition's code as strings in one JSON file,
 * `{ slug, name, sub, pro, css, react }[]`, so no other detector sees it.
 * Each free entry becomes a component whose React and CSS code are embedded
 * files. Pro entries carry no code in the repository and are skipped: their
 * code is behind the site's paid plan.
 */
export class TransitionsDetector implements ComponentDetector {
  readonly name = 'transitions-dev';

  detect(ws: Workspace, claims: Claims): Candidate[] {
    if (!ws.has(TRANSITIONS_DATA) || claims.isClaimed(TRANSITIONS_DATA)) return [];
    const data = ws.readJson(TRANSITIONS_DATA);
    if (!Array.isArray(data)) return [];
    const candidates: Candidate[] = [];
    const seen = new Set<string>();
    data.forEach((raw: unknown, index) => {
      const entry = asEntry(raw);
      if (!entry || entry.pro) return;
      const slug = slugify(entry.slug);
      if (!slug || seen.has(slug)) return;
      const embedded = new Map<string, { label: string; text: string }>();
      const files: ComponentFile[] = [];
      for (const [field, role, extension] of [['react', 'source', 'tsx'], ['css', 'style', 'css']] as const) {
        const text = entry[field];
        if (!text?.trim() || text.length > ws.limits.maxFileBytes) continue;
        const file: ComponentFile = {
          path: TRANSITIONS_DATA,
          role,
          label: `${slug}.${extension}`,
          embedded: { index, pointer: [index, field] },
          size: Buffer.byteLength(text),
          upstreamUrl: ws.upstreamUrl(TRANSITIONS_DATA),
        };
        files.push(file);
        embedded.set(embeddedKey(file), { label: file.label!, text });
      }
      if (files.length === 0) return;
      seen.add(slug);
      candidates.push({
        key: `transitions:${slug}`,
        name: entry.name,
        slug,
        title: entry.name,
        description: entry.sub ? { text: entry.sub, basis: `${TRANSITIONS_DATA} "${entry.slug}"` } : undefined,
        keywords: ['transition', 'animation'],
        files,
        detection: { method: 'adapter', confidence: 0.95, evidence: [`transitions.dev entry "${entry.slug}" in ${TRANSITIONS_DATA}`] },
        fromRegistry: false,
        anchor: TRANSITIONS_DATA,
        embedded,
        libraryWords: ['transitions'],
      });
    });
    claims.claimFile(TRANSITIONS_DATA);
    return candidates;
  }
}

function asEntry(value: unknown): TransitionEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.slug !== 'string' || typeof v.name !== 'string' || !v.name.trim()) return null;
  return {
    slug: v.slug,
    name: v.name.trim().slice(0, 120),
    sub: typeof v.sub === 'string' && v.sub.trim() ? v.sub.trim().slice(0, 300) : undefined,
    pro: v.pro === true,
    css: typeof v.css === 'string' ? v.css : undefined,
    react: typeof v.react === 'string' ? v.react : undefined,
  };
}
