import { AddLibrary } from './add-library.js';
import { canChange, checkKey, getJson, post, takeKey } from './api.js';
import { $, h } from './dom.js';
import { Draft } from './draft.js';
import { Grid } from './grid.js';
import { Jobs } from './jobs.js';
import { confirm, notify, report } from './notice.js';
import { Preview } from './preview.js';
import { componentHash, componentInHash, shortlistHash, shortlistsInHash } from './route.js';
import { ShortlistPage, shortlistRows } from './shortlists.js';
import { sidebarRows } from './sidebar.js';
import { categoryTitle, shortlistAuthor, shortlistTitle } from './text.js';

const SEARCH_DELAY = 140;
const search = $('#search');

let libraries = { sources: [], categories: [] };
let shortlists = [];
/** What the grid shows: `{ library, category, favourites }`, each optional. */
let filter = {};
/** Behind the preview: null for the grid, or `{ id }` for a shortlist, or for all of them without an id. */
let place = null;

const libraryOf = (id) => libraries.sources.find((source) => source.id === id);

const grid = new Grid($('#grid'), $('#sentinel'), {
  // Inside one library its name says nothing, so its tiles show the category.
  describe: (row) => ({
    dye: libraryOf(row.sourceId)?.dye,
    note: filter.library ? row.category && categoryTitle(row.category) : row.library,
    chosen: draft.has(row.id),
  }),
  onResults: showCount,
  onAction: (action, row) => (action === 'favourite' ? toggleFavourite(row) : draft.toggle(row)),
});

const preview = new Preview({
  dyeOf: (sourceId) => libraryOf(sourceId)?.dye,
  isChosen: (id) => draft.has(id),
  onFavourite: toggleFavourite,
  onShortlist: (component) => draft.toggle(component),
  onClose(id) {
    if (componentInHash(location.hash)) history.pushState(null, '', place ? shortlistHash(place.id) : location.pathname);
    showPlace();
    // The / key closes the preview on its way to the search field.
    if (!place && document.activeElement !== search) grid.focus(id);
  },
});

const draft = new Draft({
  onChange(id, chosen) {
    grid.mark(id, { chosen });
    preview.mark(id, { chosen });
  },
  async onCreate(id) {
    await loadShortlists();
    location.hash = shortlistHash(id);
  },
});

const shortlistPage = new ShortlistPage($('#shortlists'), {
  describe: (sourceId) => ({ dye: libraryOf(sourceId)?.dye, library: libraryOf(sourceId)?.name }),
  onDecide: loadShortlists,
});

const jobs = new Jobs({ onChange: showJob, onEnd: finishJob });
const addLibrary = new AddLibrary(jobs);

async function toggleFavourite({ id, favourite }) {
  const mark = (on) => {
    grid.mark(id, { favourite: on });
    preview.mark(id, { favourite: on });
  };
  mark(!favourite);
  try {
    await post('/api/favourite', { id, favourite: !favourite });
  } catch (error) {
    mark(favourite);
    report(error);
  }
}

// Grid

function emptyMessage() {
  if (!libraries.sources.length) return canChange() ? 'No libraries yet. Choose "Add library" to start with a popular one, or to use your own.' : 'No libraries yet. Add one with "motif add", followed by a GitHub repository or a registry URL.';
  if (search.value.trim()) return `Nothing matches "${search.value.trim()}".`;
  if (filter.favourites) return canChange() ? 'No favourites yet. Star a component and it appears here.' : 'No favourites yet. Star a component with "motif fav add", followed by its ID.';
  return 'No components here.';
}

let results = { total: 0 };

function showCount(latest = results) {
  results = latest;
  if (place) return;
  const { total, atLeast, error } = results;
  $('#count').textContent = error ? '' : `${total.toLocaleString('en')}${atLeast ? '+' : ''} ${total === 1 ? 'component' : 'components'}`;
  $('#message').textContent = error ?? emptyMessage();
  $('#message').hidden = !error && total > 0;
}

