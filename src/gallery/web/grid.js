import { getJson } from './api.js';
import { report } from './notice.js';
import { onRenderReport, onSystemTheme, reducedMotion, setTheme } from './render.js';
import { Tile } from './tile.js';

const PAGE_SIZE = 48;
const RENDER_WIDTH = 960;
/** Tiles that fast scrolling or the pointer pass over never start. */
const START_DELAY = 120;
/** Each one can be a whole page with its own animation. */
const MAX_MOVING = 6;

const canHover = matchMedia('(hover: hover)');

/** A still picture says enough until the pointer asks for more. Without a picture or a pointer, a tile starts by itself. */
const startsAlone = (tile) => !reducedMotion.matches && !(tile.row.poster && canHover.matches);

/**
 * The search results as tiles, with more loaded near the end of the page.
 * The tile under the pointer or with the keyboard focus moves, and so do the
 * nearest of those that start by themselves. With reduced motion none of those do.
 */
export class Grid {
  #element;
  #sentinel;
  #describe;
  #onResults;
  #query = {};
  #tiles = [];
  #byElement = new Map();
  #visible = new Set();
  /** The tiles the reader is on. */
  #asked = { pointer: undefined, focus: undefined };
  #timer = null;
  #found = { total: 0, atLeast: false };
  #request = null;
  #complete = false;
  #paused = false;

