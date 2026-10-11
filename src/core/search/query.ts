import { stemmer } from 'stemmer';

/**
 * Query processing for keyword search. This is vocabulary expansion, not
 * semantic understanding: a query term matches records that contain the term
 * or one of the listed related words. The vocabulary is small and explicit so
 * results can be explained.
 */

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'without', 'by', 'from', 'into', 'onto',
  'that', 'this', 'these', 'those', 'which', 'who', 'what', 'when', 'where', 'how', 'is', 'are', 'be', 'it', 'its',
  'i', 'me', 'my', 'we', 'our', 'you', 'your', 'want', 'need', 'needs', 'looking', 'look', 'find', 'show', 'get',
  'some', 'something', 'thing', 'things', 'any', 'like', 'similar', 'kind', 'sort', 'type', 'one', 'can', 'should',
  'would', 'could', 'will', 'please', 'make', 'makes', 'made', 'build', 'create', 'use', 'using', 'used', 'has',
  'have', 'having', 'very', 'really', 'nice', 'good', 'cool', 'fancy', 'beautiful', 'modern', 'simple',
  'component', 'components', 'element', 'elements', 'widget', 'ui', 'react', 'implementation', 'example',
]);

/**
 * Related words per concept. Keys and values are matched after stemming.
 * Multi-word entries are FTS phrases.
 */
