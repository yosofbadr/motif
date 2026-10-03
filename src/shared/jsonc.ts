/**
 * JSON with comments and trailing commas, as editors and TypeScript write it.
 * The edits change one member and leave every other byte alone, so comments
 * and formatting in a file the user owns survive.
 */

/** Index of the next character that is not whitespace or a comment. */
function skip(text: string, i: number): number {
  for (;;) {
    while (i < text.length && /[\s\uFEFF]/.test(text[i]!)) i++;
    if (text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else return i;
  }
}

/** Index just after the string that starts at `i`. */
function stringEnd(text: string, i: number): number {
  for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
  return i + 1;
}

/** Index just after the value that starts at `i`. */
function valueEnd(text: string, i: number): number {
  if (text[i] === '"') return stringEnd(text, i);
  if (text[i] !== '{' && text[i] !== '[') {
    while (i < text.length && !/[\s,\]}/]/.test(text[i]!)) i++;
    return i;
  }
  let depth = 0;
  while (i < text.length) {
    i = skip(text, i);
    const char = text[i];
    if (char === '"') {
      i = stringEnd(text, i);
      continue;
    }
    if (char === '{' || char === '[') depth++;
    if (char === '}' || char === ']') depth--;
    i++;
    if (depth === 0) return i;
  }
  return i;
}

export function parseJsonc(text: string): unknown {
  let out = '';
  for (let i = skip(text, 0); i < text.length; ) {
    if (text[i] === '"') {
      const end = stringEnd(text, i);
      out += text.slice(i, end);
      i = end;
    } else {
      const next = skip(text, i + 1);
      const trailing = text[i] === ',' && (text[next] === '}' || text[next] === ']');
      if (!trailing) out += text[i];
      // A comment or a space still separates two tokens.
      if (next > i + 1) out += ' ';
      i = next;
      continue;
    }
    const next = skip(text, i);
    if (next > i) out += ' ';
    i = next;
  }
  return JSON.parse(out);
}

interface Member {
  key: string;
  start: number;
  valueStart: number;
  valueEnd: number;
}

function membersOf(text: string, open: number): Member[] {
  const members: Member[] = [];
  for (let i = skip(text, open + 1); i < text.length && text[i] !== '}'; ) {
    const start = i;
    const keyEnd = stringEnd(text, i);
    const valueStart = skip(text, skip(text, keyEnd) + 1);
    const end = valueEnd(text, valueStart);
    members.push({ key: JSON.parse(text.slice(start, keyEnd)) as string, start, valueStart, valueEnd: end });
    i = skip(text, end);
    if (text[i] === ',') i = skip(text, i + 1);
  }
  return members;
}

/** Whitespace at the start of the line that contains `i`. */
function indentAt(text: string, i: number): string {
  return /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', i - 1) + 1))![0];
}

function render(value: unknown, indent: string, unit: string): string {
  return JSON.stringify(value, null, unit).replaceAll('\n', `\n${indent}`);
}

/** Set the member at `keys`, creating the objects on the way. `text` must hold an object. */
export function setMember(text: string, keys: string[], value: unknown): string {
  parseJsonc(text);
  let open = skip(text, 0);
  for (const [depth, key] of keys.entries()) {
    if (text[open] !== '{') throw new Error(`"${keys.slice(0, depth).join('.')}" is not an object`);
    const members = membersOf(text, open);
    const member = members.find((m) => m.key === key);
    const last = depth === keys.length - 1;
    if (member && !last) {
      open = member.valueStart;
      continue;
    }
    const outer = indentAt(text, open);
    const inner = members[0] && text.slice(open, members[0].start).includes('\n') ? indentAt(text, members[0].start) : `${outer}  `;
    const unit = inner.startsWith(outer) && inner.length > outer.length ? inner.slice(outer.length) : '  ';
    if (member) return text.slice(0, member.valueStart) + render(value, inner, unit) + text.slice(member.valueEnd);
    const nested = keys.slice(depth + 1).reduceRight<unknown>((v, k) => ({ [k]: v }), value);
    const line = `\n${inner}${JSON.stringify(key)}: ${render(nested, inner, unit)}`;
    const before = members.at(-1);
    if (before) return `${text.slice(0, before.valueEnd)},${line}${text.slice(before.valueEnd)}`;
    const rest = text.slice(open + 1);
    return `${text.slice(0, open + 1)}${line}${/^[ \t]*\r?\n/.test(rest) ? '' : `\n${outer}`}${rest}`;
  }
  return text;
}

/** Remove the member at `keys`. Text without that member comes back unchanged. */
export function removeMember(text: string, keys: string[]): string {
  parseJsonc(text);
  let open = skip(text, 0);
  for (const key of keys.slice(0, -1)) {
    if (text[open] !== '{') return text;
    const parent = membersOf(text, open).find((m) => m.key === key);
    if (!parent) return text;
    open = parent.valueStart;
  }
  if (text[open] !== '{') return text;
  const members = membersOf(text, open);
  const index = members.findIndex((m) => m.key === keys.at(-1));
  const member = members[index];
  if (!member) return text;
  if (members.length === 1 && !/\/[/*]/.test(text.slice(open, member.start))) {
    const close = valueEnd(text, open) - 1;
    if (!/\/[/*]/.test(text.slice(member.valueEnd, close))) return `${text.slice(0, open)}{}${text.slice(close + 1)}`;
  }
  const comma = skip(text, member.valueEnd);
  const hasComma = text[comma] === ',';
  let start = member.start;
  let end = hasComma ? comma + 1 : member.valueEnd;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineRest = /^[ \t]*(?:\r?\n|$)/.exec(text.slice(end));
  if (text.slice(lineStart, start).trim() === '' && lineRest) {
    start = lineStart;
    end += lineRest[0].length;
  }
  const cut = text.slice(0, start) + text.slice(end);
  const before = members[index - 1];
  if (hasComma || !before) return cut;
  // It was the last member, so the comma before it goes too.
  const orphan = skip(text, before.valueEnd);
  return cut.slice(0, orphan) + cut.slice(orphan + 1);
}
