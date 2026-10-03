import type { DemoRule } from './demos.js';
import { hashedDye, type Dye } from './dyes.js';

/**
 * Libraries motif knows well: open-source animation component collections
 * that index cleanly. `motif catalog` and the Raycast "Add Library" command
 * list them, and each `demo` rule maps a component to its page on the
 * library's docs site. Stars were counted in November 2026, for ordering.
 *
 * An entry is listed only when its repository is public, not archived, and
 * its licence was read by hand and allows use in your own products. Paid packs (Magic UI Pro,
 * Kokonut UI Pro) are separate products and are not in these repositories.
 */
export interface CatalogEntry {
  /** The source id `motif add <repository>` gives it. */
  id: string;
  name: string;
  repository: string;
  description: string;
  frameworks: string[];
  /** SPDX id, motif's label for MIT with the Commons Clause, or the name of a custom licence. */
  license: string;
  stars: number;
  website: string;
  /** Its colour in every motif front end. The eight most popular libraries all differ. */
  dye: Dye;
  /** Rules that map a component to its docs page. Empty when the site has no per-component page. */
  demo: DemoRule[];
  /** File filters `motif add` uses for this repository when you give none: only its components, not its website. */
  include?: string[];
  exclude?: string[];
  /** Something to know before using it. */
  note?: string;
}

const COMMONS_CLAUSE = 'The Commons Clause forbids selling or redistributing the components themselves.';

