import type { Classified, Framework } from '../../shared/types.js';
import { wordsOf } from '../../shared/text.js';

/**
 * Category taxonomy. Order matters: the first rule whose words match wins.
 * Matching uses whole words from the component name, so `AnimatedList`
 * matches `list` but `Listbox` does not.
 */
const CATEGORY_RULES: { category: string; words: string[] }[] = [
  { category: 'sound', words: ['sound', 'sounds', 'sfx', 'chime', 'beep'] },
  { category: 'icon', words: ['icon', 'icons'] },
  { category: 'background', words: ['background', 'backgrounds', 'bg', 'pattern', 'aurora', 'meteors', 'starfield', 'galaxy', 'backdrop', 'wallpaper', 'beams', 'waves', 'squares', 'dither', 'silk', 'threads', 'iridescence', 'plasma', 'grainient', 'orb'] },
  { category: 'text', words: ['text', 'texts', 'typewriter', 'typing', 'word', 'words', 'letter', 'letters', 'headline', 'heading', 'highlighter', 'scramble', 'counter', 'number', 'numbers', 'ticker', 'odometer', 'countup', 'decrypted', 'glitch'] },
  { category: 'command-palette', words: ['command', 'cmdk', 'palette', 'spotlight-search', 'kbar'] },
  { category: 'navigation', words: ['sidebar', 'nav', 'navbar', 'navigation', 'menu', 'menubar', 'breadcrumb', 'breadcrumbs', 'tabs', 'tab', 'pagination', 'dock', 'tree', 'stepper', 'steps', 'toolbar', 'header', 'footer', 'link', 'links'] },
  { category: 'overlay', words: ['dialog', 'modal', 'popover', 'tooltip', 'drawer', 'sheet', 'toast', 'dropdown', 'hovercard', 'lightbox', 'popup', 'sonner', 'notification', 'notifications'] },
  { category: 'feedback', words: ['loader', 'loading', 'spinner', 'progress', 'skeleton', 'alert', 'thinking', 'pending', 'status'] },
  { category: 'disclosure', words: ['accordion', 'collapsible', 'disclosure', 'expandable', 'collapse', 'details', 'expand'] },
  { category: 'button', words: ['button', 'buttons', 'cta', 'fab'] },
  { category: 'input', words: ['input', 'select', 'checkbox', 'radio', 'switch', 'toggle', 'slider', 'otp', 'form', 'field', 'textarea', 'combobox', 'picker', 'rating', 'dial', 'segment', 'segmented', 'upload', 'dropzone', 'search', 'range'] },
  { category: 'cursor', words: ['cursor', 'pointer', 'crosshair', 'trail'] },
  { category: 'media', words: ['image', 'images', 'video', 'globe', 'map', 'camera', 'photo', 'phone', 'safari', 'iphone', 'android', 'mockup', 'avatar', 'avatars', 'gallery', 'carousel', 'slideshow', 'model', 'audio'] },
  { category: 'data-display', words: ['list', 'table', 'card', 'cards', 'badge', 'marquee', 'timeline', 'testimonial', 'testimonials', 'stats', 'chart', 'calendar', 'kbd', 'code', 'terminal', 'masonry', 'chip', 'ticket', 'folder', 'stack', 'feed', 'tweet', 'file', 'files', 'grid', 'bento'] },
  { category: 'layout', words: ['layout', 'container', 'section', 'resizable', 'scroll', 'split', 'panel', 'panels', 'page', 'transition', 'divider', 'separator'] },
  { category: 'effect', words: ['spotlight', 'glow', 'shine', 'border', 'tilt', 'magnetic', 'blur', 'reveal', 'confetti', 'sparkle', 'sparkles', 'fade', 'ripple', 'shimmer', 'glare', 'hover', 'effect', 'effects', 'beam', 'meteor', 'noise', 'lens', 'distortion', 'morph', 'morphing', 'particles', 'click', 'spark', 'fluid', 'liquid', 'gradient', 'shadow', 'parallax'] },
];

/** Directory names that state a category. Generic names such as `components` map to null. */
const DIRECTORY_CATEGORIES: Record<string, string | null> = {
  sounds: 'sound',
  sfx: 'sound',
  backgrounds: 'background',
  background: 'background',
  textanimations: 'text',
  'text-animations': 'text',
  texts: 'text',
  text: 'text',
  icons: 'icon',
  hugeicons: 'icon',
  buttons: 'button',
  cursors: 'cursor',
  loaders: 'feedback',
  effects: 'effect',
  animations: 'animation',
  navigation: 'navigation',
  overlays: 'overlay',
  forms: 'input',
  inputs: 'input',
  layouts: 'layout',
};

function matchCategory(words: string[]): { category: string; word: string } | null {
  const set = new Set(words);
  for (const rule of CATEGORY_RULES) {
    const word = rule.words.find((w) => set.has(w));
    if (word) return { category: rule.category, word };
  }
  return null;
}

export interface CategoryEvidence {
  name: string;
  title?: string;
  description?: string | null;
  /** Categories stated by registry metadata or meta.json. */
  declared?: string[];
  /** Directory names around the component, nearest first. */
  directories?: string[];
  /** Words that never count as categories (for example the library name). */
  ignore?: string[];
}