const VOCABULARY: Record<string, string[]> = {
  collapse: ['collapsible', 'collapsed', 'expand', 'expandable', 'accordion', 'disclosure', 'expand collapse', 'height animation'],
  collapsing: ['collapsible', 'collapse', 'expand', 'accordion', 'expand collapse'],
  collapsible: ['collapse', 'expand', 'accordion', 'disclosure', 'expand collapse'],
  expand: ['collapsible', 'collapse', 'accordion', 'expandable', 'expand collapse'],
  accordion: ['collapsible', 'disclosure', 'expand collapse'],
  sidebar: ['side nav', 'sidenav', 'navigation', 'drawer', 'nav'],
  smooth: ['animated', 'animation', 'transition', 'spring', 'motion', 'spring physics'],
  animated: ['animation', 'motion', 'transition'],
  animation: ['animated', 'motion', 'transition'],
  loading: ['loader', 'spinner', 'skeleton', 'shimmer', 'progress', 'loading state'],
  loader: ['loading', 'spinner', 'skeleton', 'loading state'],
  spinner: ['loader', 'loading', 'loading state'],
  reorder: ['reorderable', 'sortable', 'drag', 'reorder', 'drag and drop', 'layout animation'],
  sortable: ['reorder', 'drag', 'drag and drop'],
  draggable: ['drag', 'reorder', 'sortable'],
  drag: ['draggable', 'reorder', 'sortable'],
  list: ['items', 'feed', 'stack'],
  command: ['cmdk', 'command menu', 'command palette', 'kbar'],
  indicator: ['highlight', 'underline', 'shared layout animation', 'active'],
  sliding: ['slide', 'shared layout animation', 'highlight', 'underline'],
  tabs: ['tab', 'tablist', 'tabs pattern', 'segmented'],
  tab: ['tabs', 'tablist', 'tabs pattern'],
  tree: ['nested', 'hierarchy', 'tree pattern', 'treeview', 'file tree', 'folder'],
  nested: ['tree', 'hierarchy', 'submenu'],
  modal: ['dialog', 'overlay', 'popup', 'dialog pattern'],
  dialog: ['modal', 'overlay', 'popup', 'dialog pattern'],
  popup: ['popover', 'dialog', 'modal', 'tooltip'],
  tooltip: ['popover', 'hint', 'hover card'],
  toast: ['notification', 'sonner', 'snackbar', 'alert'],
  notification: ['toast', 'alert', 'sonner'],
  menu: ['dropdown', 'navigation', 'menubar', 'context menu'],
  dropdown: ['menu', 'select', 'popover'],
  navbar: ['navigation', 'header', 'nav', 'menu'],
  navigation: ['nav', 'navbar', 'menu', 'sidebar'],
  button: ['btn', 'cta', 'press feedback'],
  cta: ['button', 'call to action'],
  btn: ['button'],
  hover: ['hover effect', 'pointer', 'mouse'],
  cursor: ['pointer', 'pointer tracking', 'mouse'],
  mouse: ['pointer', 'cursor', 'pointer tracking'],
  scroll: ['scroll animation', 'parallax', 'in view', 'reveal'],
  parallax: ['scroll', 'scroll animation', 'depth'],
  reveal: ['fade in', 'scroll animation', 'appear', 'entrance'],
  entrance: ['enter exit animation', 'fade in', 'appear', 'reveal'],
  fade: ['opacity', 'fade in', 'enter exit animation'],
  text: ['typography', 'heading', 'words', 'letters', 'characters'],
  typewriter: ['typing', 'type', 'typewriter'],
  typing: ['typewriter', 'type'],
  counter: ['number', 'count', 'number animation', 'ticker'],
  number: ['counter', 'count', 'number animation'],
  marquee: ['ticker', 'infinite scroll', 'scrolling', 'looping animation'],
  carousel: ['slider', 'slideshow', 'gallery', 'swiper'],
  background: ['backdrop', 'pattern', 'bg', 'wallpaper'],
  particles: ['particle', 'confetti', 'sparkles', 'stars'],
  confetti: ['particles', 'celebration', 'burst'],
  glow: ['shine', 'light', 'spotlight', 'border beam'],
  gradient: ['colors', 'aurora', 'mesh'],
  blur: ['blur effect', 'frosted', 'glass'],
  '3d': ['3d transform', 'perspective', 'tilt', 'three'],
  tilt: ['3d transform', 'perspective', 'rotate'],
  magnetic: ['pointer tracking', 'attract', 'follow'],
  shader: ['webgl', 'glsl', 'canvas'],
  webgl: ['shader', 'glsl', 'three', 'ogl'],
  canvas: ['webgl', 'drawing'],
  card: ['cards', 'panel', 'tile'],
  stack: ['stacked', 'deck', 'pile'],
  swipe: ['drag', 'gesture', 'swipeable'],
  gesture: ['drag', 'swipe', 'pan'],
  keyboard: ['keyboard navigation', 'shortcut', 'hotkey', 'keydown'],
  accessible: ['aria', 'uses aria', 'keyboard navigation', 'a11y'],
  accessibility: ['aria', 'uses aria', 'keyboard navigation', 'a11y'],
  a11y: ['aria', 'accessible', 'keyboard navigation'],
  form: ['input', 'field', 'validation'],
  input: ['field', 'textbox', 'form'],
  select: ['combobox', 'dropdown', 'listbox', 'picker'],
  toggle: ['switch', 'checkbox'],
  switch: ['toggle'],
  progress: ['loading', 'bar', 'meter', 'steps'],
  stepper: ['steps', 'wizard', 'progress'],
  timeline: ['history', 'steps', 'activity'],
  table: ['data table', 'grid', 'rows'],
  chart: ['graph', 'visualization', 'plot'],
  image: ['photo', 'picture', 'img', 'gallery'],
  video: ['player', 'media'],
  avatar: ['profile', 'user'],
  badge: ['tag', 'chip', 'pill'],
  code: ['code block', 'syntax', 'snippet', 'terminal'],
  terminal: ['console', 'shell', 'code'],
  morph: ['morphing', 'shared layout animation', 'transform'],
  morphing: ['morph', 'shared layout animation'],
  shared: ['shared layout animation', 'layoutid'],
  layout: ['layout animation', 'shared layout animation'],
  spring: ['spring physics', 'bounce', 'elastic'],
  bounce: ['spring', 'spring physics', 'elastic'],
  stagger: ['staggered animation', 'sequence', 'cascade'],
  staggered: ['stagger', 'staggered animation'],
  icon: ['icons', 'svg', 'glyph'],
  sound: ['audio', 'sfx'],
  theme: ['dark mode', 'light mode', 'theme toggle'],
  dark: ['theme', 'dark mode'],
  copy: ['clipboard', 'copy button'],
  dock: ['macos', 'taskbar', 'magnification'],
  pagination: ['pages', 'paging'],
  breadcrumb: ['breadcrumbs', 'path'],
  search: ['find', 'filter', 'command palette'],
  file: ['upload', 'dropzone', 'file tree'],
  upload: ['dropzone', 'file', 'drag and drop'],
  infinite: ['looping animation', 'loop', 'marquee'],
  globe: ['earth', 'world', 'map'],
  ripple: ['click effect', 'press feedback', 'wave'],
  glitch: ['distortion', 'scramble', 'noise'],
  scramble: ['decrypt', 'shuffle', 'glitch'],
  shimmer: ['skeleton', 'shine', 'loading'],
  skeleton: ['loading', 'placeholder', 'shimmer'],
  reduced: ['respects reduced motion', 'prefers reduced motion'],
};

/** Words that name the framework the user works in. Left out: words with another meaning in a UI, such as "solid" and "angular". */
const FRAMEWORK_WORDS: Record<string, string> = {
  react: 'react', reactjs: 'react', nextjs: 'react',
  vue: 'vue', vuejs: 'vue', nuxt: 'vue',
  svelte: 'svelte', sveltekit: 'svelte',
};

