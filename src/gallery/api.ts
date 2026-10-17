import type { Motif } from '../core/motif.js';
import { isPermissive } from '../core/analysis/license.js';
import { IndexCache } from '../core/storage/index-cache.js';
import { hasRenderableFile } from '../core/render/index.js';
import { plainName, primaryProps } from '../core/render/samples.js';
import type { SearchFilters, SearchResult, Shortlist, ShortlistOrigin, ShortlistStatus, StoredComponent } from '../shared/types.js';

/**
 * The gallery's JSON API. Each route turns query parameters into plain data,
 * and none of them changes the index; `actions.ts` does that. The web page and
 * the macOS app read it. The app also reads files on disk, which is why rows
 * carry absolute paths.
 */
export type ApiRoute = (query: URLSearchParams) => unknown;

/** Sound components have nothing to look at. */
const HIDDEN_CATEGORIES = ['sound'];
const PAGE_SIZE = 48;
const SIMILAR_SIZE = 12;

function list(value: string | null): string[] | undefined {
  const items = (value ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  return items.length ? items : undefined;
}

export function int(value: string | null, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

export function apiRoutes(motif: Motif): Record<string, ApiRoute> {
  const known = new IndexCache<string, boolean>(motif.store);
  const renderable = (id: string): boolean =>
    known.get(id, () => {
      const component = motif.store.getComponent(id);
      return component !== null && hasRenderableFile(component);
    });

  const row = (r: SearchResult) => ({
    id: r.id,
    name: r.name,
    library: r.library,
    sourceId: r.sourceId,
    description: r.description,
    category: r.category,
    framework: r.framework,
    license: r.license,
    licenseRestricted: r.licenseRestricted,
    engines: r.engines,
    copies: r.copies,
    renderable: renderable(r.id),
    favourite: r.favourite,
    poster: r.poster !== null,
    clip: r.preview !== null,
    posterPath: r.poster,
    clipPath: r.preview,
    thumbnailPath: motif.previews.thumbnailTarget(r.id),
    demoUrl: r.demoUrl,
    upstreamUrl: r.upstreamUrl,
  });

  const shortlist = (entry: Shortlist, demoUrl: (id: string) => string | null) => ({
    ...entry,
    items: entry.items.map((item) => ({
      ...item,
      sourceId: item.componentId.split('/')[0],
      renderable: renderable(item.componentId),
      thumbnailPath: motif.previews.thumbnailTarget(item.componentId),
      demoUrl: demoUrl(item.componentId),
    })),
  });

  return {
    '/api/libraries': (query) => {
      const { sources: counts, categories, frameworks } = motif.categories({ excludeCategory: HIDDEN_CATEGORIES, framework: list(query.get('framework')) });
      const count = new Map(counts.map((s) => [s.id, s.count]));
      return {
        sources: motif.listSources().map((s) => ({
          id: s.id,
          name: s.name,
          count: count.get(s.id) ?? 0,
          type: s.type,
          origin: s.origin,
          license: s.license ? (s.license.spdx ?? s.license.name) : null,
          licenseRestricted: s.license != null && !isPermissive(s.license),
          status: s.status,
          statusMessage: s.statusMessage,
          indexedAt: s.indexedAt,
          dye: s.dye,
        })),
        categories,
        frameworks,
      };
    },

    '/api/search': async (query) => {
      const text = query.get('q') ?? '';
      const filters: SearchFilters = {
        library: list(query.get('library')),
        category: list(query.get('category')),
        framework: list(query.get('framework')),
        excludeCategory: HIDDEN_CATEGORIES,
        favourites: query.get('favourites') === '1' || undefined,
        hasPreview: query.get('clips') === '1' || undefined,
      };
      const response = motif.search(text, filters, {
        limit: int(query.get('limit'), PAGE_SIZE, 1, 100),
        offset: int(query.get('offset'), 0, 0, 100_000),
        semantic: await motif.embedQuery(text, { wait: false, load: query.get('load') === '1' }),
      });
      return { total: response.total, totalIsLowerBound: response.totalIsLowerBound, notes: response.notes, results: response.results.map(row) };
    },

    '/api/similar': (query) => {
      const target = motif.getComponent(query.get('id') ?? '');
      const limit = int(query.get('limit'), SIMILAR_SIZE, 1, 100);
      const name = plainName(target.name);
      const { results } = motif.similar(target.id, { excludeCategory: HIDDEN_CATEGORIES }, { limit: Math.min(100, limit + 12) });
      return { results: results.filter((r) => plainName(r.name) !== name).slice(0, limit).map(row) };
    },

    '/api/component': (query) => {
      const { component: c, licenseGuidance, preview, poster, favourite, demo } = motif.inspect(query.get('id') ?? '');
      const packages = c.dependencies.runtime.map((d) => d.name);
      const toInstall = packages.filter((name) => name !== 'react' && name !== 'react-dom');
      return {
        id: c.id,
        name: c.name,
        library: c.library,
        sourceId: c.sourceId,
        description: c.description,
        category: c.category?.value ?? null,
        framework: c.framework.value,
        engines: c.animation?.engines ?? [],
        tags: c.tags.map((t) => t.value),
        styling: c.styling,
        license: c.license?.name ?? null,
        licenseRestricted: c.license != null && !isPermissive(c.license),
        licenseGuidance,
        dependencies: { runtime: packages, registry: c.dependencies.registry },
        variants: c.variants.map((v) => ({ name: v.name, label: v.label })),
        props: primaryProps(c).map((p) => ({ name: p.name, type: p.type ?? null, default: p.defaultValue ?? null, required: !p.optional })),
        copies: motif.copiesOf(c),
        favourite,
        renderable: hasRenderableFile(c),
        poster: poster !== null,
        clip: preview !== null,
        posterPath: poster,
        clipPath: preview,
        thumbnailPath: motif.previews.thumbnailTarget(c.id),
        upstreamUrl: c.upstreamUrl,
        demoUrl: demo?.url ?? null,
        install: toInstall.length ? `npm install ${toInstall.join(' ')}` : null,
        entries: motif.renderEntries(c.id),
        files: c.files.map((f) => ({ path: f.path, label: f.label ?? null, upstreamUrl: f.upstreamUrl ?? null })),
      };
    },

    '/api/source': (query) => {
      const data = motif.readSource(query.get('id') ?? '', { variant: query.get('variant') || undefined });
      return {
        notice: data.notice,
        licenseGuidance: data.licenseGuidance,
        files: data.files.map((f) => ({ path: f.path, label: f.label ?? null, content: f.content, truncated: f.truncated, unavailable: f.unavailable ?? null })),
      };
    },

    '/api/shortlists': (query) => {
      const shortlists = motif.shortlists.list({
        status: list(query.get('status')) as ShortlistStatus[] | undefined,
        origin: list(query.get('origin')) as ShortlistOrigin[] | undefined,
        limit: int(query.get('limit'), 20, 1, 200),
        pendingFirst: true,
      });
      const demoUrl = motif.demoUrls();
      return { shortlists: shortlists.map((entry) => shortlist(entry, demoUrl)) };
    },

    '/api/catalog': () => ({
      entries: motif.catalog().map((e) => ({
        id: e.id,
        name: e.name,
        repository: e.repository,
        description: e.description,
        frameworks: e.frameworks,
        license: e.license,
        stars: e.stars,
        website: e.website,
        note: e.note ?? null,
        dye: e.dye,
        installed: e.installed,
      })),
    }),

    '/api/directory': async () => ({ libraries: await motif.directory() }),
  };
}
