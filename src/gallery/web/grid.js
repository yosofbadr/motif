import { getJson } from './api.js';
import { onRenderReport, onSystemTheme, reducedMotion, setTheme } from './render.js';
import { Tile } from './tile.js';

const PAGE_SIZE = 48;
const RENDER_WIDTH = 960;
/** Tiles that fast scrolling passes over never start. */
const START_DELAY = 120;
/** Live component iframes allowed on screen at once; clips are images and uncapped. */
const MAX_LIVE_FRAMES = 6;

/**
 * The search results as tiles, with more loaded near the end of the page.
 * Tiles move only while they are on screen, capped to the closest live
 * iframes so large clip-less libraries stay responsive. With reduced motion
 * they wait for the pointer or the keyboard focus.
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
  #focused = null;
  #timers = new Map();
  #syncTimer = null;
  #request = null;
  #complete = false;
  #paused = false;

  #visibility = new IntersectionObserver((entries) => {
    let liveChanged = false;
    for (const { target, isIntersecting } of entries) {
      const tile = this.#byElement.get(target);
      if (!tile) continue;
      if (isIntersecting) {
        this.#visible.add(tile);
        if (!reducedMotion.matches) {
          if (tile.row.clip) this.#startSoon(tile);
          else liveChanged = true;
        }
      } else {
        this.#visible.delete(tile);
        if (this.#focused === tile) this.#focused = null;
        this.#stop(tile);
        if (!tile.row.clip) liveChanged = true;
      }
    }
    if (liveChanged && !reducedMotion.matches) this.#syncLive();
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
    addEventListener('scroll', () => {
      if (this.#paused || reducedMotion.matches) return;
      clearTimeout(this.#syncTimer);
      this.#syncTimer = setTimeout(() => this.#syncLive(), START_DELAY);
    }, { passive: true });
    element.addEventListener('click', ({ target }) => {
      const button = target.closest('[data-action]');
      if (button) onAction(button.dataset.action, this.#byElement.get(button.closest('.tile')).row);
    });
    for (const type of ['pointerover', 'focusin']) {
      element.addEventListener(type, (event) => {
        const tile = this.#byElement.get(event.target.closest('.tile'));
        if (!tile) return;
        if (reducedMotion.matches) this.#startSoon(tile);
        else if (!tile.row.clip && tile !== this.#focused) {
          this.#focused = tile;
          this.#syncLive();
        }
      });
    }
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
    clearTimeout(this.#syncTimer);
    for (const tile of this.#tiles) this.#stop(tile);
  }

  resume() {
    this.#paused = false;
    for (const tile of this.#tiles) this.#watch(tile);
  }

  focus(id) {
    this.#tiles.find((tile) => tile.row.id === id)?.link.focus();
  }

  mark(id, state) {
    this.#tiles.find((tile) => tile.row.id === id)?.mark(state);
  }

  /** Move the focus from one tile to another. Up and down keep the column. */
  move(key) {
    const from = this.#tiles.findIndex((tile) => tile.link === document.activeElement);
    if (from < 0) return false;
    const top = this.#element.firstElementChild.offsetTop;
    const columns = this.#tiles.filter((tile) => tile.element.offsetTop === top).length;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[key];
    this.#tiles[from + step]?.link.focus();
    return true;
  }

  async #load(offset) {
    this.#request?.abort();
    const request = new AbortController();
    this.#request = request;
    try {
      const page = await getJson('/api/search', { ...this.#query, offset, limit: PAGE_SIZE }, request.signal);
      if (offset === 0) this.#clear();
      this.#append(page.results);
      this.#onResults({ total: page.total, atLeast: page.totalIsLowerBound, error: null });
      this.#complete = page.results.length < PAGE_SIZE;
      // Observing again asks once more, in case the page did not fill the window.
      this.#end.disconnect();
      this.#end.observe(this.#sentinel);
    } catch (error) {
      if (request.signal.aborted) return;
      if (offset === 0) this.#clear();
      this.#onResults({ total: 0, atLeast: false, error: error.message });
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
    clearTimeout(this.#syncTimer);
    for (const tile of this.#tiles) this.#stop(tile);
    this.#visibility.disconnect();
    this.#visible.clear();
    this.#focused = null;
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

  /** Keep at most MAX_LIVE_FRAMES live iframes active, picking the focused tile and those closest to viewport center. */
  #syncLive() {
    if (this.#paused) return;
    const mid = innerHeight / 2;
    const candidates = [...this.#visible].filter((tile) => tile.canMove && !tile.row.clip);
    candidates.sort((a, b) => {
      if (a === this.#focused) return -1;
      if (b === this.#focused) return 1;
      const ra = a.element.getBoundingClientRect();
      const rb = b.element.getBoundingClientRect();
      return Math.abs(ra.top + ra.height / 2 - mid) - Math.abs(rb.top + rb.height / 2 - mid);
    });
    const wanted = new Set(candidates.slice(0, MAX_LIVE_FRAMES));
    for (const tile of candidates) {
      if (wanted.has(tile)) this.#startSoon(tile);
      else this.#stop(tile);
    }
  }

  #startSoon(tile) {
    if (this.#paused || tile.iframe || this.#timers.has(tile)) return;
    this.#timers.set(tile, setTimeout(() => {
      this.#timers.delete(tile);
      tile.start();
    }, START_DELAY));
  }

  #stop(tile) {
    clearTimeout(this.#timers.get(tile));
    this.#timers.delete(tile);
    tile.stop();
  }

  /** Components render at one desktop width and are scaled down to the tile. */
  #rescale() {
    const width = this.#tiles[0]?.frame.clientWidth;
    if (width) this.#element.style.setProperty('--scale', width / RENDER_WIDTH);
  }
}
