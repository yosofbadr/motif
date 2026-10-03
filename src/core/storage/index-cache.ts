import type { Store } from './store.js';

/**
 * Answers worked out from the index, kept until it changes. A server answers
 * every keystroke, and most of what a search reads is the same each time.
 */
export class IndexCache<K, V> {
  private readonly known = new Map<K, V>();
  private version = '';

  constructor(private readonly store: Store) {}

  /** The entries that still hold. Ask again for each request rather than keeping the map. */
  current(): Map<K, V> {
    const version = this.store.version();
    if (version !== this.version) {
      this.known.clear();
      this.version = version;
    }
    return this.known;
  }

  get(key: K, compute: () => V): V {
    const known = this.current();
    if (known.has(key)) return known.get(key)!;
    const value = compute();
    known.set(key, value);
    return value;
  }
}