  #visibility = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const tile = this.#byElement.get(target);
      if (!tile) continue;
      if (isIntersecting) this.#visible.add(tile);
      else {
        this.#visible.delete(tile);
        tile.stop();
      }
    }
    this.#syncSoon();
  }, { rootMargin: '150px 0px' });

  #end = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) this.loadMore();
  }, { rootMargin: '600px 0px' });

  /**
   * `describe(row)` gives a tile's dye, note and whether it is chosen. `onResults({ total, atLeast, error })`
   * runs after every page, and `onAction(action, row)` for the buttons on a tile.
   */
  constructor(element, sentinel, { describe, onResults, onAction }) {
    this.#element = element;
    this.#sentinel = sentinel;
    this.#describe = describe;
    this.#onResults = onResults;

    new ResizeObserver(() => this.#rescale()).observe(element);
    addEventListener('scroll', () => this.#syncSoon(), { passive: true });
    element.addEventListener('click', ({ target }) => {
      const button = target.closest('[data-action]');
      if (button) onAction(button.dataset.action, this.#byElement.get(button.closest('.tile')).row);
    });
    const ask = (by, node) => {
      const tile = this.#byElement.get(node?.closest('.tile'));
      if (tile === this.#asked[by]) return;
      this.#asked[by] = tile;
      this.#syncSoon();
    };
    element.addEventListener('pointerover', ({ target }) => ask('pointer', target));
    element.addEventListener('pointerleave', () => ask('pointer', null));
    element.addEventListener('focusin', ({ target }) => ask('focus', target));
    element.addEventListener('focusout', ({ relatedTarget }) => ask('focus', relatedTarget));
    onRenderReport((source, error) => this.#tiles.find((tile) => tile.iframe?.contentWindow === source)?.report(error));
    onSystemTheme((theme) => {
      for (const { iframe } of this.#tiles) if (iframe) setTheme(iframe, theme);
    });
  }

  get rows() {
    return this.#tiles.map((tile) => tile.row);
  }

  /** Start over with other filters. The old tiles stay until the new ones arrive. */
  show(query) {
    this.#query = query;
    return this.#load(0);
  }

  loadMore() {
    if (!this.#request && !this.#complete) this.#load(this.#tiles.length);
  }

  /** While something covers the grid, its renders stop and leave the CPU to that. */
  pause() {
    this.#paused = true;
    clearTimeout(this.#timer);
    for (const tile of this.#tiles) tile.stop();
  }

  resume() {
    this.#paused = false;
    for (const tile of this.#tiles) this.#watch(tile);
  }

  focus(id) {
    this.#tiles.find((tile) => tile.row.id === id)?.focus();
  }

  mark(id, state) {
    this.#tiles.find((tile) => tile.row.id === id)?.mark(state);
  }

  /** Drop the tiles that no longer belong, such as a favourite that lost its star. The focus goes to the next one. */
  keep(belongs) {
    const dropped = this.#tiles.filter((tile) => !belongs(tile.row));
    if (!dropped.length) return;
    const focused = this.#focusedIndex();
    this.#tiles = this.#tiles.filter((tile) => !dropped.includes(tile));
    for (const tile of dropped) {
      tile.stop();
      this.#visibility.unobserve(tile.element);
      this.#visible.delete(tile);
      this.#byElement.delete(tile.element);
      tile.element.remove();
    }
    this.#found.total -= dropped.length;
    this.#onResults(this.#found);
    if (focused >= 0) (this.#tiles[focused] ?? this.#tiles.at(-1))?.focus();
  }

  /** The best match, for Enter in the search field. */
  focusFirst() {
    this.#tiles[0]?.focus();
  }

  /** Move the focus from one tile to another, or onto the first one in sight. Up and down keep the column. */
  move(key) {
    const from = this.#focusedIndex();
    if (from < 0) {
      (this.#tiles.find((tile) => tile.element.getBoundingClientRect().top >= 0) ?? this.#tiles[0])?.focus();
      return;
    }
    const top = this.#element.firstElementChild.offsetTop;
    const columns = this.#tiles.filter((tile) => tile.element.offsetTop === top).length;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[key];
    this.#tiles[from + step]?.focus();
  }

  #focusedIndex() {
    return this.#tiles.findIndex((tile) => tile.element.contains(document.activeElement));
  }

  async #load(offset) {
    this.#request?.abort();
    const request = new AbortController();
    this.#request = request;
    try {
      const page = await getJson('/api/search', { ...this.#query, offset, limit: PAGE_SIZE }, request.signal);
      if (offset === 0) this.#clear();
      // The index may have changed between two pages, which moves some results to the next one.
      const known = new Set(this.rows.map((row) => row.id));
      const fresh = page.results.filter((row) => !known.has(row.id));
      this.#append(fresh);
      this.#found = { total: page.total, atLeast: page.totalIsLowerBound };
      this.#onResults(this.#found);
      this.#complete = page.results.length < PAGE_SIZE || !fresh.length;
      // Observing again asks once more, in case the page did not fill the window.
      this.#end.disconnect();
      this.#end.observe(this.#sentinel);
    } catch (error) {
      if (request.signal.aborted) return;
      if (offset > 0) return report(error);
      this.#clear();
      this.#onResults({ total: 0, atLeast: false, error });
    } finally {
      if (this.#request === request) this.#request = null;
    }
  }

  #append(rows) {
    const tiles = rows.map((row) => new Tile(row, this.#describe(row)));
    this.#tiles.push(...tiles);
    this.#element.append(...tiles.map((tile) => tile.element));
    this.#rescale();
    for (const tile of tiles) {
      this.#byElement.set(tile.element, tile);
      this.#watch(tile);
    }
  }

  #clear() {
    for (const tile of this.#tiles) tile.stop();
    this.#visibility.disconnect();
    this.#visible.clear();
    this.#asked = { pointer: undefined, focus: undefined };
    this.#byElement.clear();
    this.#tiles = [];
    this.#element.replaceChildren();
    scrollTo(0, 0);
  }

  #watch(tile) {
    if (!tile.canMove) return;
    this.#visibility.unobserve(tile.element);
    this.#visibility.observe(tile.element);
  }

  #syncSoon() {
    clearTimeout(this.#timer);
    if (!this.#paused) this.#timer = setTimeout(() => this.#sync(), START_DELAY);
  }

  #sync() {
    const middle = innerHeight / 2;
    const distance = ({ element }) => {
      const { top, bottom } = element.getBoundingClientRect();
      return Math.abs((top + bottom) / 2 - middle);
    };
    const nearest = [...this.#visible].filter(startsAlone).map((tile) => [distance(tile), tile]).sort(([a], [b]) => a - b).map(([, tile]) => tile);
    const wanted = [this.#asked.pointer, this.#asked.focus, ...nearest].filter((tile) => this.#visible.has(tile) && tile.canMove);
    const moving = new Set(wanted.slice(0, MAX_MOVING));
    for (const tile of this.#visible) {
      if (moving.has(tile)) tile.start();
      else tile.stop();
    }
  }

  /** Components render at one desktop width and are scaled down to the tile. */
  #rescale() {
    const width = this.#tiles[0]?.frame.clientWidth;
    if (width) this.#element.style.setProperty('--scale', width / RENDER_WIDTH);
  }
}
