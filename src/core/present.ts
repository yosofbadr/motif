import type { Motif } from './motif.js';

/** JSON shape of `inspect` without --full: drops search text and long lists. */
export function conciseInspect(data: ReturnType<Motif['inspect']>) {
  const { component: x, source, licenseGuidance } = data;
  return {
    id: x.id,
    name: x.name,
    library: x.library,
    source: { id: source.id, type: source.type, origin: source.origin, revision: source.revision },
    description: x.description,
    descriptionBasis: x.descriptionBasis,
    category: x.category,
    framework: x.framework,
    language: x.language,
    styling: x.styling,
    license: x.license,
    licenseGuidance,
    animation: x.animation,
    dependencies: x.dependencies,
    tags: x.tags.slice(0, 20),
    files: x.files.map((f) => ({ path: f.path, role: f.role, label: f.label, embedded: Boolean(f.embedded), license: f.license })),
    variants: x.variants.map((v) => ({ name: v.name, label: v.label })),
    examples: x.examples.slice(0, 6).map((f) => f.path),
    docs: x.docs.map((d) => ({ path: d.path, title: d.title })),
    api: { exports: x.api.exports.filter((e) => e.kind === 'component' || e.kind === 'hook'), props: x.api.props.slice(0, 2) },
    detection: { method: x.detection.method, confidence: x.detection.confidence },
    upstreamUrl: x.upstreamUrl,
    preview: data.preview,
    poster: data.poster,
    favourite: data.favourite,
    demoUrl: data.demo?.url ?? null,
  };
}
