import fs from 'node:fs';
import path from 'node:path';

/** Preview clip formats, in order of preference. */
export const PREVIEW_EXTENSIONS = ['.webp', '.gif'] as const;
/**
 * Suffix of a clip's poster: one still frame as PNG. Grids show posters,
 * because dozens of animated GIFs at once stall Raycast. The suffix does
 * not end in a clip extension, so clip lookups never return a poster.
 */
export const POSTER_SUFFIX = '.poster.png';

/**
 * File name stem for a component's preview clip. Component ids look like
 * `library/slug`; the slash becomes `__` and anything outside a safe set
 * becomes `_`, so the name can never leave the previews directory.
 */
export function previewStem(componentId: string): string {
  return componentId.replace(/\//g, '__').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '_');
}

/** Finds a component's clip and its still picture. */
export interface PreviewLookup {
  clip: (componentId: string) => string | null;
  /** The clip's poster, else the thumbnail the macOS app rendered. */
  poster: (componentId: string) => string | null;
}

/** File names in a directory, or none when it does not exist. */
function namesIn(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** Within this long of a change, a second one may leave a directory's time as it was on some file systems. */
const SETTLE_MS = 100;

/** When a directory last gained or lost a file, or null when that is too recent to rely on. */
function changedAt(dir: string): string | null {
  const stats = fs.statSync(dir, { bigint: true, throwIfNoEntry: false });
  if (!stats) return 'missing';
  return Date.now() - Number(stats.mtimeMs) < SETTLE_MS ? null : String(stats.mtimeNs);
}

/**
 * Preview clips live in `<home>/previews/<stem>.webp` (or `.gif`), each with
 * a poster at `<stem>.poster.png`. Components without a clip may have a
 * thumbnail at `<home>/thumbnails/<stem>.png`. Lookups read the directories
 * once and again when they change, so a page of 60 results does not cost 180 stat calls.
 */
export class Previews {
  private last: { stamp: string; lookup: PreviewLookup } | null = null;

  constructor(
    readonly dir: string,
    readonly thumbnailsDir: string,
  ) {}

  /** Clips and posters by file stem, as absolute paths. Clips prefer WebP over GIF. */
  private scan(): { clips: Map<string, string>; posters: Map<string, string> } {
    const clips = new Map<string, string>();
    const posters = new Map<string, string>();
    const names = namesIn(this.dir);
    for (const ext of [...PREVIEW_EXTENSIONS].reverse()) {
      for (const name of names) {
        if (name.endsWith(ext)) clips.set(name.slice(0, -ext.length), path.join(this.dir, name));
      }
    }
    for (const name of names) {
      if (name.endsWith(POSTER_SUFFIX)) posters.set(name.slice(0, -POSTER_SUFFIX.length), path.join(this.dir, name));
    }
    return { clips, posters };
  }

  /** Lookups bound to one directory scan. A clip's poster counts only while the clip exists. */
  lookup(): PreviewLookup {
    const times = [changedAt(this.dir), changedAt(this.thumbnailsDir)];
    const stamp = times.includes(null) ? null : times.join();
    if (stamp && this.last?.stamp === stamp) return this.last.lookup;
    const lookup = this.read();
    this.last = stamp ? { stamp, lookup } : null;
    return lookup;
  }

  private read(): PreviewLookup {
    const { clips, posters } = this.scan();
    const thumbnails = new Set(namesIn(this.thumbnailsDir));
    return {
      clip: (componentId) => clips.get(previewStem(componentId)) ?? null,
      poster: (componentId) => {
        const stem = previewStem(componentId);
        const poster = clips.has(stem) ? posters.get(stem) : undefined;
        return poster ?? (thumbnails.has(`${stem}.png`) ? this.thumbnailTarget(componentId) : null);
      },
    };
  }

  /** Clips that have no poster yet, as component file stems and clip paths. */
  withoutPoster(): { stem: string; clip: string }[] {
    const { clips, posters } = this.scan();
    return [...clips].filter(([stem]) => !posters.has(stem)).map(([stem, clip]) => ({ stem, clip }));
  }

  /** Where a new clip for this component should be written. */
  target(componentId: string, ext: (typeof PREVIEW_EXTENSIONS)[number] = '.webp'): string {
    return path.join(this.dir, previewStem(componentId) + ext);
  }

  /** Where the macOS app writes this component's thumbnail. */
  thumbnailTarget(componentId: string): string {
    return path.join(this.thumbnailsDir, `${previewStem(componentId)}.png`);
  }

  /** Drop thumbnails that no longer show what the component looks like. */
  deleteThumbnails(componentIds: Iterable<string>): void {
    for (const id of componentIds) fs.rmSync(this.thumbnailTarget(id), { force: true });
  }
}
