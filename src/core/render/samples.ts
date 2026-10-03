import type { PropInfo, StoredComponent } from '../../shared/types.js';

/**
 * Stand-in props for a component that has no demo. Without its text, items or
 * children such a component draws nothing or throws. Values come from the
 * prop's declared type and name. Props the component can live without are left
 * out, so its own defaults show.
 */

/** A sample as JSON, except that `{"$": "noop"}` stands for a function that does nothing. */
export type Samples = Record<string, unknown>;

export const NOOP = { $: 'noop' } as const;

const IMAGE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#8fa3b8"/><circle cx="470" cy="120" r="46" fill="#f4e3b5"/><path d="M0 400V290l150-110 130 95 95-60 265 185z" fill="#4c6076"/></svg>')}`;
const WORDS = ['Design', 'Build', 'Ship'];
const COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444'];

export const plainName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The props a reader wants first: those of the component itself, not of its parts. */
export function primaryProps(component: StoredComponent): PropInfo[] {
  const wanted = `${plainName(component.name)}props`;
  const groups = component.api.props;
  return (groups.find((group) => plainName(group.typeName) === wanted) ?? groups[0])?.props ?? [];
}

function sampleText(name: string, title: string): string {
  if (/colou?r/i.test(name)) return COLORS[0]!;
  if (/(src|image|img|avatar|poster|logo|cover|thumbnail)(url)?$/i.test(name)) return IMAGE;
  if (/(href|url|link)$/i.test(name)) return '#';
  if (/email/i.test(name)) return 'hello@example.com';
  if (/(date|time)$/i.test(name)) return '2026-01-15';
  if (/^(id|key|name|value|defaultValue)$/.test(name)) return 'sample';
  if (/^(code|snippet)$/i.test(name)) return 'const answer = 42;';
  if (/^(lang|language)$/i.test(name)) return 'tsx';
  if (/description|subtitle|content|body/i.test(name)) return 'A short line of sample text.';
  return title;
}

function sampleNumber(name: string): number {
  if (/^(index|step|currentStep|page|delay)$/i.test(name)) return 0;
  if (/^(total|count|steps|length|columns|rows)/i.test(name)) return 4;
  if (/duration|speed/i.test(name)) return 1;
  return 64;
}

/** The body of `type Name = …` or `interface Name { … }` in the component's own file. */
function declaration(name: string, source: string): string | undefined {
  const start = new RegExp(`\\b(?:type\\s+${name}\\s*=|interface\\s+${name}\\b[^{]*(?=\\{))`).exec(source);
  if (!start) return undefined;
  const from = start.index + start[0].length;
  const rest = source.slice(from, from + 4000);
  const body = rest.trimStart().startsWith('{') ? rest.trimStart() : rest;
  let depth = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if ('{([<'.includes(c)) depth++;
    else if ('})]'.includes(c) || (c === '>' && body[i - 1] !== '=')) depth--;
    if (depth === 0 && c === '}') return body.slice(0, i + 1);
    if (depth === 0 && c === ';') return body.slice(0, i);
  }
  return undefined;
}

/** A value for a declared type, or undefined when nothing sensible fits. `source` is where named types are looked up. */
function sampleValue(name: string, declared: string, title: string, source: string, depth = 0): unknown {
  if (depth > 5) return undefined;
  const type = declared.trim().replace(/^readonly\s+/, '').replace(/^\((.*)\)$/s, '$1').trim();
  const list = /^(?:Readonly)?Array<(.+)>$/s.exec(type)?.[1] ?? /^(.+)\[\]$/s.exec(type)?.[1];
  if (/=>/.test(type) && !type.startsWith('{') && !list) return NOOP;
  if (list && !/^[^(]*\|/.test(type.replace(/\([^)]*\)/g, ''))) {
    if (/^string$/.test(list.trim())) return /colou?r/i.test(name) ? COLORS : /image|src|photo/i.test(name) ? [IMAGE, IMAGE, IMAGE] : WORDS;
    if (/^number$/.test(list.trim())) return [12, 28, 19, 42, 35, 56];
    if (/React(Node|Element)|Element\b/.test(list)) return WORDS;
    const items = WORDS.map((word) => sampleValue(name, list, word, source, depth + 1));
    return items.every((item) => item !== undefined) ? items : undefined;
  }
  if (type.startsWith('{')) return sampleObject(type, title, source, depth);
  const literal = /^\|?\s*(["'])([^"']*)\1/.exec(type)?.[2];
  if (literal !== undefined) return literal;
  if (/^(true|false)\b/.test(type)) return type.startsWith('true');
  const first = type.replace(/^\|\s*/, '').split('|')[0]!.trim();
  if (/^string$/.test(first)) return sampleText(name, title);
  if (/^number$/.test(first)) return sampleNumber(name);
  if (/^boolean$/.test(first)) return /open|visible|show|active|mounted/i.test(name);
  if (/^(React\.)?(ReactNode|ReactElement|ReactChild)\b|^JSX\.Element$/.test(first)) return title;
  if (/^[A-Z]\w*$/.test(first)) {
    const body = declaration(first, source);
    return body && sampleValue(name, body, title, source, depth + 1);
  }
  return undefined;
}

/** `{ title: string; done?: boolean }`, one level at a time. */
function sampleObject(type: string, title: string, source: string, depth: number): Samples | undefined {
  const members = splitMembers(type.slice(1, type.lastIndexOf('}')));
  const result: Samples = {};
  for (const member of members) {
    const match = /^(?:readonly\s+)?["']?([A-Za-z_$][\w$]*)["']?(\?)?\s*:\s*(.+)$/s.exec(member);
    if (!match) continue;
    const value = sampleValue(match[1]!, match[3]!, title, source, depth + 1);
    if (value !== undefined) result[match[1]!] = value;
    else if (!match[2]) return undefined;
  }
  return Object.keys(result).length ? result : undefined;
}

function splitMembers(text: string): string[] {
  const members: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === undefined || (depth === 0 && /[;,\n]/.test(c))) {
      const member = text.slice(start, i).trim();
      if (member) members.push(member);
      start = i + 1;
    } else if ('{([<'.includes(c)) depth++;
    else if ('})]'.includes(c) || (c === '>' && text[i - 1] !== '=')) depth--;
  }
  return members;
}

const EMPTY = new Set(['[]', '{}', "''", '""', 'null', 'undefined']);

/** Sample props for the component itself. `source` is the text of its file. */
export function sampleProps(component: StoredComponent, source: string): Samples {
  const samples: Samples = {};
  const props = primaryProps(component);
  for (const prop of props) {
    if (!prop.type || (prop.defaultValue !== undefined && !EMPTY.has(prop.defaultValue))) continue;
    // Most components draw nothing without these, even when the type calls them optional.
    if (prop.optional && !/^(children|text|texts|words|items|label|title)$/.test(prop.name)) continue;
    const value = sampleValue(prop.name, prop.type, component.name, source);
    if (value !== undefined) samples[prop.name] = value;
  }
  // `children` often comes from an HTML element's props, which the list above does not show.
  const takesContent = /\bchildren\b|PropsWithChildren|ButtonHTMLAttributes|ComponentProps(?:WithoutRef|WithRef)?<\s*["'](?:button|a|div|span)["']/.test(source);
  if (takesContent && !props.some((prop) => prop.name === 'children')) samples.children = component.name;
  return samples;
}
