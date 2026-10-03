/**
 * Domain types shared by the indexer, storage, search, CLI and MCP layers.
 *
 * Provenance matters here. Values read directly from source metadata are
 * `extracted`. Values derived from names, paths or code signals are `inferred`
 * and always carry a `basis` that explains the evidence.
 */

export type SourceType = 'git' | 'local' | 'registry';

export type SourceStatus = 'pending' | 'fetching' | 'indexing' | 'ready' | 'error';

/** Which detection strategies a source may use. `auto` runs every detector. */
export type DetectionStrategy = 'auto' | 'registry' | 'convention';

export interface SourceOptions {
  /** Glob patterns (relative to the source root) that are never scanned. */
  exclude?: string[];
  /** If set, only paths matching one of these globs are scanned. */
  include?: string[];
  /** Restrict scanning to a subdirectory of the source. */
  subdir?: string;
  /** Git branch or tag to clone. */
  ref?: string;
  strategy?: DetectionStrategy;
}

export interface LicenseInfo {
  /** SPDX identifier when one is recognised, for example `MIT`. `null` means unknown. */
  spdx: string | null;
  /** Human-readable name, for example `MIT + Commons Clause`. */
  name: string;
  /** Where the information came from. */
  basis: 'license-file' | 'package-json' | 'spdx-header' | 'registry' | 'readme' | 'none';
  /** Source-relative path of the file that declares the licence, when known. */
  path?: string;
  /** Extra conditions that change the meaning of the base licence. */
  restrictions?: string[];
  /** `high` means a licence file matched a known text. `low` means a weak signal such as a README mention. */
  confidence: 'high' | 'medium' | 'low' | 'none';
  notes?: string[];
}

export interface Source {
  id: string;
  type: SourceType;
  /** URL or absolute path the user added. */
  origin: string;
  /** Display name of the library. */
  name: string;
  /** Absolute path of the files that are scanned (clone dir, registry cache dir or the local folder). */
  location: string;
  options: SourceOptions;
  /** Git commit, registry content hash or local tree fingerprint at the last fetch. */
  revision: string | null;
  status: SourceStatus;
  statusMessage: string | null;
  license: LicenseInfo | null;
  componentCount: number;
  addedAt: string;
  fetchedAt: string | null;
  indexedAt: string | null;
  /** Fingerprint of the scanned tree at the last successful index. */
  indexFingerprint: string | null;
}

export type Provenance = 'extracted' | 'inferred';

export interface Classified<T> {
  value: T;
  provenance: Provenance;
  /** Why this value was chosen, for example `registry field "categories"` or `name contains "sidebar"`. */
  basis: string;
}

export type FileRole = 'source' | 'style' | 'example' | 'doc' | 'related';

export interface ComponentFile {
  /** Source-relative POSIX path. For embedded registry content this is the item JSON file. */
  path: string;
  role: FileRole;
  /** Logical path inside the component, for example the registry `path` or `target`. */
  label?: string;
  /**
   * Set when the file content lives inside a JSON file instead of a standalone
   * file: a registry item's `files[index].content`, or the string at `pointer`
   * (keys and array indexes from the document root) when one is given.
   */
  embedded?: { index: number; pointer?: (string | number)[] };
  size?: number;
  /** File-level licence if it differs from the repository licence (from an SPDX header). */
  license?: string;
  upstreamUrl?: string;
}

export interface Dependency {
  name: string;
  version?: string;
}

export interface ComponentDependencies {
  /** npm packages the component needs at runtime. */
  runtime: Dependency[];
  dev: Dependency[];
  /** Other registry items or shadcn components this one builds on. */
  registry: string[];
  /** Where the dependency list came from. */
  basis: 'registry' | 'imports' | 'mixed' | 'none';
}

export interface ExportedSymbol {
  name: string;
  kind: 'component' | 'hook' | 'function' | 'type' | 'constant' | 'unknown';
  isDefault: boolean;
}

export interface PropInfo {
  name: string;
  type?: string;
  optional: boolean;
  /** Default value literal when the component destructures props with defaults. */
  defaultValue?: string;
}

export interface ComponentApi {
  exports: ExportedSymbol[];
  /** Props of the primary component, keyed by the interface or type name they came from. */
  props: { typeName: string; props: PropInfo[] }[];
}

export interface DocReference {
  path: string;
  title?: string;
  description?: string;
  headings: string[];
  upstreamUrl?: string;
}

export interface ComponentVariant {
  name: string;
  /** For example `ts-tailwind`, inferred from the registry item name or file extensions. */
  label: string;
  files: ComponentFile[];
}

export type DetectionMethod = 'registry' | 'registry-item' | 'meta-json' | 'convention' | 'adapter';

export interface Detection {
  method: DetectionMethod;
  /** 0..1. Registry metadata scores high; file-name heuristics score lower. */
  confidence: number;
  evidence: string[];
}

