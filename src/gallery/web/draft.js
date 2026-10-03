import { post } from './api.js';
import { $, h, icon } from './dom.js';
import { notify, report } from './notice.js';

const MAX_ITEMS = 8;

/** The components chosen for a new shortlist, in a bar under the grid until it is created. */
export class Draft {
  #form = $('#draft');
  #items = new Map();
  #onChange;

  /** `onChange(id, chosen)` runs for every component added or removed, and `onCreate(id)` with the new shortlist. */
  constructor({ onChange, onCreate }) {
    this.#onChange = onChange;
    $('#draft-clear').addEventListener('click', () => this.#clear());
    this.#form.addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const { id } = await post('/api/shortlists/new', { task: $('#draft-task').value, ids: [...this.#items.keys()] });
        $('#draft-task').value = '';
        this.#clear();
        onCreate(id);
      } catch (error) {
        report(error);
      }
    });
  }

  has(id) {
    return this.#items.has(id);
  }

  toggle({ id, name }) {
    if (!this.#items.delete(id)) {
      if (this.#items.size === MAX_ITEMS) return notify(`A shortlist holds up to ${MAX_ITEMS} components.`, 'Remove one to add another.');
      this.#items.set(id, name);
    }
    this.#show();
    this.#onChange(id, this.has(id));
  }

  #clear() {
    const ids = [...this.#items.keys()];
    this.#items.clear();
    this.#show();
    for (const id of ids) this.#onChange(id, false);
  }

  #show() {
    this.#form.hidden = !this.#items.size;
    $('#draft-items').replaceChildren(...[...this.#items].map(([id, name]) =>
      h('li', {}, h('button', { type: 'button', class: 'button', 'aria-label': `Remove ${name} from the new shortlist`, onclick: () => this.toggle({ id, name }) }, name, icon('close')))));
  }
}
