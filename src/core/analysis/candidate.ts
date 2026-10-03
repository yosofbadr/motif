import type { ComponentFile, ComponentVariant, Dependency, Detection } from '../../shared/types.js';
import type { Workspace } from './workspace.js';

/**
 * What a detector knows about one component before the shared assembly step
 * adds docs, examples, licence, tags and dependencies.
 */
export interface Candidate {
  /** Natural key, unique within the source. */
  key: string;
  name: string;
  slug: string;
  title?: string;
  description?: { text: string; basis: string };
  declaredCategories?: string[];
  keywords?: string[];
  files: ComponentFile[];
  variants?: ComponentVariant[];
  examples?: ComponentFile[];
  registryDependencies?: { runtime: Dependency[]; dev: Dependency[]; registry: string[] };
  /** Registry item declares Tailwind CSS variables or keyframes. */
  hasCssVars?: boolean;
  detection: Detection;
  fromRegistry: boolean;
  /** Primary path (file or directory) used for docs, examples, category and licence lookups. */
  anchor: string;
  /** Embedded file contents, keyed by `embeddedKey(file)`. */
  embedded?: Map<string, { label: string; text: string }>;
  /** Library-level name to ignore when classifying (for example the registry name). */
  libraryWords?: string[];
}

/** The key of an embedded file in `Candidate.embedded`. */
export function embeddedKey(file: ComponentFile): string {
  const { embedded } = file;
  if (!embedded) return file.path;
  return embedded.pointer ? `${file.path}#${embedded.pointer.join('/')}` : `${file.path}#${embedded.index}`;
}

/** Paths a detector has taken ownership of. Later detectors skip them. */
export class Claims {
  private readonly dirs = new Set<string>();
  private readonly files = new Set<string>();

  claimDir(dir: string): void {
    this.dirs.add(dir);
  }

  claimFile(file: string): void {
    this.files.add(file);
  }

  isClaimed(p: string): boolean {
    if (this.files.has(p)) return true;
    if (this.dirs.has('')) return true;
    let dir = p;
    while (dir) {
      if (this.dirs.has(dir)) return true;
      const index = dir.lastIndexOf('/');
      if (index < 0) break;
      dir = dir.slice(0, index);
    }
    return false;
  }
}

/**
 * A detector finds components in a workspace. Add a new detector (for
 * example a repository-specific adapter) without changing the indexer or
 * search engine: it only has to return candidates.
 */
export interface ComponentDetector {
  readonly name: string;
  detect(workspace: Workspace, claims: Claims): Candidate[];
}
