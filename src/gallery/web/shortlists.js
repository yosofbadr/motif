import { mediaUrl, post } from './api.js';
import { h } from './dom.js';
import { report } from './notice.js';
import { onRenderReport, onSystemTheme, reducedMotion, renderFrame, setTheme } from './render.js';
import { componentHash, shortlistHash } from './route.js';
import { ago, shortlistOutcome, shortlistTitle, shortlistVerdict } from './text.js';
import { pattern } from './tile.js';

const RENDER_WIDTH = 960;

const row = (shortlist) =>
  h('li', {}, h('a', { href: shortlistHash(shortlist.id) },
    h('span', { class: 'row-text' }, h('strong', {}, shortlistTitle(shortlist)), h('span', {}, shortlistOutcome(shortlist))),
    h('time', { datetime: shortlist.createdAt }, ago(shortlist.createdAt))));

/** The undecided shortlists and then the rest, newest first. */
export function shortlistRows(shortlists) {
  const group = (title, items) => (items.length ? [h('h3', {}, title), h('ul', { class: 'rows' }, items.map(row))] : []);
  return [
    ...group('Waiting for you', shortlists.filter((s) => s.status === 'pending')),
    ...group('Decided', shortlists.filter((s) => s.status !== 'pending')),
  ];
}

/** One option: the component running in its page, with a picture under it until it has started. */
class Candidate {
  #item;
  #frame;
  #hint = h('p', { class: 'candidate-hint', hidden: true }, "Can't run here. This is a picture of it.");
  iframe = null;

  constructor(item, { dye, library, onChoose }) {
    this.#item = item;
    const picture = item.poster || item.preview;
    const still = picture ? h('img', { src: mediaUrl(item.poster ? 'poster' : 'clip', item.componentId), alt: '' }) : pattern(item.componentId);
    this.#frame = h('div', { class: 'frame', 'data-dye': dye }, still);
    this.input = h('input', { type: 'radio', name: 'choice', value: item.componentId, onchange: onChoose });
    const licence = item.license === 'Unknown' ? 'no licence found' : `${item.license}${item.licenseRestricted ? ', check its terms' : ''}`;
    this.element = h('article', { class: 'candidate' },
      this.#frame,
      h('label', {}, this.input, h('span', { class: 'row-text' },
        h('strong', {}, item.name),
        item.reason || item.description ? h('span', {}, item.reason || item.description) : null,
        h('span', { class: 'secondary' }, item.available ? `${library}, ${licence}` : 'No longer in your libraries'))),
      this.#hint,
      item.available ? h('a', { class: 'candidate-link', href: componentHash(item.componentId) }, 'Open component') : null);
    if (item.available && !item.renderable && picture) this.#hint.hidden = false;
  }

  start() {
    const { componentId: id, name, available, renderable } = this.#item;
    if (this.iframe || !available || !renderable) return;
    this.iframe = renderFrame({ id, name }, { allow: 'allow-popups' });
    this.#frame.append(this.iframe);
  }

  stop() {
    this.iframe?.remove();
    this.iframe = null;
  }

  report(error) {
    if (error === null) return this.iframe.classList.add('ready');
    this.stop();
    this.#hint.hidden = !this.#frame.querySelector('img');
  }

  /** `standing` is open, chosen or passed. */
  stand(standing, decided) {
    this.element.dataset.standing = standing;
    this.input.checked = standing === 'chosen';
    this.input.disabled = decided;
  }

  rescale() {
    this.#frame.style.setProperty('--scale', this.#frame.clientWidth / RENDER_WIDTH);
  }
}

/** The options side by side, all running. Choose one, add a note if it helps, and the agent takes it from there. */
export class ShortlistPage {
  #element;
  #describe;
  #onDecide;
  #shortlist = null;
  #candidates = [];
  #choice = null;
  #bar = h('form', { class: 'bar', onsubmit: (event) => this.#pick(event) });