export const CATALOG: CatalogEntry[] = [
  {
    id: 'react-bits',
    name: 'React Bits',
    repository: 'https://github.com/DavidHDev/react-bits',
    description: 'Animated, interactive React components: text animations, backgrounds, cursors and WebGL effects.',
    frameworks: ['react'],
    license: 'MIT + Commons Clause',
    stars: 52400,
    website: 'https://reactbits.dev',
    dye: 'indigo',
    demo: [{ url: 'https://reactbits.dev/{path:-3}/{slug}', match: 'src/ts-tailwind/*/*/*' }],
    note: COMMONS_CLAUSE,
  },
  {
    id: 'magicui',
    name: 'Magic UI',
    repository: 'https://github.com/magicuidesign/magicui',
    description: 'Animated React components and effects for landing pages, built with Tailwind CSS and Motion.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 23400,
    website: 'https://magicui.design',
    dye: 'orchil',
    demo: [{ url: 'https://magicui.design/docs/components/{slug}', match: 'apps/www/registry/magicui/*' }],
  },
  {
    id: 'cult-ui',
    name: 'Cult UI',
    repository: 'https://github.com/nolly-studio/cult-ui',
    description: 'Animated shadcn/ui-style React components for design engineers, built with Tailwind CSS and Motion.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 7600,
    website: 'https://www.cult-ui.com',
    dye: 'walnut',
    demo: [{ url: 'https://www.cult-ui.com/docs/components/{slug}', match: 'apps/www/registry/default/ui/*' }],
  },
  {
    id: 'motion-primitives',
    name: 'Motion Primitives',
    repository: 'https://github.com/ibelick/motion-primitives',
    description: 'Animated React UI primitives and text effects built with Motion and Tailwind CSS.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 7000,
    website: 'https://motion-primitives.com',
    dye: 'verdigris',
    demo: [{ url: 'https://motion-primitives.com/docs/{slug}', match: 'components/core/*' }],
  },
  {
    id: 'transitions-dev',
    name: 'Transitions.dev',
    repository: 'https://github.com/Jakubantalik/transitions.dev',
    description: 'Small UI transitions (modals, menus, toasts, tabs, toggles, number swaps, text reveals) as self-contained React and CSS snippets.',
    frameworks: ['react', 'css'],
    license: 'Transitions.dev License',
    stars: 6400,
    website: 'https://transitions.dev',
    dye: 'madder',
    demo: [{ url: 'https://transitions.dev/detail.html?t={slug}', match: null }],
    note: 'A custom licence: free to use and modify in your own products, but not to republish the collection as a competing library. motif indexes only the free transitions; Pro transitions have no code in the repository.',
  },
  {
    id: 'animate-ui',
    name: 'Animate UI',
    repository: 'https://github.com/imskyleen/animate-ui',
    description: 'Animated React components, primitives and icons built with Tailwind CSS, Motion and the shadcn CLI.',
    frameworks: ['react', 'vue'],
    license: 'MIT + Commons Clause',
    stars: 5100,
    website: 'https://animate-ui.com',
    dye: 'woad',
    demo: [
      {
        url: 'https://animate-ui.com/docs/{path:-4}/{path:-3}/{path:-2}',
        match: 'apps/v1/apps/www/registry/{components,primitives}/*/*/index.*',
      },
    ],
    note: COMMONS_CLAUSE,
  },
  {
    id: 'libraries-dev',
    name: 'Libraries.dev',
    repository: 'https://github.com/Jakubantalik/Libraries.dev',
    description: 'Canvas and WebGL React effects: border beams, liquid gooey menus, metal text, thinking orbs, voice rings and image generation placeholders.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 4950,
    website: 'https://libraries.dev',
    dye: 'weld',
    demo: (
      [
        ['border-beam', 'beam'],
        ['bot-avatars', 'bots'],
        ['distortion-waves', 'waves'],
        ['img-fx', 'image'],
        ['liquid-gooey', 'gooey'],
        ['metal-fx', 'metal'],
        ['thinking-orbs', 'orbs'],
        ['voice-glow', 'voice'],
        ['voice-ring', 'voice-ring'],
      ] as const
    ).map(([pkg, page]) => ({ url: `https://libraries.dev/${page}.html`, match: `packages/${pkg}/src/**` })),
    // The site and its examples live beside the packages. MagnetKit is a
    // pointer-tracking model under its own licence (LICENSE-MODEL.md), not a visual component.
    include: ['packages/*/src/**'],
    exclude: ['packages/magnetkit-web/**', 'packages/liquid-gooey/src/filter.tsx'],
    note: 'One demo page per package, so components from the same package share a demo page.',
  },
  {
    id: 'vue-bits',
    name: 'Vue Bits',
    repository: 'https://github.com/DavidHDev/vue-bits',
    description: 'Vue port of React Bits: animated, interactive Vue components for text, backgrounds, cursors and effects.',
    frameworks: ['vue'],
    license: 'MIT + Commons Clause',
    stars: 4660,
    website: 'https://vue-bits.dev',
    dye: 'lichen',
    demo: [{ url: 'https://vue-bits.dev/{path:-3}/{path:-2}', match: 'src/content/*/*/*' }],
    note: COMMONS_CLAUSE,
  },
  {
    id: 'uilayouts',
    name: 'UI Layouts',
    repository: 'https://github.com/ui-layouts/uilayouts',
    description: 'Animated React components, effects and blocks (clip-path, carousels, drawers, text animations) built with Tailwind CSS and Motion.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 3870,
    website: 'https://www.ui-layouts.com',
    dye: 'madder',
    demo: [],
    note: 'Its docs pages group several components each, so motif has no demo page per component.',
  },
  {
    id: 'animata',
    name: 'Animata',
    repository: 'https://github.com/codse/animata',
    description: 'Copy-paste animation and interaction components for React (text effects, cards, backgrounds, widgets) built with Tailwind CSS.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 3000,
    website: 'https://animata.design',
    dye: 'orchil',
    demo: [{ url: 'https://animata.design/docs/{path:-2}/{path:-1}', match: 'animata/*/*.tsx' }],
  },
  {
    id: 'kokonutui',
    name: 'Kokonut UI',
    repository: 'https://github.com/kokonut-labs/kokonutui',
    description: 'Animated React components (AI chat inputs, cards, buttons, backgrounds) built with Tailwind CSS, shadcn/ui and Motion.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 2400,
    website: 'https://kokonutui.com',
    dye: 'walnut',
    // The site redirects /docs/components/{slug} to the page under its category.
    demo: [{ url: 'https://kokonutui.com/docs/components/{slug}', match: 'components/kokonutui/*' }],
  },
  {
    id: 'eldoraui',
    name: 'Eldora UI',
    repository: 'https://github.com/karthikmudunuri/eldoraui',
    description: 'Animated React components, blocks and templates built with Tailwind CSS and Motion.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 2000,
    website: 'https://www.eldoraui.site',
    dye: 'verdigris',
    demo: [{ url: 'https://www.eldoraui.site/docs/components/{slug}', match: 'apps/www/registry/eldoraui/*' }],
  },
  {
    id: 'luxe',
    name: 'Luxe',
    repository: 'https://github.com/guhrodrrigues/luxe',
    description: 'A small set of polished, animated React components (tabs, modals, buttons, inputs) built with Tailwind CSS and Motion.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 930,
    website: 'https://www.luxeui.com',
    dye: 'weld',
    demo: [{ url: 'https://www.luxeui.com/ui/{path:-1}', match: 'packages/react/src/components/*' }],
  },
  {
    id: 'indie-ui',
    name: 'Indie UI',
    repository: 'https://github.com/alibey-10/indie-ui',
    description: 'Animated React buttons, cards, loaders and text effects built with Tailwind CSS and Motion.',
    frameworks: ['react'],
    license: 'MIT',
    stars: 710,
    website: 'https://ui.indie-starter.dev',
    dye: 'indigo',
    demo: [],
    note: 'Its docs pages show a category each, so motif has no demo page per component.',
  },
];

/** A repository URL reduced to `host/owner/name`, for comparing origins. */
export function repositoryOf(origin: string): string {
  return origin
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

/** The catalog entry for a git origin, if it is one. */
export function knownLibrary(origin: string): CatalogEntry | undefined {
  const repository = repositoryOf(origin);
  return CATALOG.find((entry) => repositoryOf(entry.repository) === repository);
}

/** A source's colour: the catalog's choice for a library it knows, otherwise picked by the source id. */
export function dyeOf(source: { id: string; origin: string }): Dye {
  return knownLibrary(source.origin)?.dye ?? hashedDye(source.id);
}

/**
 * The file filters to add a source with: the user's own when they give any
 * (include, exclude or a subdirectory), otherwise the catalog entry's.
 */
export function sourceFilters(
  entry: CatalogEntry | undefined,
  own: { include?: string[]; exclude?: string[]; subdir?: string },
): { include?: string[]; exclude?: string[] } {
  if (own.include?.length || own.exclude?.length || own.subdir) {
    return { include: own.include?.length ? own.include : undefined, exclude: own.exclude?.length ? own.exclude : undefined };
  }
  return { include: entry?.include, exclude: entry?.exclude };
}
