import YAML from 'yaml';
import { collapseWhitespace, truncate } from '../../shared/text.js';

export interface DocAnalysis {
  kind: 'doc';
  title: string | null;
  description: string | null;
  headings: string[];
  /** Prose with code blocks, JSX and imports removed. Truncated. */
  text: string;
  /**
   * Strings that may point at implementation files: import specifiers,
   * `filePath`/`name`/`src` attribute values and paths in inline code.
   */
  references: string[];
}

const MAX_TEXT = 4000;

export function analyzeDoc(text: string): DocAnalysis {
  let body = text.replace(/\r\n/g, '\n');
  let title: string | null = null;
  let description: string | null = null;

  const frontmatter = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  if (frontmatter) {
    try {
      const data = YAML.parse(frontmatter[1]!, { maxAliasCount: 10 }) as Record<string, unknown> | null;
      if (data && typeof data === 'object') {
        if (typeof data.title === 'string') title = data.title.trim();
        if (typeof data.description === 'string') description = data.description.trim();
        else if (typeof data.summary === 'string') description = data.summary.trim();
      }
    } catch {
      // Malformed frontmatter is ignored; the body is still indexed.
    }
    body = body.slice(frontmatter[0].length);
  }

  // Next.js style `export const metadata = { title: '...', description: '...' }`.
  const metadata = /export\s+const\s+(?:metadata|meta)\s*=\s*\{([\s\S]*?)\n\}/.exec(body);
  if (metadata) {
    title ??= stringProperty(metadata[1]!, 'title');
    description ??= stringProperty(metadata[1]!, 'description');
  }

  const references = new Set<string>();
  for (const match of body.matchAll(/(?:import|export)\s[^'"\n]*?from\s+['"]([^'"\n]+)['"]/g)) references.add(match[1]!);
  for (const match of body.matchAll(/\b(?:filePath|path|name|src|component|registry)\s*=\s*["'{`]+([^"'`}\n]{2,200})["'`}]/g)) {
    references.add(match[1]!);
  }
  for (const match of body.matchAll(/["'`]((?:@[\w-]+\/)?[\w.-]+(?:\/[\w.-]+)+)["'`]/g)) references.add(match[1]!);

  const headings: string[] = [];
  const proseLines: string[] = [];
  let inFence = false;
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^\s*(import|export)\s/.test(line)) continue;
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const textHeading = stripInline(heading[2]!);
      if (textHeading) headings.push(textHeading);
      if (!title && heading[1] === '#') title = textHeading;
      continue;
    }
    const stripped = stripInline(line.replace(/<[^>]*>/g, ' '));
    if (stripped) proseLines.push(stripped);
  }

  if (!description) {
    const firstParagraph = proseLines.find((line) => line.length > 30 && !/^[|>-]/.test(line));
    if (firstParagraph) description = truncate(firstParagraph, 300);
  }

  return {
    kind: 'doc',
    title,
    description: description ? truncate(collapseWhitespace(description), 500) : null,
    headings: headings.slice(0, 40),
    text: truncate(collapseWhitespace(proseLines.join(' ')), MAX_TEXT),
    references: [...references].slice(0, 200),
  };
}

function stringProperty(source: string, key: string): string | null {
  const re = new RegExp(`\\b${key}\\s*:\\s*(['"\`])((?:\\\\.|(?!\\1)[\\s\\S])*)\\1`);
  const match = re.exec(source);
  return match ? collapseWhitespace(match[2]!.replace(/\\(['"`])/g, '$1')) : null;
}

function stripInline(text: string): string {
  return collapseWhitespace(
    text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[`*_~]/g, '')
      .replace(/\{[^}]*\}/g, ' '),
  );
}