  /** `describe(sourceId)` gives a library's name and dye. `onDecide` runs after a pick or a rejection. */
  constructor(element, { describe, onDecide }) {
    this.#element = element;
    this.#describe = describe;
    this.#onDecide = onDecide;
    new ResizeObserver(() => this.#rescale()).observe(element);
    onRenderReport((source, error) => this.#candidates.find((candidate) => candidate.iframe?.contentWindow === source)?.report(error));
    onSystemTheme((theme) => {
      for (const { iframe } of this.#candidates) if (iframe) setTheme(iframe, theme);
    });
  }

  get id() {
    return this.#shortlist?.id ?? null;
  }

  /** Showing the open shortlist again only updates its state, so what runs keeps running. */
  show(shortlist) {
    const isOpen = this.id === shortlist.id;
    if (isOpen && JSON.stringify(shortlist) === JSON.stringify(this.#shortlist)) return;
    this.#shortlist = shortlist;
    if (!isOpen) {
      this.#choice = null;
      this.#bar.replaceChildren();
      this.#candidates = shortlist.items.map((item) => new Candidate(item, {
        ...this.#describe(item.sourceId),
        onChoose: () => this.#choose(item.componentId),
      }));
      this.#element.replaceChildren(h('div', { class: 'candidates', 'data-count': shortlist.items.length }, this.#candidates.map((candidate) => candidate.element)), this.#bar);
      this.#rescale();
      this.resume();
    }
    this.#drawBar();
    this.#stand();
  }

  hide() {
    this.pause();
    this.#shortlist = null;
    this.#candidates = [];
    this.#element.replaceChildren();
  }

  pause() {
    for (const candidate of this.#candidates) candidate.stop();
  }

  /** With reduced motion the pictures stay until the reader opens a component. */
  resume() {
    if (reducedMotion.matches) return;
    for (const candidate of this.#candidates) candidate.start();
  }

  /** The number keys choose an option. */
  chooseAt(index) {
    const candidate = this.#candidates[index];
    if (!candidate || this.#shortlist.status !== 'pending') return;
    this.#choose(candidate.input.value);
    candidate.input.focus();
  }

  #choose(id) {
    this.#choice = id;
    this.#stand();
  }

  #stand() {
    const { status, pickedComponentId, items } = this.#shortlist;
    const chosen = status === 'pending' ? this.#choice : pickedComponentId;
    this.#candidates.forEach((candidate, index) => {
      const isChosen = items[index].componentId === chosen;
      candidate.stand(isChosen ? 'chosen' : status === 'pending' ? 'open' : 'passed', status !== 'pending');
    });
    const pick = this.#bar.querySelector('.primary');
    if (!pick) return;
    pick.textContent = chosen ? `Pick ${items.find((item) => item.componentId === chosen).name}` : 'Pick';
    pick.disabled = !chosen;
  }

  #drawBar() {
    if (this.#shortlist.status !== 'pending') {
      this.#bar.classList.remove('change');
      const verdict = h('p', { role: 'status', tabindex: -1 }, shortlistVerdict(this.#shortlist));
      // The button that was used goes away. Without this the focus would start over at the top of the page.
      const hadFocus = this.#bar.contains(document.activeElement);
      this.#bar.replaceChildren(verdict);
      if (hadFocus) verdict.focus();
      return;
    }
    if (this.#bar.querySelector('input')) return;
    this.#bar.classList.add('change');
    this.#bar.replaceChildren(
      h('input', { type: 'text', name: 'note', maxlength: 1000, autocomplete: 'off', 'aria-label': 'Note', placeholder: 'Add a note for the agent, such as "slower, and only on hover"' }),
      h('button', { type: 'button', class: 'button', onclick: () => this.#send('reject') }, 'Reject all'),
      h('button', { class: 'button primary' }, 'Pick'));
  }

  #pick(event) {
    event.preventDefault();
    if (this.#choice) this.#send('pick', { component: this.#choice });
  }

  async #send(decision, body) {
    const note = this.#bar.elements.note.value;
    try {
      await post(`/api/shortlists/${decision}`, { id: this.id, note, ...body });
      await this.#onDecide();
    } catch (error) {
      report(error);
    }
  }

  #rescale() {
    for (const candidate of this.#candidates) candidate.rescale();
  }
}