export function classifyCategory(evidence: CategoryEvidence): Classified<string> | null {
  const ignore = new Set((evidence.ignore ?? []).map((w) => w.toLowerCase()));
  ignore.add('ui');
  ignore.add('components');
  ignore.add('component');

  // Icon sets declare icon taxonomy categories ("cursors", "text") that do not
  // describe a UI component category, so an icons directory decides first.
  const iconDirectory = (evidence.directories ?? []).find((d) => DIRECTORY_CATEGORIES[d.toLowerCase()] === 'icon');
  if (iconDirectory) return { value: 'icon', provenance: 'inferred', basis: `directory "${iconDirectory}"` };

  for (const declared of evidence.declared ?? []) {
    const value = declared.trim().toLowerCase();
    if (!value || ignore.has(value)) continue;
    const mapped = DIRECTORY_CATEGORIES[value] ?? matchCategory(wordsOf(value))?.category ?? null;
    if (mapped) return { value: mapped, provenance: 'extracted', basis: `declared category "${declared}"` };
  }

  let directoryCategory: Classified<string> | null = null;
  for (const directory of evidence.directories ?? []) {
    const key = directory.toLowerCase();
    if (key in DIRECTORY_CATEGORIES) {
      const value = DIRECTORY_CATEGORIES[key];
      if (value) directoryCategory = { value, provenance: 'inferred', basis: `directory "${directory}"` };
      break;
    }
  }
  // A specific directory category beats name words; `animation` is too generic to.
  if (directoryCategory && directoryCategory.value !== 'animation') return directoryCategory;

  const fromName = matchCategory([...wordsOf(evidence.name), ...wordsOf(evidence.title ?? '')]);
  if (fromName) return { value: fromName.category, provenance: 'inferred', basis: `name contains "${fromName.word}"` };
  if (directoryCategory) return directoryCategory;

  if (evidence.description) {
    const fromDescription = matchCategory(wordsOf(evidence.description).slice(0, 25));
    if (fromDescription) {
      return { value: fromDescription.category, provenance: 'inferred', basis: `description mentions "${fromDescription.word}"` };
    }
  }
  return null;
}

export function detectFramework(input: {
  extensions: string[];
  packages: string[];
  hasJsx: boolean;
  fromRegistry: boolean;
}): Classified<Framework> {
  const ext = new Set(input.extensions);
  const pkgs = new Set(input.packages);
  if (ext.has('.vue')) return { value: 'vue', provenance: 'extracted', basis: '.vue file' };
  if (ext.has('.svelte')) return { value: 'svelte', provenance: 'extracted', basis: '.svelte file' };
  if (pkgs.has('solid-js')) return { value: 'solid', provenance: 'extracted', basis: 'imports solid-js' };
  if (pkgs.has('@angular/core')) return { value: 'angular', provenance: 'extracted', basis: 'imports @angular/core' };
  if (pkgs.has('vue')) return { value: 'vue', provenance: 'extracted', basis: 'imports vue' };
  if (pkgs.has('react') || pkgs.has('react-dom') || pkgs.has('next')) {
    return { value: 'react', provenance: 'extracted', basis: 'imports react' };
  }
  if (input.hasJsx && (ext.has('.tsx') || ext.has('.jsx'))) {
    return { value: 'react', provenance: 'inferred', basis: 'JSX in .tsx/.jsx file without an explicit react import' };
  }
  if (input.fromRegistry) return { value: 'react', provenance: 'inferred', basis: 'shadcn registry items target React' };
  if (ext.has('.astro')) return { value: 'unknown', provenance: 'inferred', basis: 'astro component' };
  if (ext.has('.css') && ext.size === 1) return { value: 'html', provenance: 'inferred', basis: 'CSS only' };
  return { value: 'unknown', provenance: 'inferred', basis: 'no framework signal found' };
}

export function detectStyling(input: { packages: string[]; files: string[]; text: string; hasCssVars?: boolean }): string[] {
  const styling = new Set<string>();
  const pkgs = new Set(input.packages);
  if (input.files.some((f) => /\.module\.(css|scss|sass|less)$/.test(f))) styling.add('css-modules');
  if (input.files.some((f) => /\.(css|scss|sass|less)$/.test(f) && !/\.module\./.test(f))) styling.add('css');
  if (pkgs.has('styled-components')) styling.add('styled-components');
  if (pkgs.has('@emotion/react') || pkgs.has('@emotion/styled')) styling.add('emotion');
  if (pkgs.has('tailwind-merge') || pkgs.has('class-variance-authority') || pkgs.has('clsx') || input.hasCssVars) {
    styling.add('tailwind');
  } else if (/className=\{?["'`][^"'`]*\b(?:flex|grid|px-\d|py-\d|text-(?:sm|lg|xs)|rounded(?:-\w+)?|bg-\w+-\d{2,3})\b/.test(input.text)) {
    styling.add('tailwind');
  } else if (/\bcn\(/.test(input.text)) {
    styling.add('tailwind');
  }
  if (/style=\{\{/.test(input.text) && styling.size === 0) styling.add('inline-styles');
  return [...styling].sort();
}
