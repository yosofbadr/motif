import { h, icon } from './dom.js';
import { categoryTitle } from './text.js';

const sum = (items) => items.reduce((total, item) => total + item.count, 0);

function row({ label, count, mark, current, hint, onclick }) {
  return h('button', { type: 'button', class: 'nav-row', 'aria-current': current && 'true', title: hint, onclick },
    mark,
    h('span', { class: 'nav-label' }, label),
    count === undefined ? null : h('span', { class: 'nav-count' }, count.toLocaleString('en')));
}

/** Categories by name, so that they keep their place when the counts change. Of one library, or of all together. */
function categoryCounts(categories, library) {
  const counts = new Map();
  for (const { sourceId, category, count } of categories) {
    if (!library || sourceId === library) counts.set(category, (counts.get(category) ?? 0) + count);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * The whole sidebar. `filter` is what the grid shows, or null when the
 * shortlists are open. `select(filter)` shows the grid with another filter.
 */
export function sidebarRows({ sources, categories, waiting }, filter, { select, openShortlists }) {
  const { library, category, favourites } = filter ?? {};
  const counts = categoryCounts(categories, library);
  return [
    row({ label: 'All components', count: sum(sources), mark: icon('all'), current: filter && !library && !category && !favourites, onclick: () => select({}) }),
    row({ label: 'Favourites', mark: icon('star'), current: favourites, onclick: () => select({ favourites: true }) }),
    row({ label: 'Shortlists', count: waiting || undefined, mark: icon('shortlists'), current: !filter, hint: waiting ? `${waiting} waiting for you` : undefined, onclick: openShortlists }),
    sources.length > 0 && h('h2', {}, 'Libraries'),
    ...sources.map((source) => row({
      label: source.name,
      count: source.count,
      mark: h('span', { class: 'swatch', 'data-dye': source.dye }),
      current: library === source.id,
      hint: source.statusMessage,
      onclick: () => select({ library: source.id }),
    })),
    counts.length > 0 && h('h2', {}, 'Categories'),
    // Choosing the current category again widens the list to the whole library.
    ...counts.map(([name, count]) => row({
      label: categoryTitle(name),
      count,
      current: category === name,
      onclick: () => select({ library, category: category === name ? undefined : name }),
    })),
  ].filter(Boolean);
}
