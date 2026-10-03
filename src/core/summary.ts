import type { ComponentSummary } from '../shared/types.js';
import { isPermissive } from './analysis/license.js';
import type { PreviewLookup } from './previews.js';
import type { Store } from './storage/store.js';

/**
 * Current details of a component that a shortlist or favourite refers to.
 * The snapshot's name is used when the component is gone.
 */
export function summarize(store: Store, snapshot: { componentId: string; name: string; library: string }, previews: PreviewLookup): ComponentSummary {
  const component = store.getComponent(snapshot.componentId);
  const license = component?.license ?? null;
  return {
    componentId: snapshot.componentId,
    name: component?.name ?? snapshot.name,
    library: snapshot.library,
    available: component != null,
    description: component?.description ?? null,
    license: license ? (license.spdx ?? license.name) : component ? 'Unknown' : null,
    licenseRestricted: license != null && !isPermissive(license),
    framework: component?.framework.value ?? null,
    engines: component?.animation?.engines ?? [],
    upstreamUrl: component?.upstreamUrl ?? null,
    preview: previews.clip(snapshot.componentId),
    poster: previews.poster(snapshot.componentId),
  };
}
