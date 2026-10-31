/**
 * Rebuilds the sample the site runs: `npm run site:sample`.
 *
 * It asks the built engine for each component below, writes the page the
 * gallery would show to site/sample, and redraws the generated parts of
 * site/index.html. Libraries go to a data directory of
 * their own, so your index stays as it is. Needs `npm run build` first.
 *
 *   node site/tools/sample.mjs [--home <directory>]
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const site = path.resolve(import.meta.dirname, '..');
const bin = path.resolve(site, '../dist/cli/bin.js');
const flag = process.argv.indexOf('--home');
const home = flag > 0 ? path.resolve(process.argv[flag + 1]) : path.join(os.tmpdir(), 'motif-site-index');

/** Only libraries whose licence lets the site publish copies of their code. */
const LIBRARIES = ['motion-primitives', 'libraries-dev', 'kokonutui'];

/**
 * The works, in the order they hang. `view` is the part of the component's page
 * to show, as in an SVG viewBox, and `page` the size of that page when it is
 * larger. `place` is the class that gives the work its spot on the wall.
 */
const HERO = { id: 'kokonutui/split-flap-text', view: '46.5 72 607 56', page: '700 200', props: { text: 'Try it first', length: 12, tileClassName: 'tile' } };

/** The build stops unless Motif's own search puts the component first for its phrase. */
const WORKS = [
  { id: 'kokonutui/page-flip', phrase: 'turns like a page', view: '0 0 500 712', place: 'page' },
  { id: 'kokonutui/break-glass-button', phrase: 'breaks like glass', view: '80 64 400 372', page: '560 500', place: 'glass' },
];

/** The shortlist. The build stops unless an agent can find and propose these three. */
const PROPOSAL = {
  queries: ['thinking indicator', 'AI thinking text shimmer'],
  task: 'thinking state for the chat panel',
  options: [
    { id: 'motion-primitives/text-shimmer-wave', reason: 'A slow wave of light. The quietest of the three.', view: '0 0 300 130' },
    { id: 'kokonutui/ai-text-loading', reason: 'The words change, so a long wait looks alive.', view: '0 0 300 130' },
    { id: 'libraries-dev/thinking-orb', reason: 'A shape, not words. Fits next to an avatar.', view: '0 0 300 130' },
  ],
};
/** Every page takes the site's ground, whatever its library uses, so no edge shows on the wall. */
const GROUND = '<style>:root { --color-zinc-950: #0a0a0a; } html, body { background: light-dark(#ffffff, #0a0a0a) !important; }</style>';

