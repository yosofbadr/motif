import pc from 'picocolors';
import type { DemoPage, DemoRule, StoredDemoRule } from '../core/demos.js';
import type { CatalogListing, DirectoryListing, CategoryCounts, ClipOutcome, ClipQueue, ClipSummary, ComponentSource, UpdateResult } from '../core/motif.js';
import type { IndexStats } from '../core/indexer/indexer.js';
import type { Favourite, Classified, SearchResponse, Shortlist, Source, StoredComponent } from '../shared/types.js';
import { truncate } from '../shared/text.js';

export type Colors = ReturnType<typeof pc.createColors>;

export function colors(enabled: boolean): Colors {
  return pc.createColors(enabled);
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function classified<T>(value: Classified<T> | null | undefined, c: Colors): string {
  if (!value) return c.dim('unknown');
  return value.provenance === 'extracted' ? String(value.value) : `${String(value.value)} ${c.dim(`(inferred: ${value.basis})`)}`;
}

export function formatSources(sources: Source[], c: Colors): string {
  if (sources.length === 0) return 'No sources registered. Add one with `motif add <url-or-path>`.';
  const lines: string[] = [];
  for (const s of sources) {
    const status = s.status === 'ready' ? c.green(s.status) : s.status === 'error' ? c.red(s.status) : c.yellow(s.status);
    lines.push(`${c.bold(s.id)}  ${c.dim(s.type)}  ${status}  ${plural(s.componentCount, 'component')}`);
    lines.push(`  ${c.dim('origin')}   ${s.origin}${s.options.subdir ? ` ${c.dim(`(subdir ${s.options.subdir})`)}` : ''}`);
    if (s.revision) lines.push(`  ${c.dim('revision')} ${s.revision.slice(0, 12)}`);
    if (s.license) lines.push(`  ${c.dim('licence')}  ${s.license.spdx ?? s.license.name}${s.license.restrictions?.length ? c.yellow(' (restricted)') : ''}`);
    if (s.indexedAt) lines.push(`  ${c.dim('indexed')}  ${s.indexedAt}`);
    if (s.statusMessage) lines.push(`  ${c.dim('note')}     ${truncate(s.statusMessage, 160)}`);
  }
  return lines.join('\n');
}

export function formatIndexStats(stats: IndexStats, c: Colors): string {
  if (stats.skipped) return `${c.bold(stats.sourceId)}: unchanged since last index (${plural(stats.total, 'component')}). Use --force to reindex.`;
  const parts = [`${stats.added} added`, `${stats.updated} updated`, `${stats.removed} removed`, `${stats.unchanged} unchanged`];
  const lines = [
    `${c.bold(stats.sourceId)}: ${plural(stats.total, 'component')} (${parts.join(', ')}) in ${stats.durationMs} ms`,
    c.dim(`  ${stats.filesScanned} files scanned, ${stats.filesAnalyzed} parsed, detectors ${Object.entries(stats.detectors).map(([k, v]) => `${k}=${v}`).join(' ')}`),
  ];
  for (const warning of stats.warnings.slice(0, 5)) lines.push(c.yellow(`  warning: ${warning}`));
  return lines.join('\n');
}

export function formatUpdateResults(results: UpdateResult[], c: Colors): string {
  return results
    .map((r) => {
      if (!r.ok) return `${c.bold(r.sourceId)}: ${c.red('failed')} ${r.error?.message ?? ''}${r.error?.hint ? `\n  ${c.dim(r.error.hint)}` : ''}`;
      const head = r.revision ? `${c.dim(r.changed ? 'new revision' : 'no new revision')} ${r.revision.slice(0, 12)}\n` : '';
      return `${head}${r.index ? formatIndexStats(r.index, c) : r.sourceId}${r.clips ? `\n${formatClipSummary(r.clips, c)}` : ''}`;
    })
    .join('\n');
}

export function formatSearch(response: SearchResponse, c: Colors): string {
  const lines: string[] = [];
  for (const note of response.notes) lines.push(c.yellow(note));
  if (response.results.length === 0) {
    if (response.total > 0) return [...lines, `No more results: there are ${response.total}. Use a smaller --offset.`].join('\n');
    lines.push(`No matching components.${response.notes.length ? '' : ' Try other words or fewer filters, or see what is indexed with `motif categories`.'}`);
    return lines.join('\n');
  }
  lines.push(c.dim(`${response.total}${response.totalIsLowerBound ? '+' : ''} ${response.total === 1 ? 'match' : 'matches'}${response.terms.length ? ` · searched: ${truncate(response.terms.join(', '), 120)}` : ''}`));
  const frameworks = [...new Set(response.results.map((r) => r.framework))].filter((f) => f !== 'html' && f !== 'unknown');
  if (frameworks.length > 1) lines.push(c.dim(`These are for ${frameworks.join(' and ')}. Use --framework to see one.`));
  response.results.forEach((r, i) => {
    const license = r.license ? (r.licenseRestricted ? c.yellow(r.license) : r.license) : c.red('licence unknown');
    const meta = [r.category, r.framework, r.engines.join('+') || null, license].filter(Boolean).join(' · ');
    lines.push('');
    lines.push(`${c.dim(String(i + 1).padStart(2))}. ${c.bold(r.name)}${r.favourite ? c.yellow(' ★') : ''}  ${c.cyan(r.id)}${r.score ? c.dim(`  ${r.score.toFixed(2)}`) : ''}`);
    if (r.description) lines.push(`    ${truncate(r.description, 150)}`);
    lines.push(`    ${c.dim(meta)}`);
    if (r.matched.length) lines.push(`    ${c.dim(`matched: ${r.matched.join('; ')}`)}`);
    if (r.copies.length) lines.push(`    ${c.dim(`copies: ${truncate(r.copies.join(', '), 150)}`)}`);
  });
  return lines.join('\n');
}

export function formatInspect(data: { component: StoredComponent; source: Source; licenseGuidance: string; preview?: string | null; demo?: DemoPage | null }, c: Colors, full: boolean): string {
  const { component: x, source } = data;
  const lines: string[] = [];
  lines.push(`${c.bold(x.name)}  ${c.cyan(x.id)}`);
  if (x.description) lines.push(x.description + (x.descriptionBasis ? c.dim(`  [${x.descriptionBasis}]`) : ''));
  lines.push('');
  const row = (label: string, value: string) => lines.push(`${c.dim(label.padEnd(13))}${value}`);
  row('library', `${x.library} (${source.type}: ${source.origin})`);
  if (x.revision) row('revision', x.revision);
  row('category', classified(x.category, c));
  row('framework', classified(x.framework, c));
  row('language', x.language);
  if (x.styling.length) row('styling', x.styling.join(', '));
  row('licence', x.license ? `${x.license.spdx ?? x.license.name}${x.license.path ? c.dim(` (${x.license.path})`) : ''}` : c.red('unknown'));
  row('reuse', data.licenseGuidance);
  if (x.animation) row('animation', `${x.animation.engines.join(', ')} ${c.dim(`(${x.animation.basis})`)}`);
  const deps = x.dependencies.runtime.map((d) => (d.version ? `${d.name}@${d.version}` : d.name));
  row('dependencies', deps.length ? `${deps.join(', ')} ${c.dim(`(from ${x.dependencies.basis})`)}` : c.dim('none found'));
  if (x.dependencies.registry.length) row('registry deps', x.dependencies.registry.join(', '));
  const tags = full ? x.tags : x.tags.slice(0, 14);
  if (tags.length) row('behaviour', tags.map((t) => t.value).join(', ') + c.dim(' (inferred from code signals and metadata)'));
  row('detection', `${x.detection.method}, confidence ${x.detection.confidence.toFixed(2)}`);
  if (full) for (const e of x.detection.evidence) lines.push(`${' '.repeat(13)}${c.dim(`- ${e}`)}`);
  lines.push('');
  lines.push(c.bold('Files'));
  for (const f of x.files) lines.push(`  ${f.role.padEnd(8)} ${f.label && f.label !== f.path ? `${f.label} ${c.dim(`→ ${f.path}`)}` : f.path}${f.embedded ? c.dim(' (embedded in JSON)') : ''}`);
  if (x.variants.length) lines.push(`  ${c.dim(`variants: ${x.variants.map((v) => v.label).join(', ')}`)}`);
  if (x.examples.length) {
    lines.push(c.bold('Examples'));
    for (const f of (full ? x.examples : x.examples.slice(0, 4))) lines.push(`  ${f.path}`);
  }
  if (x.docs.length) {
    lines.push(c.bold('Docs'));
    for (const d of x.docs) lines.push(`  ${d.path}${d.title ? c.dim(`  ${d.title}`) : ''}`);
  }
  const components = x.api.exports.filter((e) => e.kind === 'component' || e.kind === 'hook');
  if (components.length || x.api.props.length) {
    lines.push(c.bold('API'));
    if (components.length) lines.push(`  exports: ${components.map((e) => `${e.name}${e.isDefault ? ' (default)' : ''}`).join(', ')}`);
    for (const group of full ? x.api.props : x.api.props.slice(0, 1)) {
      const props = full ? group.props : group.props.slice(0, 16);
      lines.push(`  ${group.typeName}: ${props.map((p) => `${p.name}${p.optional ? '?' : ''}${p.defaultValue ? `=${truncate(p.defaultValue, 24)}` : ''}`).join(', ')}${group.props.length > props.length ? ', …' : ''}`);
    }
  }
  const url = x.upstreamUrl;
  if (url) lines.push(`\n${c.dim('upstream')} ${url}`);
  if (data.demo) lines.push(`${url ? '' : '\n'}${c.dim('demo')}     ${data.demo.url}${c.dim(`  (${DEMO_BASIS[data.demo.basis]})`)}`);
  if (data.preview) lines.push(`${c.dim('clip')}     ${data.preview}`);
  lines.push(c.dim(`\nView source: motif source ${x.id}${x.variants.length ? '  [--variant <label>]' : ''}`));
  return lines.join('\n');
}

export function formatSource(data: ComponentSource, c: Colors): string {
  const lines: string[] = [c.dim(`// ${data.notice}`), c.dim(`// Licence: ${data.licenseGuidance}`)];
  for (const file of data.files) {
    lines.push('');
    lines.push(c.bold(`// ── ${file.label ?? file.path}${file.label && file.label !== file.path ? ` (${file.path})` : ''}`));
    if (file.license) lines.push(c.dim(`// SPDX: ${file.license}`));
    if (file.content == null) {
      lines.push(c.yellow(`// content unavailable: ${file.unavailable}`));
      continue;
    }
    lines.push(file.content);
    if (file.truncated) lines.push(c.yellow(`// … truncated (file is ${file.size} bytes; raise --max-bytes)`));
  }
  if (data.omitted.length) lines.push(c.dim(`\n// Not shown: ${data.omitted.map((f) => f.label ?? f.path).join(', ')} (use --all or --file)`));
  return lines.join('\n');
}

function ago(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function shortlistStatus(s: Shortlist, c: Colors): string {
  if (s.status === 'pending') return c.yellow('waiting for you');
  if (s.status === 'rejected') return c.red('rejected');
  return c.green(s.decidedBy === 'agent' ? 'agent chose' : 'you picked');
}

function shortlistOrigin(s: Shortlist): string {
  const who = s.agent ?? (s.createdBy === 'agent' ? 'agent' : 'you');
  const where = s.project ? ` in ${s.project.split(/[\\/]/).filter(Boolean).pop()}` : '';
  const verb = s.origin === 'proposal' ? 'proposed by' : s.origin === 'agent-choice' ? 'chosen by' : 'made by';
  return `${verb} ${who}${where}`;
}

export function formatFavourites(favourites: Favourite[], c: Colors): string {
  if (favourites.length === 0) return 'No favourites yet. Star a component with `motif fav add <id>`.';
  return favourites
    .map((f) => {
      const license = f.license ? (f.licenseRestricted ? c.yellow(f.license) : f.license) : c.dim('licence unknown');
      const lines = [`${c.yellow('★')} ${c.bold(f.name)}  ${c.cyan(f.componentId)}${f.available ? `  ${license}` : ''}`];
      if (!f.available) lines.push(c.red('  no longer in the index'));
      if (f.note) lines.push(`  ${f.note}`);
      return lines.join('\n');
    })
    .join('\n');
}

export function formatShortlistList(shortlists: Shortlist[], c: Colors): string {
  if (shortlists.length === 0) return 'No shortlists yet. Agents create them with the propose_options tool; you can make one with `motif shortlist new`.';
  return shortlists
    .map((s) => {
      const picked = s.items.find((i) => i.componentId === s.pickedComponentId);
      const summary = picked ? `→ ${picked.name} (${picked.library})` : `${plural(s.items.length, 'option')}`;
      return `${c.bold(`#${s.id}`)}  ${shortlistStatus(s, c)}  ${truncate(s.task ?? c.dim('(no task given)'), 60)}  ${c.dim(summary)}\n     ${c.dim(`${shortlistOrigin(s)} · ${ago(s.createdAt)}`)}`;
    })
    .join('\n');
}

export function formatShortlist(s: Shortlist, c: Colors): string {
  const lines = [
    `${c.bold(`Shortlist #${s.id}`)}  ${shortlistStatus(s, c)}  ${c.dim(`${shortlistOrigin(s)} · ${ago(s.createdAt)}`)}`,
    `Task: ${s.task ?? c.dim('(no task given)')}`,
    '',
  ];
  for (const item of s.items) {
    const mark = item.componentId === s.pickedComponentId ? c.green('✓') : ' ';
    const license = item.license ? (item.licenseRestricted ? c.yellow(item.license) : item.license) : c.dim('licence unknown');
    lines.push(`${mark}${String(item.position).padStart(2)}. ${c.bold(item.name)}  ${c.cyan(item.componentId)}${item.available ? `  ${license}` : ''}`);
    if (!item.available) lines.push(c.red('     no longer in the index'));
    if (item.description) lines.push(`     ${truncate(item.description, 150)}`);
    const meta = [item.framework, item.engines.join('+')].filter(Boolean).join(' · ');
    if (meta) lines.push(c.dim(`     ${meta}`));
    if (item.reason) lines.push(`     ${c.dim('why:')} ${item.reason}`);
  }
  if (s.note) lines.push('', `Note: ${s.note}`);
  lines.push('');
  if (s.status === 'pending') {
    lines.push(c.dim(`Pick: motif shortlist pick ${s.id} <number>   Reject: motif shortlist reject ${s.id} --note "what you want instead"`));
  } else {
    lines.push(c.dim(`Change it: motif shortlist pick ${s.id} <number or component id>`));
  }
  return lines.join('\n');
}

export const DEMO_BASIS: Record<DemoPage['basis'], string> = { preset: 'built-in rule', rule: 'your rule', component: 'set for this component' };

export function formatDemoRules(data: { sourceId: string; rules: StoredDemoRule[]; presets: DemoRule[] }[], c: Colors): string {
  const shown = data.filter((d) => d.rules.length || d.presets.length);
  if (shown.length === 0) return 'No demo rules. Add one with `motif demo add-rule <source> <url-template>`.';
  const rule = (label: string, r: DemoRule) =>
    [`  ${label} ${r.url}`, r.match ? c.dim(`      match   ${r.match}`) : ''].filter(Boolean).join('\n');
  return shown
    .map((d) => [c.bold(d.sourceId), ...d.rules.map((r) => rule(`${r.position}.`, r)), ...d.presets.map((r) => rule(c.dim('built-in'), r))].join('\n'))
    .join('\n\n');
}

export function formatCategories(counts: CategoryCounts, c: Colors): string {
  if (counts.sources.length === 0) return c.dim('No sources yet. Add one with `motif add <repo-url|path>`.');
  const sources = counts.sources.map((source) => {
    const list = counts.categories.filter((r) => r.sourceId === source.id).map((r) => `${r.category} ${r.count}`);
    return `${c.bold(source.id)} ${c.dim(plural(source.count, 'component'))}\n  ${list.length ? list.join(', ') : c.dim('no categories')}`;
  });
  return [...sources, `${c.dim('frameworks in the index:')} ${counts.frameworks.map((f) => `${f.framework} ${f.count}`).join(', ')}`].join('\n');
}

export function formatCatalog(entries: CatalogListing[], c: Colors): string {
  const stars = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  const lines = entries.map((e) => {
    const state = e.installed ? c.green(`added as ${e.installed.sourceId} (${e.installed.components})`) : c.dim(`motif add ${e.repository}`);
    const facts = [e.frameworks.join('/'), e.license, `★ ${stars(e.stars)}`, e.demo.length ? '' : 'no demo pages'].filter(Boolean).join(' · ');
    return `${c.bold(e.name)}  ${c.dim(facts)}\n  ${e.description}\n  ${state}`;
  });
  return lines.join('\n\n');
}

export function formatDirectory(libraries: DirectoryListing[], c: Colors): string {
  if (!libraries.length) return 'No library in the directory matches.';
  return libraries
    .map((l) => `${c.bold(l.name)}  ${c.dim(l.components === null ? '' : `${l.components} items`)}\n${l.description ? `  ${l.description}\n` : ''}  ${l.installed ? c.green('added') : c.dim(`motif add ${l.name}`)}`)
    .join('\n\n');
}

export function formatClipSummary(clips: ClipSummary, c: Colors): string {
  return c.dim(`Made ${clips.made} preview clips from the library's own videos${clips.failed ? ` (${clips.failed} failed)` : ''}.`);
}

export function formatClipPlan(queue: ClipQueue, c: Colors): string {
  const lines = queue.targets.map((t) => `${c.cyan(t.componentId)}  ${c.dim(t.video)}`);
  lines.push(c.dim(`${lines.length ? '\n' : ''}${queue.targets.length} to make; ${queue.skipped} already have a clip; ${queue.withoutVideo} have no video in the repository.`));
  return lines.join('\n');
}

export function formatClipOutcomes(outcomes: ClipOutcome[], queue: ClipQueue, c: Colors): string {
  const lines = outcomes.filter((o) => !o.ok).map((o) => `${c.red('✗')} ${c.cyan(o.componentId)}  ${o.ok ? '' : o.error.message}`);
  const ok = outcomes.filter((o) => o.ok);
  const kb = Math.round(ok.reduce((n, o) => n + (o.ok ? o.bytes : 0), 0) / 1024);
  lines.push(`Made ${ok.length} of ${outcomes.length} clips (${kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`}). ${c.dim(`${queue.skipped} already had a clip; ${queue.withoutVideo} have no video in the repository.`)}`);
  return lines.join('\n');
}