function gridTitle() {
  if (filter.favourites) return 'Favourites';
  const library = libraryOf(filter.library)?.name;
  const category = filter.category && categoryTitle(filter.category);
  if (library && category) return `${category} in ${library}`;
  return library ?? category ?? 'All components';
}

function refresh() {
  return grid.show({ q: search.value.trim(), library: filter.library, category: filter.category, favourites: filter.favourites ? 1 : undefined });
}

function select(next) {
  filter = next;
  openGrid();
  refresh();
}

/** Leave the shortlists for the grid. */
function openGrid() {
  if (place) history.pushState(null, '', location.pathname);
  place = null;
  $('#sidebar').hidePopover();
  showPlace();
}

// Places

const action = (label, onclick) => h('button', { type: 'button', class: 'button change', onclick, disabled: Boolean(jobs.current) }, label);

function libraryActions(library) {
  return [
    library.origin.startsWith('https://') ? h('a', { class: 'button', href: library.origin, target: '_blank', rel: 'noopener noreferrer' }, 'Open website') : null,
    action('Update', () => jobs.start('update', { id: library.id }).catch(report)),
    action('Remove', () => removeLibrary(library)),
  ].filter(Boolean);
}

function drawSidebar() {
  const nav = $('#nav');
  const focused = [...nav.children].indexOf(document.activeElement);
  const waiting = shortlists.filter((shortlist) => shortlist.status === 'pending').length;
  nav.replaceChildren(...sidebarRows({ ...libraries, waiting }, place ? null : filter, { select, openShortlists: () => { location.hash = shortlistHash(); $('#sidebar').hidePopover(); } }));
  nav.children[focused]?.focus();
}

function showPlace() {
  const shortlist = place?.id ? shortlists.find(({ id }) => id === place.id) : null;
  const library = !place && libraryOf(filter.library);
  $('#grid').hidden = $('#sentinel').hidden = Boolean(place);
  $('#shortlists').hidden = !place;
  $('#up').hidden = !place?.id;
  $('#place-actions').replaceChildren(...(shortlist ? [action('Delete', () => removeShortlist(shortlist))] : library ? libraryActions(library) : []));
  drawSidebar();
  if (!place) {
    shortlistPage.hide();
    $('#title').textContent = gridTitle();
    showCount();
    grid.resume();
    return;
  }

  grid.pause();
  $('#count').textContent = shortlist ? shortlistAuthor(shortlist) : '';
  $('#title').textContent = shortlist ? shortlistTitle(shortlist) : 'Shortlists';
  $('#message').hidden = Boolean(shortlist) || (!place.id && shortlists.length > 0);
  if (shortlist) {
    shortlistPage.show(shortlist);
    shortlistPage.resume();
    return;
  }
  shortlistPage.hide();
  if (place.id) $('#message').textContent = 'This shortlist is gone. It may have been deleted since the link was made.';
  else if (shortlists.length) $('#shortlists').append(...shortlistRows(shortlists));
  else $('#message').textContent = 'No shortlists yet. Ask your coding agent to propose a few components, or add some from the grid. They appear here side by side, running, for you to pick from.';
}

/** Show what the address says: a component over whatever was open, a shortlist, or the grid. */
function route() {
  const id = componentInHash(location.hash);
  if (id) {
    if (id === preview.id) return;
    grid.pause();
    shortlistPage.pause();
    preview.open(id);
    return;
  }
  const next = shortlistsInHash(location.hash);
  if (next?.id !== place?.id || Boolean(next) !== Boolean(place)) scrollTo(0, 0);
  place = next;
  if (preview.id) preview.close();
  else showPlace();
}

function step(offset) {
  const { rows } = grid;
  const at = rows.findIndex((row) => row.id === preview.id);
  const next = at < 0 ? undefined : rows[at + offset];
  if (at + offset >= rows.length - 1) grid.loadMore();
  if (!next) return;
  // Replaced, so that Back returns to the grid and not through every component seen on the way.
  history.replaceState(null, '', componentHash(next.id));
  route();
}

// Changes

async function loadLibraries() {
  libraries = await getJson('/api/libraries');
}

