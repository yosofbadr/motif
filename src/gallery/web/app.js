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
import { categoryTitle, frameworkChoices, frameworkName, shortlistAuthor, shortlistTitle } from './text.js';

const SEARCH_DELAY = 60;
const STORED_FRAMEWORK = 'motif-framework';
const search = $('#search');

let libraries = { sources: [], categories: [], frameworks: [] };
let shortlists = [];
/** What the grid shows: `{ library, category, favourites }`, each optional. */
let filter = {};
/** Narrows every place, and stays between visits. Empty for every framework. */
let framework = localStorage.getItem(STORED_FRAMEWORK) ?? '';
/** Behind the preview: null for the grid, or `{ id }` for a shortlist, or for all of them without an id. */
let place = null;

const libraryOf = (id) => libraries.sources.find((source) => source.id === id);
const libraryName = (id) => libraryOf(id)?.name ?? id;
const chosenFramework = () => frameworkName(framework.split(',')[0]);

/** Inside one library its name says nothing, so its tiles show the category. They name the framework while the grid mixes several. */
function noteFor(row) {
  const from = filter.library ? row.category && categoryTitle(row.category) : libraryName(row.sourceId);
  const isMixed = !framework && frameworkChoices(libraries.frameworks).length > 1;
  return [from, isMixed && frameworkName(row.framework)].filter(Boolean).join(', ');
}

const grid = new Grid($('#grid'), $('#sentinel'), {
  describe: (row) => ({ dye: libraryOf(row.sourceId)?.dye, note: noteFor(row), chosen: draft.has(row.id) }),
  onResults(latest) {
    showCount(latest);
    showSteps();
  },
  onAction: (action, row) => (action === 'favourite' ? toggleFavourite(row) : draft.toggle(row)),
});

