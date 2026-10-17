import { getJson } from './api.js';
import { $, h } from './dom.js';
import { clip, facts, similar } from './facts.js';
import { onRenderKey, onRenderReport, onSystemTheme, renderFrame, replay, setTheme, systemTheme } from './render.js';
import { dismiss, notify } from './notice.js';
import { sourceText, variantTitle } from './text.js';
import { pattern } from './tile.js';

const PAGE_TITLE = document.title;

const press = (group, value) => {
  for (const button of group.querySelectorAll('button')) button.setAttribute('aria-pressed', button.value === value);
};

const options = (select, choices) => {
  select.replaceChildren(...choices.map(({ value, label }) => h('option', { value }, label)));
};

/** Why nothing runs, under the library's own clip if there is one. */
const missingRender = ({ framework, clip: hasClip }) =>
  (framework === 'react' ? 'This component has no file to run by itself.' : 'The gallery runs React components only.') + (hasClip ? " This is the library's own clip." : ' Its source is under Code.');

/** One component over the whole window, running at a chosen width and theme, with its facts beside it. */
export class Preview {
  #dialog = $('#preview');
  #stage = $('#stage');
  #entry = $('#entry');
  #variant = $('#variant');
  #error = $('#render-error');
  #component = null;
  #frame = null;
  /** Follows the system until the reader picks one. */
  #theme = null;
  /** The width the component runs at, or 0 for the width of the stage. */
  #width = 0;
  #showsCode = false;
  #describe;
  #onFilter;
  #isChosen;
  #star;
  #choose;
  /** Tells a slow answer apart from the one for the component now open. */
  #id = null;

  /**
   * `describe(sourceId)` gives a library's name and dye. `onFavourite` and `onShortlist` get the open
   * component when its buttons are used, and `onFilter` gets the filter for its library or category.
   */
  constructor({ describe, isChosen, onClose, onFavourite, onShortlist, onFilter }) {
    this.#describe = describe;
    this.#onFilter = onFilter;
    this.#isChosen = isChosen;
    this.#star = h('button', { type: 'button', class: 'button change', onclick: () => onFavourite(this.#component) });
    this.#choose = h('button', { type: 'button', class: 'button change', onclick: () => onShortlist(this.#component) });
    this.#dialog.addEventListener('close', () => {
      const id = this.#id;
      this.#id = null;
      this.#clear();
      this.#leaveFocusMode();
      document.title = PAGE_TITLE;
      onClose(id);
    });
    $('#back').addEventListener('click', () => this.close());
    $('#replay').addEventListener('click', () => replay(this.#frame));
    $('#focus').addEventListener('click', () => this.key('f'));
    this.#entry.addEventListener('change', () => this.#render());
    this.#variant.addEventListener('change', () => this.#render());
    $('#views').addEventListener('click', ({ target, currentTarget }) => {
      if (target.type !== 'button') return;
      press(currentTarget, target.value);
      this.#showsCode = target.value === 'code';
      if (this.#component) this.#render();
    });
    $('#themes').addEventListener('click', ({ target }) => target.value && this.#setTheme(target.value));
    $('#widths').addEventListener('click', ({ target, currentTarget }) => {
      if (target.type !== 'button') return;
      press(currentTarget, target.value);
      this.#width = Number(target.value);
      this.#fit();
    });
    new ResizeObserver(() => this.#fit()).observe(this.#stage);
    onRenderReport((source, error) => {
      if (!this.#frame || source !== this.#frame.contentWindow) return;
      if (error === null) setTheme(this.#frame, this.theme);
      else {
        this.#error.textContent = error;
        // The line above is out of sight then.
        if (this.#isFocused) notify('This component stopped with an error.', error);
      }
    });
    // Only while the reader is in the page. A component could post this by itself.
    onRenderKey((source, key) => {
      if (this.#frame && source === this.#frame.contentWindow && document.activeElement === this.#frame && !this.key(key) && key === 'Escape') this.close();
    });
    onSystemTheme(() => this.#applyTheme());
  }

  get id() {
    return this.#id;
  }

  get #isFocused() {
    return this.#dialog.classList.contains('focused');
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

  /** F hides everything around the component, and F or Escape brings it back. Returns whether the key was used. */
  key(key) {
    if (key.toLowerCase() !== 'f' && !(key === 'Escape' && this.#isFocused)) return false;
    if (this.#isFocused) {
      this.#leaveFocusMode();
      return true;
    }
    if (!this.#frame) return false;
    this.#dialog.classList.add('focused');
    notify('Press F or Esc to leave focus mode.');
    return true;
  }

  #leaveFocusMode() {
    if (!this.#isFocused) return;
    this.#dialog.classList.remove('focused');
    dismiss();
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
    const { library } = this.#describe(component.sourceId);
    $('#preview-name').textContent = component.name;
    $('#preview-library').textContent = library;
    document.title = `${component.name} in ${library}`;
    options(this.#entry, component.entries.map(({ index, label }) => ({ value: index, label })));
    options(this.#variant, component.variants.map(({ name, label }) => ({ value: name, label: variantTitle(label) })));
    $('#facts').replaceChildren(...facts(component, { library, readSource: () => this.#readSource(), changes: [this.#star, this.#choose], onFilter: this.#onFilter }));
    this.#render();
    this.#showSimilar();
  }

  async #showSimilar() {
    const id = this.#id;
    // It is an extra. Without it the rest still works.
    const section = await similar(id, this.#describe).catch(() => []);
    if (this.#id === id) $('#facts').append(...section);
  }

  async #readSource() {
    return (await getJson('/api/source', { id: this.#component.id, variant: this.#variant.value })).files;
  }

  #render() {
    const component = this.#component;
    this.#error.textContent = '';
    this.#frame = null;
    this.#entry.hidden = this.#showsCode || component.entries.length < 2;
    this.#variant.hidden = !this.#showsCode || component.variants.length < 2;
    if (this.#showsCode) {
      this.#showCode();
    } else if (component.entries.length) {
      this.#frame = renderFrame(component, { entry: this.#entry.value, theme: this.theme, allow: 'allow-popups' });
      this.#stage.replaceChildren(this.#frame);
    } else {
      const { dye } = this.#describe(component.sourceId);
      this.#stage.replaceChildren(h('figure', { 'data-dye': dye }, component.clip ? clip(component) : pattern(component.id), h('figcaption', {}, missingRender(component))));
    }
    this.#dialog.classList.toggle('still', !this.#frame);
    if (!this.#frame) this.#leaveFocusMode();
  }

  async #showCode() {
    const code = h('pre', { tabindex: 0, role: 'region', 'aria-label': 'Code' });
    this.#stage.replaceChildren(code);
    try {
      code.textContent = sourceText(await this.#readSource()) || "The code is missing from Motif's copy of this library. Update the library to download it again.";
    } catch (error) {
      if (code.isConnected) this.#error.textContent = error.message;
    }
  }

  /** A page wider than the stage is scaled down to fit it. */
  #fit() {
    this.#stage.style.setProperty('--width', this.#width ? `${this.#width}px` : '100%');
    this.#stage.style.setProperty('--scale', this.#width ? Math.min(1, this.#stage.clientWidth / this.#width) : 1);
  }

  #clear() {
    this.#component = null;
    this.#frame = null;
    this.#error.textContent = '';
    this.#entry.hidden = this.#variant.hidden = true;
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