async function loadShortlists() {
  ({ shortlists } = await getJson('/api/shortlists', { limit: 100 }));
  if (!preview.id) showPlace();
}

async function removeShortlist(shortlist) {
  if (!await confirm({ title: `Delete "${shortlistTitle(shortlist)}"?`, text: 'Its options and your decision are deleted. The components stay in their libraries.', action: 'Delete' })) return;
  try {
    await post('/api/shortlists/remove', { id: shortlist.id });
    history.replaceState(null, '', shortlistHash());
    place = { id: null };
    await loadShortlists();
  } catch (error) {
    report(error);
  }
}

async function removeLibrary({ id, name, type }) {
  const text = type === 'local' ? 'Its components leave Motif. The folder itself is not touched.' : "Its components and Motif's downloaded copy are deleted. You can add it again later.";
  if (await confirm({ title: `Remove ${name}?`, text, action: 'Remove' })) jobs.start('remove', { id }).catch(report);
}

function showJob() {
  $('#job').textContent = jobs.current?.title ?? '';
  $('#job').hidden = !jobs.current;
  $('#add-button').hidden = Boolean(jobs.current);
  for (const button of $('#place-actions').querySelectorAll('button')) button.disabled = Boolean(jobs.current);
  addLibrary.show();
}

async function finishJob(job) {
  if (job.status === 'failed') notify(job.error, job.hint);
  const before = JSON.stringify(libraries);
  await loadLibraries().catch(report);
  addLibrary.refresh();
  if (JSON.stringify(libraries) === before) return;
  if (filter.library && !libraryOf(filter.library)) filter = {};
  // New results start at the top, so a reader who has scrolled keeps the old ones.
  if (scrollY < 200 || filter.library || !libraries.sources.length) refresh();
  if (!preview.id) showPlace();
}

/** Pick up what an agent, the app or the command line changed. */
async function catchUp() {
  if (document.hidden || jobs.current) return;
  try {
    const before = JSON.stringify([libraries, shortlists]);
    await loadLibraries();
    ({ shortlists } = await getJson('/api/shortlists', { limit: 100 }));
    if (!preview.id && JSON.stringify([libraries, shortlists]) !== before) showPlace();
  } catch {
    // The server is gone. The next thing the reader does says so.
  }
}

// Keyboard

function onKey(event) {
  const { key, target } = event;
  if (event.metaKey || event.ctrlKey || event.altKey || $('dialog[open]:not(#preview)')) return;
  if (target.matches('input:not([type="radio"]), select')) {
    if (key === 'Escape' && !target.value) target.blur();
    return;
  }
  if (key === '/') {
    event.preventDefault();
    if (preview.id) preview.close();
    search.focus();
  } else if (preview.id) {
    if (key === 'ArrowLeft') step(-1);
    if (key === 'ArrowRight') step(1);
  } else if (place) {
    if (/^[1-8]$/.test(key)) shortlistPage.chooseAt(key - 1);
  } else if (key.startsWith('Arrow') && grid.move(key)) {
    event.preventDefault();
  }
}

let searchTimer;
search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (place) openGrid();
    refresh();
  }, SEARCH_DELAY);
});
$('#previous').addEventListener('click', () => step(-1));
$('#next').addEventListener('click', () => step(1));
$('#add-button').addEventListener('click', () => {
  $('#sidebar').hidePopover();
  addLibrary.open();
});
addEventListener('keydown', onKey);
addEventListener('hashchange', route);
addEventListener('visibilitychange', catchUp);
// The server stops when nobody asks it for anything, so an open page keeps asking.
setInterval(() => (document.hidden ? fetch('/api/ping').catch(() => {}) : catchUp()), 60_000);

takeKey();
try {
  const lists = getJson('/api/shortlists', { limit: 100 });
  await Promise.all([checkKey(), loadLibraries()]);
  ({ shortlists } = await lists);
  refresh();
  place = shortlistsInHash(location.hash);
  showPlace();
  route();
  jobs.join().catch(() => {});
} catch (error) {
  showCount({ total: 0, error: error.message });
}
