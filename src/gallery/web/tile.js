import { mediaUrl } from './api.js';
import { drawing, h, icon } from './dom.js';
import { COLUMNS, ROWS, patternPath } from './pattern.js';
import { renderFrame } from './render.js';
import { componentHash } from './route.js';

export const pattern = (id) => drawing(`0 0 ${COLUMNS} ${ROWS}`, patternPath(id), 'pattern');

/** A small button over a tile. `data-action` tells the grid what it does. */
const tileButton = (action, label, ...icons) => h('button', { type: 'button', class: 'change', 'data-action': action, 'aria-label': label, 'aria-pressed': 'false' }, icons.map(icon));

/**
 * A component in the grid. Over its still picture it plays the library's own
 * clip, or runs the component when there is no clip. The clip comes first
 * because many components show little without the page they were made for.
 */
export class Tile {
  #note;
  #star;
  #choose;
  #motion = null;
  #failed = false;

  constructor(row, { dye, note, chosen }) {
    this.row = row;
    this.link = h('a', { href: componentHash(row.id), title: row.description }, row.name);
    this.#note = h('p', {}, note);
    const still = row.poster ? h('img', { src: mediaUrl('poster', row.id), alt: '', loading: 'lazy' }) : pattern(row.id);
    // Inert: a component in the grid must not take the focus or the pointer.
    this.frame = h('div', { class: 'frame', inert: true }, still);
    this.#star = tileButton('favourite', `Favourite ${row.name}`, 'star');
    this.#choose = tileButton('shortlist', `Add ${row.name} to a shortlist`, 'plus', 'check');
    this.element = h('article', { class: 'tile', 'data-dye': dye, 'data-category': row.category },
      this.frame, h('h3', {}, this.link), this.#note, h('div', { class: 'tile-buttons' }, this.#star, this.#choose));
    this.mark({ favourite: row.favourite, chosen });
  }

  /** Whether it is a favourite, and whether it is chosen for the new shortlist. */
  mark({ favourite, chosen }) {
    if (favourite !== undefined) {
      this.row.favourite = favourite;
      this.#star.setAttribute('aria-pressed', favourite);
    }
    if (chosen !== undefined) this.#choose.setAttribute('aria-pressed', chosen);
  }

  /** Scrolls the whole tile into view. The browser would only bring the name, which is what has the focus. */
  focus() {
    this.link.focus({ preventScroll: true });
    this.element.scrollIntoView({ block: 'nearest' });
  }

  get canMove() {
    return !this.#failed && (this.row.clip || this.row.renderable);
  }

  /** The iframe the component runs in, if it does right now. */
  get iframe() {
    return this.#motion instanceof HTMLIFrameElement ? this.#motion : null;
  }

  start() {
    if (this.#motion || !this.canMove) return;
    this.#motion = this.row.clip ? h('img', { src: mediaUrl('clip', this.row.id), alt: '' }) : renderFrame(this.row);
    this.frame.append(this.#motion);
  }

  stop() {
    this.#motion?.remove();
    this.#motion = null;
  }

  /** The still picture stays until the component has mounted, and comes back if it fails. */
  report(error) {
    if (error === null) {
      this.iframe.classList.add('ready');
      return;
    }
    this.#failed = true;
    this.stop();
    this.#note.textContent = 'Did not render';
    this.#note.title = error;
  }
}
