import { getJson, mediaUrl } from './api.js';
import { $, h } from './dom.js';
import { onRenderReport, onSystemTheme, reducedMotion, renderFrame, replay, setTheme, systemTheme } from './render.js';
import { agentPrompt, categoryTitle, sourceText } from './text.js';
import { pattern } from './tile.js';

const PAGE_TITLE = document.title;

const press = (group, value) => {
  for (const button of group.querySelectorAll('button')) button.setAttribute('aria-pressed', button.value === value);
};

function copyButton(label, done, text) {
  const button = h('button', { type: 'button', class: 'button', onclick: async () => {
    try {
      await navigator.clipboard.writeText(await text());
      button.textContent = done;
    } catch (error) {
      button.textContent = `Copy failed: ${error.message}`;
    }
    setTimeout(() => { button.textContent = label; }, 1600);
  } }, label);
  return button;
}

const link = (label, url) => (url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label) : null);
const fact = (label, value) => (value ? [h('dt', {}, label), h('dd', {}, value)] : []);

function facts(component, changes) {
  const packages = component.install?.replace(/^npm install /, '').split(' ').join(', ');
  const links = [link('Open docs', component.demoUrl), link('Open source file', component.upstreamUrl)].filter(Boolean);
  return [
    // Next to the live render, which can be empty when a component needs props or a parent.
    component.clip && component.entries.length ? clip(component) : null,
    component.description ? h('p', {}, component.description) : null,
    h('div', { class: 'actions', 'aria-live': 'polite' },
      copyButton('Copy source', 'Source copied', async () => sourceText((await getJson('/api/source', { id: component.id })).files)),
      component.install ? copyButton('Copy install command', 'Command copied', () => component.install) : null,
      copyButton('Copy agent prompt', 'Prompt copied', () => agentPrompt(component)),
      changes),
    links.length ? h('p', { class: 'links' }, links) : null,
    h('dl', {},
      fact('ID', component.id),
      fact('Category', component.category && categoryTitle(component.category)),
      fact('Framework', component.framework),
      fact('Packages', packages),
      fact('Licence', component.license ?? 'Unknown')),
    h('p', { class: 'guidance' }, component.licenseGuidance),
  ].filter(Boolean);
}

const clip = ({ id, name }) => h('img', { class: 'clip', src: mediaUrl(reducedMotion.matches ? 'poster' : 'clip', id), alt: `${name}, as its library shows it` });

const missingRender = ({ framework }) =>
  framework === 'react' ? 'This component has no file to render. Open its docs or its source instead.' : 'The gallery renders React components only.';

/** One component over the whole window, running at a chosen width and theme, with its facts beside it. */
export class Preview {
  #dialog = $('#preview');
  #stage = $('#stage');
  #entry = $('#entry');
  #error = $('#render-error');
  #component = null;
  #frame = null;
  /** Follows the system until the reader picks one. */
  #theme = null;
  #dyeOf;
  #isChosen;
  #star;
  #choose;
  /** Tells a slow answer apart from the one for the component now open. */
  #id = null;

  /** `onFavourite` and `onShortlist` get the open component when its buttons are used. */
  constructor({ dyeOf, isChosen, onClose, onFavourite, onShortlist }) {
    this.#dyeOf = dyeOf;
    this.#isChosen = isChosen;
    this.#star = h('button', { type: 'button', class: 'button change', onclick: () => onFavourite(this.#component) });
    this.#choose = h('button', { type: 'button', class: 'button change', onclick: () => onShortlist(this.#component) });
    this.#dialog.addEventListener('close', () => {
      const id = this.#id;
      this.#id = null;
      this.#clear();
      document.title = PAGE_TITLE;
      onClose(id);
    });
    $('#back').addEventListener('click', () => this.close());
    $('#replay').addEventListener('click', () => replay(this.#frame));
    this.#entry.addEventListener('change', () => this.#render());
    $('#themes').addEventListener('click', ({ target }) => target.value && this.#setTheme(target.value));
    $('#widths').addEventListener('click', ({ target, currentTarget }) => {
      if (target.type !== 'button') return;
      press(currentTarget, target.value);
      this.#stage.style.setProperty('--width', target.value ? `${target.value}px` : '100%');
    });
    onRenderReport((source, error) => {
      if (!this.#frame || source !== this.#frame.contentWindow) return;
      if (error === null) setTheme(this.#frame, this.theme);
      else this.#error.textContent = error;
    });
    onSystemTheme(() => this.#applyTheme());
  }

  get id() {
    return this.#id;
  }

  get theme() {
    return this.#theme ?? systemTheme();
  }

  async open(id) {
    this.#clear();
    this.#id = id;
    this.#applyTheme();
    $('#preview-name').textContent = '';
    $('#preview-library').textContent = '';
    if (!this.#dialog.open) this.#dialog.showModal();
    try {
      const component = await getJson('/api/component', { id });
      if (this.#id === id) this.#show(component);
    } catch (error) {
      if (this.#id === id) this.#error.textContent = error.message;
    }
  }

  close() {
    this.#dialog.close();
  }

  /** Whether the open component is a favourite, and whether it is chosen for the new shortlist. */
  mark(id, { favourite, chosen }) {
    if (id !== this.#component?.id) return;
    if (favourite !== undefined) {
      this.#component.favourite = favourite;
      this.#star.textContent = favourite ? 'Remove from favourites' : 'Add to favourites';
    }
    if (chosen !== undefined) this.#choose.textContent = chosen ? 'Remove from shortlist' : 'Add to shortlist';
  }

  #show(component) {
    this.#component = component;
    this.mark(component.id, { favourite: component.favourite, chosen: this.#isChosen(component.id) });
    $('#preview-name').textContent = component.name;
    $('#preview-library').textContent = component.library;
    document.title = `${component.name} in ${component.library}`;
    this.#entry.replaceChildren(...component.entries.map(({ index, label }) => h('option', { value: index }, label)));
    this.#entry.hidden = component.entries.length < 2;
    $('#facts').replaceChildren(...facts(component, [this.#star, this.#choose]));
    this.#render();
  }

  #render() {
    const component = this.#component;
    this.#error.textContent = '';
    this.#frame = null;
    if (component.entries.length) {
      this.#frame = renderFrame(component, { entry: this.#entry.value, theme: this.theme, allow: 'allow-popups' });
      this.#stage.replaceChildren(this.#frame);
    } else if (component.clip) {
      this.#stage.replaceChildren(clip(component));
    } else {
      this.#stage.replaceChildren(h('figure', { 'data-dye': this.#dyeOf(component.sourceId) }, pattern(component.id), h('figcaption', {}, missingRender(component))));
    }
    this.#dialog.classList.toggle('still', !this.#frame);
  }

  #clear() {
    this.#component = null;
    this.#frame = null;
    this.#error.textContent = '';
    this.#entry.hidden = true;
    this.#stage.replaceChildren();
    $('#facts').replaceChildren();
  }

  #setTheme(theme) {
    this.#theme = theme;
    this.#applyTheme();
  }

  #applyTheme() {
    press($('#themes'), this.theme);
    if (this.#frame) setTheme(this.#frame, this.theme);
  }
}
