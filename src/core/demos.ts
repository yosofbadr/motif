import picomatch from 'picomatch';
import { MotifError } from '../shared/errors.js';
import type { Source, StoredComponent } from '../shared/types.js';
import { knownLibrary } from './catalog.js';

export { repositoryOf } from './catalog.js';
import { LOCAL_HOSTS } from './sources/origin.js';
import type { Store } from './storage/store.js';

/**
 * Demo pages: where a component can be seen running, for the Open Demo
 * action. Most libraries do not list these in their repository, so a rule
 * turns a component record into a URL:
 *
 *   https://reactbits.dev/{path:-3}/{slug}
 *
 * Placeholders: `{slug}`, `{name}` (the name in kebab case) and `{path:N}`,
 * segment N of the component's main file path in kebab case, counted from
 * the end when negative (-1 is the file name without its extension).
 */
export interface DemoRule {
  url: string;
  /** Glob on the component's main file path. Null matches every component of the source. */
  match: string | null;
}

export interface StoredDemoRule extends DemoRule {
  sourceId: string;
  position: number;
}

export interface DemoPage {
  url: string;
  /** `component`: set for this component; `rule`: one of your rules; `preset`: built into motif. */
  basis: 'component' | 'rule' | 'preset';
}

const PLACEHOLDER = /\{(slug|name|path:-?\d+)\}|\{[^}]*\}/g;

export function kebab(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase();
}

/** The file a rule's `match` and `{path:N}` refer to. */
export function mainFile(component: Pick<StoredComponent, 'files'>): string | null {
  return (component.files.find((f) => f.role === 'source') ?? component.files[0])?.path ?? null;
}

/** Fill a template for one component. Null when a placeholder has no value. */
export function expandTemplate(template: string, component: Pick<StoredComponent, 'slug' | 'name' | 'files'>): string | null {
  const segments = (mainFile(component) ?? '').split('/').filter(Boolean);
  let missing = false;
  const url = template.replace(PLACEHOLDER, (whole, key: string | undefined) => {
    let value: string | undefined;
    if (key === 'slug') value = component.slug;
    else if (key === 'name') value = kebab(component.name);
    else if (key?.startsWith('path:')) {
      const n = Number(key.slice(5));
      const segment = n < 0 ? segments.at(n) : n > 0 ? segments[n - 1] : undefined;
      const isFile = segment !== undefined && (n === -1 || n === segments.length);
      value = segment === undefined ? undefined : kebab(isFile ? segment.replace(/\.[^.]+$/, '') : segment);
    } else {
      throw new MotifError('USAGE', `Unknown placeholder ${whole} in demo URL.`, { hint: 'Use {slug}, {name} or {path:N}.' });
    }
    if (!value) missing = true;
    return encodeURIComponent(value ?? '');
  });
  return missing ? null : url;
}

/** Demo pages are opened in a browser, so only https (or http on this machine) is accepted. */
export function validateDemoUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MotifError('USAGE', `"${raw}" is not a valid URL.`);
  }
  if (url.username || url.password) throw new MotifError('USAGE', 'Demo URLs with embedded credentials are not accepted.');
  if (url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) return url.toString();
  throw new MotifError('USAGE', `Demo URLs must use https:// (got ${url.protocol}).`);
}

/** The demo page rules motif ships for this library. */
export function presetRules(source: Pick<Source, 'origin'>): DemoRule[] {
  return knownLibrary(source.origin)?.demo ?? [];
}

type RuleRow = { source_id: string; position: number; url: string; match: string | null };

export class Demos {
  constructor(private readonly store: Store) {}

  /** Your rules for a source, or for every source. */
  rules(sourceId?: string): StoredDemoRule[] {
    const rows = (
      sourceId
        ? this.store.db.prepare('SELECT * FROM demo_rules WHERE source_id = ? ORDER BY position').all(sourceId)
        : this.store.db.prepare('SELECT * FROM demo_rules ORDER BY source_id, position').all()
    ) as RuleRow[];
    return rows.map((r) => ({ sourceId: r.source_id, position: Number(r.position), url: r.url, match: r.match }));
  }

  addRule(sourceId: string, rule: DemoRule): StoredDemoRule {
    this.store.requireSource(sourceId);
    // Expanding with sample values checks the placeholders and the resulting URL.
    const sample = expandTemplate(rule.url, { slug: 'slug', name: 'Name', files: [{ path: 'a/b/c/d/e/f/g/h.tsx', role: 'source' }] as StoredComponent['files'] });
    validateDemoUrl(sample ?? rule.url);
    if (rule.match) picomatch(rule.match);
    const next = Number((this.store.db.prepare('SELECT coalesce(max(position), 0) + 1 AS n FROM demo_rules WHERE source_id = ?').get(sourceId) as { n: number }).n);
    this.store.db
      .prepare('INSERT INTO demo_rules (source_id, position, url, match) VALUES (?, ?, ?, ?)')
      .run(sourceId, next, rule.url, rule.match || null);
    return { sourceId, position: next, url: rule.url, match: rule.match || null };
  }

  removeRule(sourceId: string, position: number): void {
    const result = this.store.db.prepare('DELETE FROM demo_rules WHERE source_id = ? AND position = ?').run(sourceId, position);
    if (Number(result.changes) === 0) throw new MotifError('NOT_FOUND', `Source "${sourceId}" has no demo rule ${position}.`, { hint: `Run \`motif demo rules ${sourceId}\`.` });
  }

  setUrl(componentId: string, url: string): void {
    this.store.db.prepare('INSERT INTO demo_urls (component_id, url) VALUES (?, ?) ON CONFLICT (component_id) DO UPDATE SET url = excluded.url').run(componentId, validateDemoUrl(url));
  }

  clearUrl(componentId: string): boolean {
    return Number(this.store.db.prepare('DELETE FROM demo_urls WHERE component_id = ?').run(componentId).changes) > 0;
  }

  page(component: StoredComponent): DemoPage | null {
    return this.resolver()(component);
  }

  /** A lookup that reads each source's rules once, for resolving many components. */
  resolver(): (component: StoredComponent) => DemoPage | null {
    const overrides = new Map((this.store.db.prepare('SELECT component_id, url FROM demo_urls').all() as { component_id: string; url: string }[]).map((r) => [r.component_id, r.url]));
    const cache = new Map<string, { rule: DemoRule; basis: 'rule' | 'preset'; test: (p: string) => boolean }[]>();
    const rulesFor = (sourceId: string) => {
      let rules = cache.get(sourceId);
      if (!rules) {
        const source = this.store.getSource(sourceId);
        const all = [...this.rules(sourceId).map((rule) => ({ rule, basis: 'rule' as const })), ...(source ? presetRules(source) : []).map((rule) => ({ rule, basis: 'preset' as const }))];
        rules = all.map((r) => ({ ...r, test: r.rule.match ? picomatch(r.rule.match, { dot: true }) : () => true }));
        cache.set(sourceId, rules);
      }
      return rules;
    };
    return (component) => {
      const rules = rulesFor(component.sourceId);
      const override = overrides.get(component.id);
      if (override) return { url: override, basis: 'component' };
      const file = mainFile(component) ?? '';
      for (const { rule, basis, test } of rules) {
        if (!test(file)) continue;
        const url = expandTemplate(rule.url, component);
        if (!url) continue;
        try {
          return { url: validateDemoUrl(url), basis };
        } catch {
          continue;
        }
      }
      return null;
    };
  }
}
