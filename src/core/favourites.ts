import { MotifError } from '../shared/errors.js';
import type { Favourite, StoredComponent } from '../shared/types.js';
import type { Store } from './storage/store.js';
import type { PreviewLookup } from './previews.js';
import { summarize } from './summary.js';

type Row = { component_id: string; name: string; library: string; note: string | null; created_at: string };

/**
 * Components the user starred. Only the user writes favourites; agents see
 * them as the `favourite` flag on search results and the `favourites` filter.
 */
export class Favourites {
  constructor(
    private readonly store: Store,
    private readonly resolve: (ref: string) => StoredComponent,
    private readonly previews: () => PreviewLookup = () => ({ clip: () => null, poster: () => null }),
  ) {}

  /** Star a component. Starring it again with a note replaces the note; without one, keeps it. */
  add(ref: string, options: { note?: string | null } = {}): Favourite {
    const component = this.resolve(ref);
    const replaceNote = options.note !== undefined;
    const note = options.note?.replace(/\s+/g, ' ').trim().slice(0, 300) || null;
    this.store.db
      .prepare(
        `INSERT INTO favourites (component_id, name, library, note, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (component_id) DO UPDATE SET name = excluded.name, library = excluded.library${replaceNote ? ', note = excluded.note' : ''}`,
      )
      .run(component.id, component.name, component.library, note, new Date().toISOString());
    return this.get(component.id);
  }

  /** Unstar. Takes the exact id, so a favourite whose component is gone can still be removed. */
  remove(ref: string): { componentId: string } {
    let id = ref;
    if (!this.has(id)) {
      try {
        id = this.resolve(ref).id;
      } catch {
        // Fall through to NOT_FOUND below.
      }
    }
    const result = this.store.db.prepare('DELETE FROM favourites WHERE component_id = ?').run(id);
    if (Number(result.changes) === 0) throw new MotifError('NOT_FOUND', `"${ref}" is not a favourite.`, { hint: 'Run `motif fav list` to see your favourites.' });
    return { componentId: id };
  }

  get(componentId: string): Favourite {
    const row = this.store.db.prepare('SELECT * FROM favourites WHERE component_id = ?').get(componentId) as Row | undefined;
    if (!row) throw new MotifError('NOT_FOUND', `"${componentId}" is not a favourite.`);
    return this.hydrate(row, this.previews());
  }

  /** Newest first. */
  list(): Favourite[] {
    const rows = this.store.db.prepare('SELECT * FROM favourites ORDER BY created_at DESC, component_id').all() as Row[];
    const preview = this.previews();
    return rows.map((row) => this.hydrate(row, preview));
  }

  has(componentId: string): boolean {
    return this.store.db.prepare('SELECT 1 FROM favourites WHERE component_id = ?').get(componentId) !== undefined;
  }

  /** All favourite ids, read once, for flagging many results. */
  ids(): Set<string> {
    return new Set((this.store.db.prepare('SELECT component_id FROM favourites').all() as { component_id: string }[]).map((r) => r.component_id));
  }

  private hydrate(row: Row, preview: PreviewLookup): Favourite {
    return {
      ...summarize(this.store, { componentId: row.component_id, name: row.name, library: row.library }, preview),
      note: row.note,
      createdAt: row.created_at,
    };
  }
}
