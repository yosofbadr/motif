import { parse, type ParserPlugin } from '@babel/parser';
import { builtinModules } from 'node:module';
import type { ExportedSymbol, PropInfo } from '../../shared/types.js';
import { collapseWhitespace, truncate } from '../../shared/text.js';
import { detectSignals } from './signals.js';

export interface ImportInfo {
  source: string;
  typeOnly: boolean;
}

export interface CodeAnalysis {
  kind: 'code';
  imports: ImportInfo[];
  exports: ExportedSymbol[];
  props: { typeName: string; props: PropInfo[] }[];
  signals: string[];
  hasJsx: boolean;
  /** SPDX-License-Identifier from a header comment, if any. */
  spdx: string | null;
  /** JSDoc block attached to the main export. */
  leadingDoc: string | null;
  /** `typescript` when the file or its script block uses TypeScript. */
  language: 'typescript' | 'javascript';
  parseError: boolean;
}

// The AST is walked generically; Babel node typings add little here.
type Node = { type: string; start?: number | null; end?: number | null; [key: string]: unknown };

const MAX_PROPS_TYPES = 6;
const MAX_PROPS = 40;

export function analyzeCode(filePath: string, text: string): CodeAnalysis {
  const lower = filePath.toLowerCase();
  const ext = lower.slice(lower.lastIndexOf('.'));
  let scripts: { code: string; lang: 'ts' | 'js' }[];
  if (ext === '.vue' || ext === '.svelte' || ext === '.astro') {
    scripts = extractScriptBlocks(text, ext);
  } else {
    scripts = [{ code: text, lang: ext === '.ts' || ext === '.tsx' || ext === '.mts' || ext === '.cts' ? 'ts' : 'js' }];
  }

  const result: CodeAnalysis = {
    kind: 'code',
    imports: [],
    exports: [],
    props: [],
    signals: detectSignals(text),
    hasJsx: false,
    spdx: extractSpdx(text),
    leadingDoc: null,
    language: scripts.some((s) => s.lang === 'ts') ? 'typescript' : 'javascript',
    parseError: false,
  };

  for (const script of scripts) {
    const plugins: ParserPlugin[] = [];
    if (script.lang === 'ts') plugins.push('typescript');
    // `.ts` files must not enable JSX: `<T>value` is a type assertion there.
    if (ext !== '.ts' && ext !== '.mts' && ext !== '.cts') plugins.push('jsx');
    plugins.push('decorators');
    let program: Node;
    try {
      const file = parse(script.code, {
        sourceType: 'module',
        plugins,
        errorRecovery: true,
        allowReturnOutsideFunction: true,
      } as Parameters<typeof parse>[1]) as unknown as Node;
      program = file.program as Node;
    } catch {
      result.parseError = true;
      result.imports.push(...regexImports(script.code));
      continue;
    }
    analyzeProgram(program, script.code, result);
  }

  // SFC files are components even without explicit exports.
  if ((ext === '.vue' || ext === '.svelte' || ext === '.astro') && !result.exports.some((e) => e.isDefault)) {
    const base = filePath.slice(filePath.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    result.exports.unshift({ name: base, kind: 'component', isDefault: true });
    result.hasJsx = true;
  }
  if (ext === '.vue') result.props.push(...vueProps(text));
  result.imports = dedupeImports(result.imports);
  return result;
}

function extractScriptBlocks(text: string, ext: string): { code: string; lang: 'ts' | 'js' }[] {
  if (ext === '.astro') {
    const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    return match ? [{ code: match[1]!, lang: 'ts' }] : [];
  }
  const blocks: { code: string; lang: 'ts' | 'js' }[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const attrs = match[1] ?? '';
    blocks.push({ code: match[2] ?? '', lang: /lang=["']ts["']|lang=["']typescript["']/.test(attrs) ? 'ts' : 'js' });
  }
  return blocks;
}

function analyzeProgram(program: Node, code: string, result: CodeAnalysis): void {
  const body = (program.body as Node[]) ?? [];
  const topLevel = new Map<string, Node>();
  const propsTypes: { typeName: string; props: PropInfo[] }[] = [];

  for (const statement of body) {
    const declaration = unwrapExport(statement);
    if (declaration) collectDeclarationNames(declaration, topLevel);
  }

  for (const statement of body) {
    switch (statement.type) {
      case 'ImportDeclaration': {
        const source = (statement.source as Node).value as string;
        result.imports.push({ source, typeOnly: statement.importKind === 'type' });
        break;
      }
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration': {
        if (statement.source) {
          result.imports.push({ source: (statement.source as Node).value as string, typeOnly: statement.exportKind === 'type' });
        }
        const declaration = statement.declaration as Node | null;
        if (declaration) {
          for (const symbol of symbolsOfDeclaration(declaration, statement.exportKind === 'type')) {
            result.exports.push(symbol);
          }
          captureDoc(statement, result);
        }
        for (const specifier of (statement.specifiers as Node[]) ?? []) {
          if (specifier.type !== 'ExportSpecifier') continue;
          const local = nameOf(specifier.local as Node);
          const exported = nameOf(specifier.exported as Node);
          if (!exported) continue;
          const target = local ? topLevel.get(local) : undefined;
          const typeOnly = statement.exportKind === 'type' || specifier.exportKind === 'type';
          result.exports.push({
            name: exported,
            kind: typeOnly ? 'type' : target ? kindOf(local!, target) : guessKindFromName(exported),
            isDefault: exported === 'default',
          });
        }
        break;
      }
      case 'ExportDefaultDeclaration': {
        const declaration = statement.declaration as Node;
        let name = 'default';
        let kind: ExportedSymbol['kind'] = 'unknown';
        if (declaration.type === 'Identifier') {
          name = declaration.name as string;
          const target = topLevel.get(name);
          kind = target ? kindOf(name, target) : guessKindFromName(name);
        } else {
          const id = declaration.id as Node | undefined;
          if (id?.name) name = id.name as string;
          kind = kindOf(name, declaration);
          if (kind === 'unknown' && containsJsx(declaration)) kind = 'component';
        }
        result.exports.push({ name, kind, isDefault: true });
        captureDoc(statement, result);
        break;
      }
      default:
        break;
    }
    const declaration = unwrapExport(statement);
    if (declaration) {
      for (const props of propsFromDeclaration(declaration, code)) propsTypes.push(props);
    }
  }

  // Svelte 4 props: `export let name = value`.
  for (const statement of body) {
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement.declaration as Node | null;
    if (declaration?.type === 'VariableDeclaration' && declaration.kind === 'let') {
      const props: PropInfo[] = [];
      for (const declarator of declaration.declarations as Node[]) {
        const name = nameOf(declarator.id as Node);
        if (name) props.push({ name, optional: declarator.init != null, defaultValue: sliceOf(declarator.init as Node, code, 60) });
      }
      if (props.length) propsTypes.push({ typeName: 'export let', props });
    }
  }

  // Default values from destructured props of exported components.
  const defaults = new Map<string, string>();
  for (const symbol of result.exports) {
    if (symbol.kind !== 'component') continue;
    const node = topLevel.get(symbol.name);
    const fn = node ? functionOf(node) : null;
    const param = fn ? ((fn.params as Node[]) ?? [])[0] : undefined;
    if (param?.type === 'ObjectPattern') {
      for (const property of (param.properties as Node[]) ?? []) {
        if (property.type !== 'ObjectProperty') continue;
        const key = nameOf(property.key as Node);
        const value = property.value as Node;
        if (key && value.type === 'AssignmentPattern') {
          const literal = sliceOf(value.right as Node, code, 60);
          if (literal) defaults.set(key, literal);
        }
      }
      if (propsTypes.length === 0 && result.language === 'javascript') {
        const props: PropInfo[] = [];
        for (const property of (param.properties as Node[]) ?? []) {
          if (property.type !== 'ObjectProperty') continue;
          const key = nameOf(property.key as Node);
          if (key) props.push({ name: key, optional: true, defaultValue: defaults.get(key) });
        }
        if (props.length) propsTypes.push({ typeName: `${symbol.name} (destructured)`, props: props.slice(0, MAX_PROPS) });
      }
    }
  }
  for (const group of propsTypes) {
    for (const prop of group.props) if (!prop.defaultValue && defaults.has(prop.name)) prop.defaultValue = defaults.get(prop.name);
  }
  result.props.push(...propsTypes.slice(0, MAX_PROPS_TYPES));
  result.hasJsx = result.hasJsx || containsJsx(program);
}

function unwrapExport(statement: Node): Node | null {
  if (statement.type === 'ExportNamedDeclaration') return (statement.declaration as Node | null) ?? null;
  if (statement.type === 'ExportDefaultDeclaration') {
    const declaration = statement.declaration as Node;
    return declaration.type === 'Identifier' ? null : declaration;
  }
  return statement;
}

function collectDeclarationNames(declaration: Node, map: Map<string, Node>): void {
  if (declaration.type === 'VariableDeclaration') {
    for (const declarator of declaration.declarations as Node[]) {
      const name = nameOf(declarator.id as Node);
      if (name) map.set(name, declarator);
    }
    return;
  }
  const id = declaration.id as Node | undefined;
  const name = id ? nameOf(id) : null;
  if (name) map.set(name, declaration);
}

function symbolsOfDeclaration(declaration: Node, typeOnly: boolean): ExportedSymbol[] {
  if (declaration.type === 'VariableDeclaration') {
    return (declaration.declarations as Node[])
      .map((declarator) => {
        const name = nameOf(declarator.id as Node);
        return name ? { name, kind: kindOf(name, declarator), isDefault: false } : null;
      })
      .filter((symbol): symbol is ExportedSymbol => symbol !== null);
  }
  const name = nameOf((declaration.id as Node) ?? { type: 'none' });
  if (!name) return [];
  return [{ name, kind: typeOnly ? 'type' : kindOf(name, declaration), isDefault: false }];
}

function kindOf(name: string, node: Node): ExportedSymbol['kind'] {
  if (/^(TS|Flow)?(Interface|TypeAlias|Enum)Declaration$/.test(node.type) || node.type.startsWith('TS')) {
    return node.type === 'TSEnumDeclaration' ? 'constant' : 'type';
  }
  if (/^use[A-Z0-9]/.test(name)) return 'hook';
  const isPascal = /^[A-Z]/.test(name);
  if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
    const superClass = node.superClass as Node | null;
    const superName = superClass ? sliceName(superClass) : '';
    return /Component$|^LitElement$|^HTMLElement$/.test(superName) ? 'component' : 'unknown';
  }
  const fn = functionOf(node);
  if (fn) {
    if (isPascal && (containsJsx(fn) || isWrapperCall(node))) return 'component';
    return isPascal && containsJsx(node) ? 'component' : 'function';
  }
  const init = node.type === 'VariableDeclarator' ? (node.init as Node | null) : node;
  if (init && isPascal && (isWrapperCall(init) || isStyledCall(init) || containsJsx(init))) return 'component';
  return isPascal && init?.type === 'ObjectExpression' && containsJsx(init) ? 'component' : 'constant';
}

function guessKindFromName(name: string): ExportedSymbol['kind'] {
  if (/^use[A-Z0-9]/.test(name)) return 'hook';
  return 'unknown';
}

/** Returns the function node for function declarations, arrow functions and wrapped components. */
function functionOf(node: Node): Node | null {
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
    return node;
  }
  if (node.type === 'VariableDeclarator') {
    const init = node.init as Node | null;
    return init ? functionOf(init) : null;
  }
  if (node.type === 'CallExpression') {
    for (const arg of (node.arguments as Node[]) ?? []) {
      const fn = functionOf(arg);
      if (fn) return fn;
    }
  }
  if (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression') return functionOf(node.expression as Node);
  return null;
}

function isWrapperCall(node: Node): boolean {
  const init = node.type === 'VariableDeclarator' ? (node.init as Node | null) : node;
  if (!init || init.type !== 'CallExpression') return false;
  const callee = sliceName(init.callee as Node);
  return /(^|\.)(forwardRef|memo|lazy|observer|defineComponent|component\$|createComponent)$/.test(callee);
}

function isStyledCall(node: Node): boolean {
  return node.type === 'TaggedTemplateExpression' && /^styled\b/.test(sliceName(node.tag as Node));
}

function sliceName(node: Node): string {
  if (!node) return '';
  if (node.type === 'Identifier') return node.name as string;
  if (node.type === 'MemberExpression') return `${sliceName(node.object as Node)}.${sliceName(node.property as Node)}`;
  if (node.type === 'CallExpression') return sliceName(node.callee as Node);
  return '';
}

function nameOf(node: Node | null | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name as string;
  if (node.type === 'StringLiteral') return node.value as string;
  return null;
}

function containsJsx(node: unknown, depth = 0): boolean {
  if (!node || typeof node !== 'object' || depth > 60) return false;
  if (Array.isArray(node)) return node.some((child) => containsJsx(child, depth + 1));
  const n = node as Node;
  if (n.type === 'JSXElement' || n.type === 'JSXFragment') return true;
  if (n.type === 'CallExpression') {
    const callee = sliceName(n.callee as Node);
    if (callee === 'React.createElement' || callee === 'createElement' || callee === 'h') return true;
  }
  for (const key in n) {
    if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue;
    const value = n[key];
    if (value && typeof value === 'object' && containsJsx(value, depth + 1)) return true;
  }
  return false;
}

function propsFromDeclaration(declaration: Node, code: string): { typeName: string; props: PropInfo[] }[] {
  const id = declaration.id as Node | undefined;
  const name = id ? nameOf(id) : null;
  if (!name || !/Props$/.test(name)) return [];
  let members: Node[] = [];
  if (declaration.type === 'TSInterfaceDeclaration') {
    members = ((declaration.body as Node).body as Node[]) ?? [];
  } else if (declaration.type === 'TSTypeAliasDeclaration') {
    members = typeLiteralMembers(declaration.typeAnnotation as Node);
  } else {
    return [];
  }
  const props = membersToProps(members, code);
  return props.length ? [{ typeName: name, props }] : [];
}

function typeLiteralMembers(node: Node | null | undefined, depth = 0): Node[] {
  if (!node || depth > 4) return [];
  if (node.type === 'TSTypeLiteral') return (node.members as Node[]) ?? [];
  if (node.type === 'TSIntersectionType' || node.type === 'TSUnionType') {
    return ((node.types as Node[]) ?? []).flatMap((t) => typeLiteralMembers(t, depth + 1));
  }
  if (node.type === 'TSParenthesizedType') return typeLiteralMembers(node.typeAnnotation as Node, depth + 1);
  return [];
}

function membersToProps(members: Node[], code: string): PropInfo[] {
  const props: PropInfo[] = [];
  for (const member of members) {
    if (member.type !== 'TSPropertySignature' && member.type !== 'TSMethodSignature') continue;
    const key = nameOf(member.key as Node);
    if (!key) continue;
    const annotation = member.typeAnnotation as Node | null;
    const typeNode = annotation ? ((annotation.typeAnnotation as Node) ?? annotation) : null;
    props.push({
      name: key,
      optional: member.optional === true,
      type: member.type === 'TSMethodSignature' ? 'function' : sliceOf(typeNode, code, 80),
    });
    if (props.length >= MAX_PROPS) break;
  }
  return props;
}

function sliceOf(node: Node | null | undefined, code: string, max: number): string | undefined {
  if (!node || node.start == null || node.end == null) return undefined;
  return truncate(collapseWhitespace(code.slice(node.start, node.end)), max);
}

function captureDoc(statement: Node, result: CodeAnalysis): void {
  if (result.leadingDoc) return;
  const comments = (statement.leadingComments as Node[] | undefined) ?? [];
  const block = [...comments].reverse().find((c) => c.type === 'CommentBlock' && String(c.value).startsWith('*'));
  if (!block) return;
  const text = String(block.value)
    .split('\n')
    .map((line) => line.replace(/^\s*\*+\s?/, ''))
    .filter((line) => !line.trim().startsWith('@'))
    .join(' ');
  const cleaned = collapseWhitespace(text);
  if (cleaned.length >= 12) result.leadingDoc = truncate(cleaned, 400);
}

function vueProps(text: string): { typeName: string; props: PropInfo[] }[] {
  const generic = /defineProps<\s*\{([\s\S]*?)\}\s*>/.exec(text);
  const props: PropInfo[] = [];
  if (generic) {
    for (const line of generic[1]!.split(/[;\n]/)) {
      const m = /^\s*([A-Za-z_$][\w$]*)(\?)?\s*:\s*(.+?)\s*,?\s*$/.exec(line);
      if (m) props.push({ name: m[1]!, optional: m[2] === '?', type: truncate(m[3]!, 80) });
    }
  }
  return props.length ? [{ typeName: 'defineProps', props: props.slice(0, MAX_PROPS) }] : [];
}

const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[\s\S]*?\sfrom\s+)?['"]([^'"\n]+)['"]/g;

function regexImports(code: string): ImportInfo[] {
  const imports: ImportInfo[] = [];
  let match: RegExpExecArray | null;
  while ((match = IMPORT_RE.exec(code))) imports.push({ source: match[2]!, typeOnly: Boolean(match[1]) });
  return imports;
}

function dedupeImports(imports: ImportInfo[]): ImportInfo[] {
  const map = new Map<string, ImportInfo>();
  for (const item of imports) {
    const existing = map.get(item.source);
    if (!existing) map.set(item.source, { ...item });
    else existing.typeOnly = existing.typeOnly && item.typeOnly;
  }
  return [...map.values()];
}

export function extractSpdx(text: string): string | null {
  const match = /SPDX-License-Identifier:\s*([A-Za-z0-9.+\-() ]+?)\s*(?:\*\/|-->|$)/m.exec(text.slice(0, 4000));
  return match ? match[1]!.trim() : null;
}

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/**
 * Package name for a bare import specifier, or null for relative imports,
 * path aliases, URLs and Node built-ins.
 */
export function packageNameOf(specifier: string): string | null {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('node:')) return null;
  if (/^(@\/|~\/|#|\$|@@\/|virtual:|https?:)/.test(specifier) || specifier === '@' || specifier === '~') return null;
  if (BUILTINS.has(specifier) || BUILTINS.has(specifier.split('/')[0]!)) return null;
  const parts = specifier.split('/');
  if (specifier.startsWith('@')) {
    if (parts.length < 2 || !parts[1]) return null;
    return `${parts[0]}/${parts[1]}`;
  }
  // Single-word aliases such as `cn` or `components` show up in some repos; keep them,
  // they are filtered against package.json later when possible.
  return parts[0]!;
}

export function isRelativeImport(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../');
}
