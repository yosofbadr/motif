import { MotifError } from '../shared/errors.js';
import type { Actor, Shortlist, ShortlistItem, ShortlistOrigin, ShortlistStatus, StoredComponent } from '../shared/types.js';
import type { Store } from './storage/store.js';
import type { PreviewLookup } from './previews.js';
import { summarize } from './summary.js';

export const MAX_SHORTLIST_ITEMS = 8;
/** Agent choices are a log. Older ones are pruned past this count; proposals and user shortlists are kept. */
export const MAX_AGENT_CHOICES = 500;

export interface ShortlistOptionInput {
  /** Component id, or a slug or name that matches exactly one component. */
  id: string;
  reason?: string | null;
}

export interface CreateShortlistInput {
  task?: string | null;
  createdBy: Actor;
  origin: ShortlistOrigin;
  options: ShortlistOptionInput[];
  /** For agent choices: the component the agent went with. */
  pickedComponentId?: string;
  agent?: string | null;
  project?: string | null;
}

export interface ListShortlistsInput {
  status?: ShortlistStatus[];
  origin?: ShortlistOrigin[];
  /** Undecided shortlists first, then newest first. Without it, newest first. */
  pendingFirst?: boolean;
  limit?: number;
}

type Row = Record<string, unknown>;

const clean = (text: string | null | undefined, max: number): string | null => {
  const value = text?.replace(/\s+/g, ' ').trim();
  return value ? value.slice(0, max) : null;
};

/**
 * Shortlists: a task plus a few candidate components, shared between the
 * user and coding agents. An agent proposes options and the user picks one,
 * or an agent's own choice is recorded so the user can review it.
 */
export class Shortlists {
  constructor(
    private readonly store: Store,
    private readonly resolve: (ref: string) => StoredComponent,
    private readonly previews: () => PreviewLookup = () => ({ clip: () => null, poster: () => null }),
  ) {}