/** The hero shows words of its own, and changes them when the site sends more. */
function withProps(html, props) {
  const edits = [
    [/JSON\.parse\('[^\n]*?', \(key, value\)/, `JSON.parse('${JSON.stringify(props)}', (key, value)`],
    ['if (data.type === "motif:replay") mount();', '$&\n  if (data.type === "motif:props") { Object.assign(samples, data.props); root.render(React.createElement(Boundary)); }'],
  ];
  // Wide enough for a W in the fonts a visitor is likely to have.
  edits.push(['</head>', '<style>.tile { width: .98em !important; }</style>\n</head>']);
  for (const [find, put] of edits) {
    const edited = html.replace(find, put);
    if (edited === html) throw new Error('The rendered page has changed, so the hero cannot set its words.');
    html = edited;
  }
  return html;
}

const COMPONENTS = [HERO, ...WORKS, ...PROPOSAL.options].map(({ id }) => id);

const run = promisify(execFile);
const motif = (...args) => run(process.execPath, [bin, '--home', home, ...args], { maxBuffer: 1 << 26 });
const json = async (...args) => JSON.parse((await motif('--json', ...args)).stdout).data;
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const stem = (id) => id.replace('/', '__');
const write = (file, text) => fs.writeFileSync(path.join(site, file), text);

const catalog = await json('catalog');
const library = (id) => catalog.find((entry) => entry.id === id);

const installed = new Set((await json('sources')).map((source) => source.id));
for (const id of LIBRARIES) if (!installed.has(id)) await motif('add', library(id).repository);

fs.rmSync(path.join(site, 'sample'), { recursive: true, force: true });
fs.mkdirSync(path.join(site, 'sample'));

const sample = await Promise.all(
  COMPONENTS.map(async (id) => {
    const page = path.join(site, 'sample', `${stem(id)}.html`);
    const [facts] = await Promise.all([json('inspect', id), motif('render', id, '--out', page)]);
    if (facts.license?.spdx !== 'MIT') throw new Error(`${id} is ${facts.license?.name}, so the site cannot publish its code.`);
    const { name } = library(facts.source.id);
    const html = fs.readFileSync(page, 'utf8')
      .replace('<head>', `<head>\n<!-- ${facts.name} from ${name}, MIT. Notices: LICENCES.txt -->\n<meta name="robots" content="noindex">`)
      .replace('</head>', `${GROUND}\n</head>`);
    fs.writeFileSync(page, id === HERO.id ? withProps(html, HERO.props) : html);
    return { id, name: facts.name, library: name };
  }),
);

for (const { phrase, id } of WORKS) {
  const [first] = (await json('search', phrase, '-n', '1')).results;
  if (first?.id !== id) throw new Error(`"${phrase}" now finds ${first?.id} first, not ${id}.`);
}

// The licence each library ships, in full, beside the code copied from it.
const notices = LIBRARIES.map((id) => {
  const root = path.join(home, 'sources', id);
  const file = fs.readdirSync(root).find((name) => /^licen[cs]e(\.md|\.txt)?$/i.test(name));
  const used = sample.filter((component) => component.id.startsWith(`${id}/`)).map((component) => component.name);
  return `${library(id).name}\n${library(id).repository}\nUsed here: ${used.join(', ')}\n\n${fs.readFileSync(path.join(root, file), 'utf8').trim()}\n`;
});
const tailwind = fs.readFileSync(path.resolve(site, '../node_modules/tailwindcss/LICENSE'), 'utf8').trim();
notices.push(`Tailwind CSS\nhttps://github.com/tailwindlabs/tailwindcss\nUsed here: the styles compiled into each page\n\n${tailwind}\n`);
write('sample/LICENCES.txt', `The pages and source files in this folder contain code from these projects.\n\n${notices.join(`\n${'-'.repeat(72)}\n\n`)}`);

// A real session with the MCP server: search, then propose.
const client = new Client({ name: 'claude-code', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, '--home', home, 'mcp', '--no-record'], stderr: 'ignore' }));
const call = async (name, args) => {
  const { structuredContent, content } = await client.callTool({ name, arguments: args });
  return structuredContent ?? JSON.parse(content[0].text);
};
const found = new Set();
for (const query of PROPOSAL.queries) for (const { id } of (await call('search_components', { query })).results) found.add(id);
const missing = PROPOSAL.options.filter(({ id }) => !found.has(id));
if (missing.length) throw new Error(`The searches do not find ${missing.map(({ id }) => id).join(', ')}.`);
await call('propose_options', { task: PROPOSAL.task, options: PROPOSAL.options.map(({ id, reason }) => ({ id, reason })) });
await client.close();

const component = (id) => sample.find((item) => item.id === id);
const live = ({ id, view, page }, still = '') => {
  const [, , width, height] = view.split(' ');
  return `<div class="live" style="--w:${width};--h:${height}" data-id="${id}" data-name="${escape(component(id).name)}" data-view="${view}"${page ? ` data-page="${page}"` : ''}>${still}</div>`;
};
const label = ({ id }, line) => `<h3>${escape(component(id).name)}</h3>
          <p>${component(id).library}, MIT licence</p>
          <p>${line}</p>`;

const parts = {
  hero: `
      ${live(HERO, '<img src="board.webp" width="2428" height="224" alt="A split-flap board that reads: try it first">')}
      <div class="label">
          ${label(HERO, `<label for="words">Put your own words on it</label>
          <input id="words" maxlength="${HERO.props.length}" placeholder="Up to ${HERO.props.length} characters" autocomplete="off" spellcheck="false">`)}
      </div>`,
  works: WORKS.map((work) => `
      <figure class="wall work ${work.place}">
        ${live(work)}
        <figcaption class="label">
          ${label(work, `“${escape(work.phrase)}”`)}
        </figcaption>
      </figure>`).join(''),
  three: PROPOSAL.options.map((option) => `
        <li>
          ${live(option)}
          <div class="label">
          ${label(option, escape(option.reason))}
          </div>
        </li>`).join(''),
  libraries: catalog.map(({ name, website }) => `
        <li><a href="${website}">${escape(name)}</a></li>`).join(''),
};
let page = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
for (const [name, html] of Object.entries(parts)) {
  const region = new RegExp(`(<!-- ${name} -->)[^]*?(<!-- /${name} -->)`);
  if (!region.test(page)) throw new Error(`index.html has no ${name} region.`);
  page = page.replace(region, (_, open, close) => `${open}${html}${close}`);
}
write('index.html', page);
console.log(`Wrote ${sample.length} components from ${LIBRARIES.length} libraries.`);