const preview = new Preview({
  describe: (sourceId) => ({ dye: libraryOf(sourceId)?.dye, library: libraryName(sourceId) }),
  isChosen: (id) => draft.has(id),
  onFavourite: toggleFavourite,
  onShortlist: (component) => draft.toggle(component),
  onFilter(next) {
    preview.close();
    select(next);
  },
  onClose(id) {
    if (componentInHash(location.hash)) history.pushState(null, '', place ? shortlistHash(place.id) : location.pathname);
    dropUnstarred();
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
  describe: (sourceId) => ({ dye: libraryOf(sourceId)?.dye, library: libraryName(sourceId) }),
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
    dropUnstarred();
  } catch (error) {
    mark(favourite);
    report(error);
  }
}

/** Not while a component is open, so that a second click on its star puts it back. */
function dropUnstarred() {
  if (filter.favourites && !preview.id) grid.keep((row) => row.favourite);
}

// Grid

/** Why the grid is empty, and a button that helps. */
function emptyMessage() {
  const text = search.value.trim();
  if (!libraries.sources.length) return canChange() ? ['No libraries yet. Start with a popular one, or use your own.', 'Add library', openAddLibrary] : ['No libraries yet. Add one with "motif add", followed by a GitHub repository or a registry URL.'];
  if (text) {
    const isNarrowed = framework || Object.values(filter).some(Boolean);
    return isNarrowed ? [`Nothing here matches "${text}".`, 'Search every library', () => { chooseFramework(''); select({}); }] : [`Nothing matches "${text}". Describe what it does, such as "typing effect".`];
  }
  if (framework) return [`Nothing here is made for ${chosenFramework()}.`, 'Show every framework', () => chooseFramework('')];
  if (filter.favourites) return [canChange() ? 'No favourites yet. Star a component and it appears here.' : 'No favourites yet. Star a component with "motif fav add", followed by its ID.'];
  return ['No components here.'];
}

function showMessage(text, label, onclick) {
  $('#message').replaceChildren(h('p', {}, text), label ? h('button', { type: 'button', class: 'button', onclick }, label) : '');
  $('#message').hidden = false;
}

let results = { total: 0 };
let searchTimer = null;

function showCount(latest = results) {
  results = latest;
  if (place) return;
  const { total, atLeast, error } = results;
  $('#count').textContent = error ? '' : `${total.toLocaleString('en')}${atLeast ? '+' : ''} ${total === 1 ? 'component' : 'components'}`;
  if (error) showMessage([error.message, error.hint].filter(Boolean).join(' '), 'Try again', libraries.sources.length ? refresh : () => location.reload());
  else if (!total) showMessage(...emptyMessage());
  else $('#message').hidden = true;
}

function gridTitle() {
  if (filter.favourites) return 'Favourites';
  const library = libraryOf(filter.library)?.name;
  const category = filter.category && categoryTitle(filter.category);
  if (library && category) return `${category} in ${library}`;
  return library ?? category ?? 'All components';
}

let searching = Promise.resolve();

function refresh() {
  clearTimeout(searchTimer);
  searchTimer = null;
  searching = grid.show({ q: search.value.trim(), library: filter.library, category: filter.category, framework, favourites: filter.favourites ? 1 : undefined });
  return searching;
}

async function chooseFramework(next) {
  framework = next;
  localStorage.setItem(STORED_FRAMEWORK, next);
  refresh();
  try {
    await loadLibraries();
    showPlace();
  } catch (error) {
    report(error);
  }
}

function showFrameworks() {
  const choices = frameworkChoices(libraries.frameworks);
  $('#framework').hidden = Boolean(place) || choices.length < 2;
  $('#framework').replaceChildren(...[{ name: 'Every framework', value: '' }, ...choices].map(({ name, value }) => h('option', { value, selected: value === framework }, name)));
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
  showFrameworks();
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
  $('#message').hidden = true;
  if (shortlist) {
    shortlistPage.show(shortlist);
    shortlistPage.resume();
    return;
  }
  shortlistPage.hide();
  if (place.id) showMessage('This shortlist is gone. It may have been deleted since the link was made.');
  else if (shortlists.length) $('#shortlists').append(...shortlistRows(shortlists));
  else showMessage('No shortlists yet. Ask your coding agent to propose a few components, or add some from the grid. They appear here side by side, running, for you to pick from.');
}

/** Show what the address says: a component over whatever was open, a shortlist, or the grid. */
function route() {
  const id = componentInHash(location.hash);
  if (id) {
    if (id === preview.id) return;
    grid.pause();
    shortlistPage.pause();
    preview.open(id);
    showSteps();
    return;
  }
  const next = shortlistsInHash(location.hash);
  if (next?.id !== place?.id || Boolean(next) !== Boolean(place)) scrollTo(0, 0);
  place = next;
  if (preview.id) preview.close();
  else showPlace();
}

const stepIndex = () => grid.rows.findIndex((row) => row.id === preview.id);

/** A component opened from a link or a shortlist may not be among the results. */
function showSteps() {
  $('#steps').hidden = stepIndex() < 0;
}

function step(offset) {
  const { rows } = grid;
  const at = stepIndex();
  const next = at < 0 ? undefined : rows[at + offset];
  if (at + offset >= rows.length - 1) grid.loadMore();
  if (!next) return;
  // Replaced, so that Back returns to the grid and not through every component seen on the way.
  history.replaceState(null, '', componentHash(next.id));
  route();
}

// Changes

/** The index knows a library by its ID. The catalog has its proper name, "React Bits". */
async function loadLibraries() {
  const asked = framework;
  const [index, catalog] = await Promise.all([getJson('/api/libraries', { framework }), getJson('/api/catalog')]);
  if (asked !== framework) return;
  // The last library in that framework was removed.
  if (framework && !frameworkChoices(index.frameworks).some(({ value }) => value === framework)) {
    framework = '';
    localStorage.removeItem(STORED_FRAMEWORK);
    return loadLibraries();
  }
  const names = new Map(catalog.entries.filter((entry) => entry.installed).map((entry) => [entry.installed.sourceId, entry.name]));
  libraries = { ...index, sources: index.sources.map((source) => ({ ...source, name: names.get(source.id) ?? source.name })) };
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

function openAddLibrary() {
  $('#sidebar').hidePopover();
  addLibrary.open();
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
  if (JSON.stringify(libraries) !== before) showIndex(Boolean(filter.library));
}

/** Show an index that changed. New results start at the top, so a reader who is among the old ones keeps them, unless `always`. */
function showIndex(always) {
  const isGone = filter.library && !libraryOf(filter.library);
  if (isGone) filter = {};
  const isReading = scrollY >= 200 || $('#grid').contains(document.activeElement);
  if (always || isGone || !isReading || !libraries.sources.length) refresh();
  if (!preview.id) showPlace();
}

/** Pick up what an agent, the app or the command line changed. */
async function catchUp() {
  if (document.hidden || jobs.current) return;
  try {
    const before = JSON.stringify(libraries.sources);
    const listsBefore = JSON.stringify(shortlists);
    await loadLibraries();
    ({ shortlists } = await getJson('/api/shortlists', { limit: 100 }));
    if (JSON.stringify(libraries.sources) !== before) showIndex();
    else if (!preview.id && JSON.stringify(shortlists) !== listsBefore) showPlace();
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
    if (key === 'Enter' && target === search && !event.isComposing) openResults();
    return;
  }
  if (key === '/') {
    event.preventDefault();
    if (preview.id) preview.close();
    search.focus();
  } else if (preview.id) {
    if (!event.repeat && preview.key(key)) event.preventDefault();
    // Not on repeat: a held key would start every component on the way.
    if (key === 'ArrowLeft' && !event.repeat) step(-1);
    if (key === 'ArrowRight' && !event.repeat) step(1);
  } else if (place) {
    if (/^[1-8]$/.test(key)) shortlistPage.chooseAt(key - 1);
  } else if (key.startsWith('Arrow') && (target === document.body || $('#grid').contains(target))) {
    event.preventDefault();
    grid.move(key);
  } else if (key === ' ' && target.matches('.tile a')) {
    event.preventDefault();
    target.click();
  }
}

function runSearch() {
  if (place) openGrid();
  return refresh();
}

/** Enter goes to the best match, also when the search is still running. */
async function openResults() {
  await (searchTimer || place ? runSearch() : searching);
  if (document.activeElement === search) grid.focusFirst();
}

search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, SEARCH_DELAY);
});
$('#framework').addEventListener('change', ({ target }) => chooseFramework(target.value));
$('#previous').addEventListener('click', () => step(-1));
$('#next').addEventListener('click', () => step(1));
$('#add-button').addEventListener('click', openAddLibrary);
addEventListener('keydown', onKey);
addEventListener('hashchange', route);
addEventListener('visibilitychange', catchUp);
// Back from the terminal or the editor beside it, where an agent may have proposed something.
addEventListener('focus', catchUp);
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
  showCount({ total: 0, error });
}
