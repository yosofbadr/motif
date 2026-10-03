import { getJson, post } from './api.js';

const POLL = 700;

/**
 * Adding, updating and removing libraries. The server runs one such job at a
 * time and keeps it going without the page, so a page can also join a job
 * that was already running when it opened.
 */
export class Jobs {
  /** The running job, or null. */
  current = null;
  #onChange;
  #onEnd;

  constructor({ onChange, onEnd }) {
    this.#onChange = onChange;
    this.#onEnd = onEnd;
  }

  /** `action` is add, update or remove. Resolves to whether it worked. */
  async start(action, body) {
    const { job } = await post(`/api/libraries/${action}`, body);
    return this.#follow(job);
  }

  async join() {
    const { job } = await getJson('/api/job');
    if (job?.status === 'running' && !this.current) await this.#follow(job);
  }

  async #follow(job) {
    this.current = job;
    this.#onChange();
    try {
      while (job.status === 'running') {
        await new Promise((resolve) => setTimeout(resolve, POLL));
        ({ job } = await getJson('/api/job'));
      }
    } catch (error) {
      job = { status: 'failed', error: 'The gallery server stopped answering.', hint: 'Run "motif gallery" to open it again.' };
    }
    this.current = null;
    await this.#onEnd(job);
    this.#onChange();
    return job.status === 'done';
  }
}
