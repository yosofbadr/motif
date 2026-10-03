import fs from 'node:fs';
import path from 'node:path';
import type { Source, StoredComponent } from '../shared/types.js';
import { tryResolveInside } from './analysis/fs-safe.js';
import type { ClipInput } from './clips.js';
import { mainFile, repositoryOf } from './demos.js';

/**
 * Shipped clips: preview videos that a library keeps in its repository for
 * its docs site. motif converts them into clips. Only files inside the
 * checkout are read, and nothing in the repository runs.
 */

/** Larger files are skipped; docs previews are a few hundred KB. */
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const FORMATS: Record<string, ClipInput['format']> = { '.webm': 'matroska', '.mp4': 'mov', '.mov': 'mov' };

/** Candidate video paths for a component, relative to the repository root, best first. */
type Candidates = (component: StoredComponent) => string[];

const SHIPPED: { repository: string; videos: Candidates }[] = [
  {
    // Listed in src/constants/Information.js as /assets/video/<name in lowercase, letters and digits only>.webm.
    repository: 'github.com/davidhdev/react-bits',
    videos: (c) => [`public/assets/video/${c.name.toLowerCase().replace(/[^a-z0-9]/g, '')}.webm`],
  },
  {
    // apps/v2/public/previews/[vue/]<group>/<page>-dark.webm, where <page> is the docs page: the
    // component's folder, sometimes followed by its parent's kind (texts/morphing is morphing-text).
    repository: 'github.com/imskyleen/animate-ui',
    videos: (c) => {
      const segments = (mainFile(c) ?? '').split('/');
      const folder = segments.at(-2);
      if (!folder) return [];
      const kind = segments.at(-3)?.replace(/s$/, '');
      const pages = [folder, ...(kind ? [`${folder}-${kind}`] : [])];
      const base = `apps/v2/public/previews/${c.framework.value === 'vue' ? 'vue/' : ''}`;
      return ['primitives', 'backgrounds', 'page-transition'].flatMap((group) => pages.map((page) => `${base}${group}/${page}-dark.webm`));
    },
  },
];

/** Whether motif knows where this source keeps preview videos. */
export function hasShippedClips(source: Pick<Source, 'origin'>): boolean {
  const repository = repositoryOf(source.origin);
  return SHIPPED.some((s) => s.repository === repository);
}

/**
 * The video a library ships for this component, or null. The file must be
 * a regular file inside the checkout (not a symlink), under the size limit,
 * with a known video extension.
 */
export function shippedVideo(source: Pick<Source, 'origin' | 'location'>, component: StoredComponent): (ClipInput & { relative: string }) | null {
  const repository = repositoryOf(source.origin);
  const preset = SHIPPED.find((s) => s.repository === repository);
  if (!preset) return null;
  for (const relative of preset.videos(component)) {
    const format = FORMATS[path.extname(relative).toLowerCase()];
    const file = format ? tryResolveInside(source.location, relative) : null;
    if (!file) continue;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(file);
    } catch {
      continue;
    }
    if (stat.isFile() && stat.size > 0 && stat.size <= MAX_VIDEO_BYTES) return { file, format, relative };
  }
  return null;
}
