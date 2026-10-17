import { getJson } from './api.js';
import { $, h } from './dom.js';
import { report } from './notice.js';
import { directoryMatches, isAddress, isFolder, popularMatches } from './text.js';

const stars = new Intl.NumberFormat('en', { notation: 'compact' });
const NEVER_RUNS = "It never runs a library's scripts or installs its packages.";

const link = (name, url) => (url && /^https?:/.test(url) ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, name) : name);

/** Popular libraries to add in one click, and a field that takes any other. */
export class AddLibrary {
  #dialog = $('#add-library');
  #field = $('#add-source');
  #list = $('#add-results');
  #jobs;
  #catalog = [];
  /** null until the first search, then `{ libraries }` or `{ state }`. */
  #directory = null;

  constructor(jobs) {
    this.#jobs = jobs;
    this.#field.addEventListener('input', () => this.show());
    $('#add-done').addEventListener('click', () => this.#dialog.close());
    $('#add-form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (isAddress(this.#query)) this.#add(this.#query);
    });
  }

  get #query() {
    return this.#field.value.trim();
  }

  open() {
    this.#dialog.showModal();
    this.#field.focus();
    // It may be back since the last time.
    if (this.#directory?.state === 'unavailable') this.#directory = null;
    this.refresh();
  }

  /** Adding or removing a library changes which rows say Added. */
  async refresh() {
    if (!this.#dialog.open) return;
    try {
      this.#catalog = (await getJson('/api/catalog')).entries;
      if (this.#directory?.libraries) this.#directory = await getJson('/api/directory');
    } catch (error) {
      report(error);
    }
    this.show();
  }

  show() {
    if (!this.#dialog.open) return;
    const { current } = this.#jobs;
    $('#add-status').textContent = current?.title ?? '';
    $('#add-status').classList.toggle('busy', Boolean(current));
    if (isAddress(this.#query)) this.#list.replaceChildren(this.#address(this.#query));
    else {
      if (this.#query && !this.#directory) this.#loadDirectory();
      this.#list.replaceChildren(...this.#results());
    }
  }

  async #loadDirectory() {
    this.#directory = { state: 'loading' };
    try {
      this.#directory = await getJson('/api/directory');
    } catch {
      this.#directory = { state: 'unavailable' };
    }
    this.show();
  }

  #address(source) {
    return h('div', { class: 'empty' },
      h('strong', {}, source),
      h('p', {}, isFolder(source) ? `Motif reads this folder where it is. ${NEVER_RUNS}` : `Motif downloads the code and reads it. ${NEVER_RUNS}`),
      this.#button('Add library', source, source, 'button primary'));
  }

  #results() {
    const popular = popularMatches(this.#catalog, this.#query);
    const others = directoryMatches(this.#directory?.libraries ?? [], this.#query);
    const state = this.#directory?.state;
    if (!popular.length && !others.length && this.#query && state !== 'loading') {
      return [h('div', { class: 'empty' },
        h('strong', {}, `Nothing matches "${this.#query}"`),
        h('p', {}, state === 'unavailable'
          ? "The shadcn registry directory can't be reached right now. You can still paste a link above."
          : 'Any public Git repository or shadcn registry works too. Paste its link above, or the path of a folder.'))];
    }
    return [
      h('ul', { class: 'rows' }, popular.map((entry) => this.#row({
        name: entry.name,
        url: entry.website,
        lines: [entry.description, `${entry.license} licence, ${stars.format(entry.stars)} stars`],
        source: entry.repository,
        added: entry.installed,
        dye: entry.dye,
      }))),
      others.length > 0 && h('h3', {}, 'From the shadcn registry directory'),
      others.length > 0 && h('ul', { class: 'rows' }, others.map((library) => this.#row({
        name: library.name,
        url: library.website,
        lines: [library.description, library.components && `${library.components.toLocaleString('en')} items`],
        source: library.name,
        added: library.installed,
      }))),
      this.#query && state === 'loading' && h('p', { class: 'secondary' }, 'Searching the shadcn registry directory'),
    ].filter(Boolean);
  }

  #row({ name, url, lines, source, added, dye }) {
    return h('li', {},
      dye ? h('span', { class: 'swatch', 'data-dye': dye }) : null,
      h('div', { class: 'row-text' }, h('strong', {}, link(name, url)), lines.filter(Boolean).map((line) => h('span', {}, line))),
      added ? h('span', { class: 'secondary' }, 'Added') : this.#button('Add', name, source));
  }

  #button(label, name, source, className = 'button') {
    return h('button', { type: 'button', class: className, disabled: Boolean(this.#jobs.current), 'aria-label': label === 'Add' ? `Add ${name}` : undefined, onclick: () => this.#add(source) }, label);
  }

  async #add(source) {
    try {
      const added = await this.#jobs.start('add', { source });
      if (added && this.#query === source) this.#field.value = '';
      this.show();
    } catch (error) {
      report(error);
    }
  }
}