/** Multi-word phrases recognised as one concept before splitting. */
const PHRASES: Record<string, string[]> = {
  'command palette': ['cmdk', 'command menu', 'kbar', 'command'],
  'command menu': ['command', 'cmdk', 'command palette'],
  'sliding indicator': ['indicator', 'highlight', 'underline', 'shared layout animation', 'layoutid'],
  'active indicator': ['indicator', 'highlight', 'shared layout animation'],
  'drag and drop': ['drag', 'drop', 'sortable', 'reorder', 'dropzone'],
  'infinite scroll': ['infinite', 'marquee', 'looping animation', 'load more'],
  'page transition': ['page', 'route', 'transition', 'view transition'],
  'scroll reveal': ['scroll', 'reveal', 'scroll animation', 'in view'],
  'text animation': ['text', 'letters', 'words', 'per character animation'],
  'dark mode': ['theme', 'dark', 'theme toggle'],
  'file tree': ['tree', 'file', 'folder', 'tree pattern'],
  'tree view': ['tree', 'nested', 'tree pattern'],
  'reduced motion': ['respects reduced motion', 'prefers reduced motion', 'reduced'],
  'number ticker': ['number', 'counter', 'number animation'],
  'hover card': ['hovercard', 'popover', 'preview'],
  'bottom sheet': ['sheet', 'drawer', 'panel'],
  'side panel': ['sidebar', 'drawer', 'sheet'],
  'image gallery': ['gallery', 'image', 'carousel', 'masonry'],
};

export interface QueryConcept {
  /** The word or phrase from the query. */
  term: string;
  /** Related words used for retrieval. They score lower than the term itself. */
  related: string[];
}

export interface ParsedQuery {
  raw: string;
  concepts: QueryConcept[];
  /** FTS5 MATCH expression, or null when the query has no usable terms. */
  match: string | null;
  wantsIcons: boolean;
  wantsSounds: boolean;
  /** Frameworks the query names, as in "vue tilt card". */
  frameworks: string[];
}

export function stem(word: string): string {
  return stemmer(word.toLowerCase());
}

function tokenize(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function ftsQuote(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

const VOCAB_BY_STEM = new Map(Object.entries(VOCABULARY).map(([key, value]) => [stem(key), value]));

export function parseQuery(raw: string): ParsedQuery {
  const concepts: QueryConcept[] = [];
  let text = ` ${tokenize(raw).join(' ')} `;
  for (const [phrase, related] of Object.entries(PHRASES)) {
    if (text.includes(` ${phrase} `)) {
      concepts.push({ term: phrase, related });
      text = text.replace(` ${phrase} `, ' ');
    }
  }
  for (const word of text.split(' ').filter(Boolean)) {
    if (STOPWORDS.has(word) || (word.length < 2 && !/\d/.test(word))) continue;
    if (concepts.some((c) => c.term === word)) continue;
    const related = VOCABULARY[word] ?? VOCAB_BY_STEM.get(stem(word)) ?? [];
    concepts.push({ term: word, related: related.filter((r) => r !== word) });
  }
  const terms = new Set<string>();
  for (const concept of concepts) {
    terms.add(concept.term);
    for (const related of concept.related) terms.add(related);
  }
  const match = terms.size > 0 ? [...terms].map(ftsQuote).join(' OR ') : null;
  const tokens = tokenize(raw);
  const words = new Set(tokens.map(stem));
  return {
    raw,
    concepts,
    match,
    wantsIcons: words.has('icon'),
    wantsSounds: words.has('sound') || words.has('audio') || words.has('sfx'),
    frameworks: tokens.flatMap((word) => (Object.hasOwn(FRAMEWORK_WORDS, word) ? [FRAMEWORK_WORDS[word]!] : [])),
  };
}

/** Build a parsed query from a list of words, for "find similar" queries. */
export function queryFromTerms(terms: string[]): ParsedQuery {
  const concepts: QueryConcept[] = [];
  const seen = new Set<string>();
  for (const term of terms) {
    const normalized = tokenize(term).join(' ');
    if (!normalized || seen.has(normalized) || STOPWORDS.has(normalized)) continue;
    seen.add(normalized);
    concepts.push({ term: normalized, related: [] });
  }
  return {
    raw: terms.join(' '),
    concepts,
    match: concepts.length > 0 ? concepts.map((c) => ftsQuote(c.term)).join(' OR ') : null,
    wantsIcons: false,
    wantsSounds: false,
    frameworks: [],
  };
}

/** Stemmed tokens of a text, for concept coverage checks. */
export function stemTokens(text: string): Set<string> {
  return new Set(tokenize(text).map(stem));
}

/** True when `tokens` has every one of these stems (from `stemTokens`). */
export function containsAll(tokens: Set<string>, stems: Set<string>): boolean {
  if (stems.size === 0) return false;
  for (const stem of stems) if (!tokens.has(stem)) return false;
  return true;
}
