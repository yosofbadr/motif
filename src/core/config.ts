import os from 'node:os';
import path from 'node:path';

export const APP_NAME = 'motif';

/** Hard limits that keep indexing bounded on untrusted repositories. */
export interface Limits {
  /** Files larger than this are listed but never read for analysis. */
  maxFileBytes: number;
  /** Stop walking a source after this many files. */
  maxFiles: number;
  /** Maximum directory depth below the source root. */
  maxDepth: number;
  /** Maximum size of one downloaded registry JSON document. */
  maxRegistryBytes: number;
  /** Maximum number of items fetched from one remote registry. */
  maxRegistryItems: number;
  /** Network timeout for registry downloads and git operations. */
  networkTimeoutMs: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxFileBytes: 512 * 1024,
  maxFiles: 60_000,
  maxDepth: 24,
  maxRegistryBytes: 8 * 1024 * 1024,
  maxRegistryItems: 5_000,
  networkTimeoutMs: 120_000,
};

export interface AppPaths {
  home: string;
  database: string;
  sourcesDir: string;
  /** Preview clips, one per component: `<stem>.webp` or `<stem>.gif`. */
  previewsDir: string;
  /** Stills the macOS app renders for components without a clip: `<stem>.png`. Motif reads and deletes them, never writes them. */
  thumbnailsDir: string;
  /** Rendered component pages for the gallery, rebuilt when the source changes. */
  rendersDir: string;
}

/**
 * Resolve the application data directory.
 *
 * Order: explicit argument, `MOTIF_HOME`, then the platform default
 * (`~/Library/Application Support/motif`, `$XDG_DATA_HOME/motif` or
 * `%LOCALAPPDATA%\motif`).
 */
export function resolvePaths(explicitHome?: string, env: NodeJS.ProcessEnv = process.env): AppPaths {
  const home = path.resolve(explicitHome ?? env.MOTIF_HOME ?? defaultHome(env));
  return {
    home,
    database: path.join(home, 'motif.db'),
    sourcesDir: path.join(home, 'sources'),
    previewsDir: path.join(home, 'previews'),
    thumbnailsDir: path.join(home, 'thumbnails'),
    rendersDir: path.join(home, 'renders'),
  };
}

function defaultHome(env: NodeJS.ProcessEnv): string {
  const userHome = os.homedir();
  switch (process.platform) {
    case 'darwin':
      return path.join(userHome, 'Library', 'Application Support', APP_NAME);
    case 'win32':
      return path.join(env.LOCALAPPDATA ?? path.join(userHome, 'AppData', 'Local'), APP_NAME);
    default:
      return path.join(env.XDG_DATA_HOME ?? path.join(userHome, '.local', 'share'), APP_NAME);
  }
}