export type Framework = 'react' | 'vue' | 'svelte' | 'solid' | 'angular' | 'html' | 'unknown';
export type Language = 'typescript' | 'javascript' | 'unknown';

/**
 * The full record the indexer produces for one component. Stored as JSON and
 * projected into SQL columns and the FTS index for search.
 */
export interface ComponentRecord {
  /** Natural key, unique within a source and stable across reindexing. */
  key: string;
  slug: string;
  name: string;
  title: string;
  description: string | null;
  descriptionBasis: string | null;
  category: Classified<string> | null;
  framework: Classified<Framework>;
  language: Language;
  styling: string[];
  files: ComponentFile[];
  variants: ComponentVariant[];
  examples: ComponentFile[];
  docs: DocReference[];
  dependencies: ComponentDependencies;
  animation: { engines: string[]; basis: string } | null;
  /** Behaviour and keyword tags. Inferred tags carry the code signal or field that produced them. */
  tags: Classified<string>[];
  keywords: string[];
  api: ComponentApi;
  license: LicenseInfo | null;
  detection: Detection;
  /** Prose from docs, truncated, used only for full-text search. */
  searchText: string;
}

/** Component as stored, with identity and source context. */
export interface StoredComponent extends ComponentRecord {
  id: string;
  sourceId: string;
  library: string;
  revision: string | null;
  upstreamUrl: string | null;
  indexedAt: string;
}

export interface SearchFilters {
  library?: string[];
  category?: string[];
  /** Leave out these categories, for example `sound`. */
  excludeCategory?: string[];
  framework?: string[];
  license?: string[];
  engine?: string[];
  minConfidence?: number;
  /** Only the user's favourites. */
  favourites?: boolean;
  /** Only components with a preview clip (a copy's clip counts). */
  hasPreview?: boolean;
}

export interface SearchResult {
  id: string;
  name: string;
  library: string;
  sourceId: string;
  description: string | null;
  category: string | null;
  framework: string;
  engines: string[];
  license: string | null;
  /** True when the licence adds restrictions to a standard licence (for example Commons Clause). */
  licenseRestricted: boolean;
  tags: string[];
  score: number;
  /** Query terms that matched this component. Keyword matching only, not semantic understanding. */
  matched: string[];
  confidence: number;
  upstreamUrl: string | null;
  /** Absolute path of the component's preview clip, or null when it has none. */
  preview: string | null;
  /** Absolute path of a still picture (PNG), for grids: a frame of the clip, else the thumbnail the macOS app rendered. */
  poster: string | null;
  /** IDs of other records in the same source with the same name and framework, merged into this result. */
  copies: string[];
  /** True when the user starred this component. */
  favourite: boolean;
  /** A page where the component runs, from a demo rule or a URL set for it. Null when none is known. */
  demoUrl: string | null;
}

export interface SearchResponse {
  query: string;
  /** Terms the engine searched for after stop-word removal and synonym expansion. */
  terms: string[];
  /** Number of results (copies merged) that matched before the result limit was applied. */
  total: number;
  /** True when keyword retrieval hit its candidate cap, so more components may match than `total`. */
  totalIsLowerBound: boolean;
  results: SearchResult[];
  /** Explanations, for example an unknown library filter. */
  notes: string[];
}

export type Actor = 'agent' | 'user';
export type ShortlistStatus = 'pending' | 'picked' | 'rejected';
/** How a shortlist came to exist: an agent asked the user to choose, an agent chose on its own, or the user made it. */
export type ShortlistOrigin = 'proposal' | 'agent-choice' | 'user';

/** What a shortlist item or favourite shows about its component, read from the index at display time. */
export interface ComponentSummary {
  componentId: string;
  name: string;
  library: string;
  /** False when the component is no longer in the index (removed source or reindexed away). */
  available: boolean;
  description: string | null;
  license: string | null;
  licenseRestricted: boolean;
  framework: string | null;
  engines: string[];
  upstreamUrl: string | null;
  /** Absolute path of the component's preview clip, or null. */
  preview: string | null;
  /** Absolute path of a still picture (PNG), or null: a frame of the clip, else the thumbnail the macOS app rendered. */
  poster: string | null;
}

export interface ShortlistItem extends ComponentSummary {
  /** 1-based position, used to pick by number. */
  position: number;
  /** One line from whoever added the item: why it is a candidate. */
  reason: string | null;
}

export interface Favourite extends ComponentSummary {
  /** The user's own note, for example "use for pricing pages". */
  note: string | null;
  createdAt: string;
}

export interface Shortlist {
  id: number;
  task: string | null;
  createdBy: Actor;
  origin: ShortlistOrigin;
  status: ShortlistStatus;
  pickedComponentId: string | null;
  decidedBy: Actor | null;
  /** The user's note on the decision, for example why every option was rejected. */
  note: string | null;
  /** MCP client name, for example "claude-code". */
  agent: string | null;
  /** Working directory of the agent, when known. */
  project: string | null;
  createdAt: string;
  decidedAt: string | null;
  items: ShortlistItem[];
}