  create(input: CreateShortlistInput): Shortlist {
    const components: { component: StoredComponent; reason: string | null }[] = [];
    for (const option of input.options) {
      const component = this.resolve(option.id);
      if (components.some((c) => c.component.id === component.id)) continue;
      components.push({ component, reason: clean(option.reason, 300) });
    }
    if (components.length === 0) throw new MotifError('USAGE', 'A shortlist needs at least one component.');
    if (components.length > MAX_SHORTLIST_ITEMS) {
      throw new MotifError('USAGE', `A shortlist holds at most ${MAX_SHORTLIST_ITEMS} components; got ${components.length}.`, { hint: 'Keep the strongest few.' });
    }
    const picked = input.pickedComponentId ? this.resolve(input.pickedComponentId).id : null;
    if (picked && !components.some((c) => c.component.id === picked)) {
      throw new MotifError('USAGE', `The picked component ${picked} is not one of the options.`);
    }
    const now = new Date().toISOString();
    const db = this.store.db;
    const id = this.store.transaction(() => {
      const result = db
        .prepare(
          `INSERT INTO shortlists (task, created_by, origin, status, picked_component_id, decided_by, agent, project, created_at, decided_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          clean(input.task, 300),
          input.createdBy,
          input.origin,
          picked ? 'picked' : 'pending',
          picked,
          picked ? input.createdBy : null,
          clean(input.agent, 100),
          clean(input.project, 500),
          now,
          picked ? now : null,
        );
      const shortlistId = Number(result.lastInsertRowid);
      const insert = db.prepare('INSERT INTO shortlist_items (shortlist_id, position, component_id, name, library, reason) VALUES (?, ?, ?, ?, ?, ?)');
      components.forEach(({ component, reason }, i) => insert.run(shortlistId, i + 1, component.id, component.name, component.library, reason));
      if (input.origin === 'agent-choice') this.pruneAgentChoices();
      return shortlistId;
    });
    return this.get(id);
  }

  get(id: number | string): Shortlist {
    const numeric = typeof id === 'number' ? id : Number(String(id).replace(/^#/, ''));
    const row = Number.isInteger(numeric) ? (this.store.db.prepare('SELECT * FROM shortlists WHERE id = ?').get(numeric) as Row | undefined) : undefined;
    if (!row) throw new MotifError('NOT_FOUND', `No shortlist #${String(id).replace(/^#/, '')}.`, { hint: 'Run `motif shortlist list` to see shortlists.' });
    return this.hydrate(row);
  }

  list(input: ListShortlistsInput = {}): Shortlist[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (input.status?.length) {
      where.push(`status IN (${input.status.map(() => '?').join(',')})`);
      params.push(...input.status);
    }
    if (input.origin?.length) {
      where.push(`origin IN (${input.origin.map(() => '?').join(',')})`);
      params.push(...input.origin);
    }
    const limit = Math.max(1, Math.min(input.limit ?? 20, 200));
    const rows = this.store.db
      .prepare(`SELECT * FROM shortlists ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${input.pendingFirst ? "status = 'pending' DESC, " : ''}id DESC LIMIT ?`)
      .all(...params, limit) as Row[];
    return rows.map((row) => this.hydrate(row));
  }

  /**
   * Record a decision. `choice` is a 1-based position or a component id. A
   * component that is not on the shortlist is added to it, so the user can
   * override an agent with something the agent never considered.
   */
  pick(id: number | string, choice: string | number, options: { note?: string | null; by?: Actor } = {}): Shortlist {
    const shortlist = this.get(id);
    const asNumber = typeof choice === 'number' ? choice : /^\d+$/.test(choice.trim()) ? Number(choice) : null;
    let componentId: string;
    if (asNumber != null) {
      const item = shortlist.items.find((i) => i.position === asNumber);
      if (!item) throw new MotifError('USAGE', `Shortlist #${shortlist.id} has no option ${asNumber}.`, { hint: `Pick 1 to ${shortlist.items.length}, or a component id.` });
      componentId = item.componentId;
    } else {
      const ref = String(choice).trim();
      const existing = shortlist.items.find((i) => i.componentId === ref);
      if (existing) componentId = existing.componentId;
      else {
        if (shortlist.items.length >= MAX_SHORTLIST_ITEMS) throw new MotifError('USAGE', `Shortlist #${shortlist.id} is full.`);
        const component = this.resolve(ref);
        componentId = component.id;
        if (!shortlist.items.some((i) => i.componentId === component.id)) {
          this.store.db
            .prepare('INSERT INTO shortlist_items (shortlist_id, position, component_id, name, library, reason) VALUES (?, ?, ?, ?, ?, ?)')
            .run(shortlist.id, shortlist.items.length + 1, component.id, component.name, component.library, 'Added by the user when picking.');
        }
      }
    }
    this.decide(shortlist.id, 'picked', componentId, options.by ?? 'user', options.note);
    return this.get(shortlist.id);
  }

  reject(id: number | string, options: { note?: string | null } = {}): Shortlist {
    const shortlist = this.get(id);
    this.decide(shortlist.id, 'rejected', null, 'user', options.note);
    return this.get(shortlist.id);
  }

  remove(id: number | string): { id: number } {
    const shortlist = this.get(id);
    this.store.db.prepare('DELETE FROM shortlists WHERE id = ?').run(shortlist.id);
    return { id: shortlist.id };
  }

  private decide(id: number, status: ShortlistStatus, componentId: string | null, by: Actor, note: string | null | undefined): void {
    this.store.db
      .prepare('UPDATE shortlists SET status = ?, picked_component_id = ?, decided_by = ?, note = ?, decided_at = ? WHERE id = ?')
      .run(status, componentId, by, clean(note, 1000), new Date().toISOString(), id);
  }

  private pruneAgentChoices(): void {
    this.store.db
      .prepare(
        `DELETE FROM shortlists WHERE origin = 'agent-choice' AND decided_by = 'agent' AND id NOT IN (
           SELECT id FROM shortlists WHERE origin = 'agent-choice' ORDER BY id DESC LIMIT ?)`,
      )
      .run(MAX_AGENT_CHOICES);
  }

  private hydrate(row: Row): Shortlist {
    const itemRows = this.store.db
      .prepare('SELECT * FROM shortlist_items WHERE shortlist_id = ? ORDER BY position')
      .all(Number(row.id)) as Row[];
    const preview = this.previews();
    const items: ShortlistItem[] = itemRows.map((item) => ({
      position: Number(item.position),
      ...summarize(this.store, { componentId: String(item.component_id), name: String(item.name), library: String(item.library) }, preview),
      reason: (item.reason as string | null) ?? null,
    }));
    return {
      id: Number(row.id),
      task: (row.task as string | null) ?? null,
      createdBy: row.created_by as Actor,
      origin: row.origin as ShortlistOrigin,
      status: row.status as ShortlistStatus,
      pickedComponentId: (row.picked_component_id as string | null) ?? null,
      decidedBy: (row.decided_by as Actor | null) ?? null,
      note: (row.note as string | null) ?? null,
      agent: (row.agent as string | null) ?? null,
      project: (row.project as string | null) ?? null,
      createdAt: String(row.created_at),
      decidedAt: (row.decided_at as string | null) ?? null,
      items,
    };
  }
}
