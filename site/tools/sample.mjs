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
import { flips, patternPath } from '../js/pattern.js';

const site = path.resolve(import.meta.dirname, '..');
const bin = path.resolve(site, '../dist/cli/bin.js');
const flag = process.argv.indexOf('--home');
const home = flag > 0 ? path.resolve(process.argv[flag + 1]) : path.join(os.tmpdir(), 'motif-site-index');

/** Only libraries whose licence lets the site publish copies of their code. */
const LIBRARIES = ['magicui', 'motion-primitives', 'libraries-dev', 'kokonutui'];

/** Runs in the big loop at the top. */
const HERO = 'kokonutui/liquid-slider';

/**
 * Each of these finishes "Find one that". The build stops unless Motif's own
 * search puts the component first for that phrase. `zoom` enlarges components
 * that are small on a page of their own.
 */
const PHRASES = [
  { phrase: 'flips like a departure board', id: 'kokonutui/split-flap-text', zoom: 1.35 },
  { phrase: 'turns like a page', id: 'kokonutui/page-flip' },
  { phrase: 'breaks like glass', id: 'kokonutui/break-glass-button', zoom: 1.25 },
  { phrase: 'counts up', id: 'magicui/number-ticker', zoom: 1.6 },
  { phrase: 'celebrates', id: 'magicui/confetti' },
];

/** The shortlist section. The reply on the page is the server's own. */
const PROPOSAL = {
  queries: ['thinking indicator', 'AI thinking text shimmer'],
  task: 'thinking state for the chat panel',
  options: [
    { id: 'motion-primitives/text-shimmer-wave', reason: 'A slow wave of light. The quietest of the three.', zoom: 2.3 },
    { id: 'kokonutui/ai-text-loading', reason: 'The words change, so a long wait looks alive.', zoom: 2.3 },
    { id: 'libraries-dev/thinking-orb', reason: 'A shape, not words. Fits next to an avatar.', zoom: 5 },
  ],
};
const COMPONENTS = [HERO, ...PHRASES.map(({ id }) => id), ...PROPOSAL.options.map(({ id }) => id)];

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
    const html = fs.readFileSync(page, 'utf8').replace('<head>', `<head>\n<!-- ${facts.name} from ${name}, MIT. Notices: LICENCES.txt -->\n<meta name="robots" content="noindex">`);
    fs.writeFileSync(page, html);
    return { id, name: facts.name, library: name, dye: library(facts.source.id).dye };
  }),
);

for (const { phrase, id } of PHRASES) {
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

// A real session with the MCP server: search, propose, pick, read the decision.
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
const { shortlist } = await call('propose_options', { task: PROPOSAL.task, options: PROPOSAL.options });
await motif('shortlist', 'pick', String(shortlist.id), '1');
const decision = (await call('get_shortlist', { id: shortlist.id })).next;
await client.close();
const [first] = PROPOSAL.options;
const component = (id) => sample.find((item) => item.id === id);
if (!decision.includes(first.id) || !decision.includes(component(first.id).name)) throw new Error(`get_shortlist now says: ${decision}`);
/** What the server says for each option: only the id and name differ. */
const reply = (id) => decision.replace(first.id, id).replace(component(first.id).name, component(id).name);

/** Single cells, so each can turn. The arcs that make the loop are marked, to carry its colour. */
const LOOP = [[0, 1], [1, 0]];
const ARCS = [['M1 0a1 1 0 0 1-1 1', 'M2 1a1 1 0 0 0-1 1'], ['M1 0a1 1 0 0 0 1 1', 'M0 1a1 1 0 0 1 1 1']];
/** Which arc of each loop cell faces the middle. */
const INNER = [[1, 1], [0, 0]];
const cells = (columns, rows, [left, top], seed) => {
  const random = flips(seed, columns * rows);
  return random.map((flip, i) => {
    const [x, y] = [i % columns, Math.floor(i / columns)];
    const [row, column] = [y - top + 1, x - left + 1];
    const loop = LOOP[row]?.[column];
    const arcs = ARCS[loop ?? flip].map((d, n) => `<path${loop !== undefined && INNER[row][column] === n ? ' class="loop"' : ''} d="${d}"/>`);
    const distance = Math.round(Math.hypot(x - left + 0.5, y - top + 0.5) * 10) / 10;
    return `<g transform="translate(${x * 2} ${y * 2})"><g style="--n:${distance}"><path class="hold" d="M0 0h2v2H0z"/>${arcs.join('')}</g></g>`;
  }).join('');
};
const pattern = (id, columns, rows) => `<svg viewBox="0 0 ${columns * 2} ${rows * 2}" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d="${patternPath(id, columns, rows)}"/></svg>`;

const phrase = ({ phrase, id, zoom = 1 }, i) => {
  const { name, library, dye } = component(id);
  return `
          <li><button type="button" aria-pressed="${i === 0}" data-dye="${dye}" data-id="${id}" data-zoom="${zoom}" data-name="${escape(name)}" data-library="${library}">${phrase}</button></li>`;
};
const candidate = ({ id, reason, zoom }) => {
  const { name, library } = component(id);
  return `
        <li class="candidate">
          <div class="art"><svg viewBox="0 0 4 4" aria-hidden="true">${cells(2, 2, [1, 1], id)}</svg>
            <div class="live" data-id="${id}" data-zoom="${zoom}" data-name="${escape(name)}"></div></div>
          <h3>${escape(name)}</h3>
          <p>${escape(reason)}</p>
          <button type="button" data-reply="${escape(reply(id))}" aria-label="Pick this one, ${escape(name)}">Pick this one</button>
          <small>${library}, MIT licence</small>
        </li>`;
};
const entry = ({ id, name, website, license, dye }) => `
        <li data-dye="${dye}"><a href="${website}">${pattern(id, 4, 3)}<b>${escape(name)}</b><span>${escape(license)}</span></a></li>`;

const parts = {
  field: `<svg viewBox="0 0 14 10" aria-hidden="true">${cells(7, 5, [4, 3], 'motif')}</svg>`,
  phrases: PHRASES.map(phrase).join(''),
  swatch: pattern(PHRASES[0].id, 6, 5),
  candidates: PROPOSAL.options.map(candidate).join(''),
  libraries: catalog.map(entry).join(''),
};
let page = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
for (const [name, html] of Object.entries(parts)) {
  const region = new RegExp(`(<!-- ${name} -->)[^]*?(<!-- /${name} -->)`);
  if (!region.test(page)) throw new Error(`index.html has no ${name} region.`);
  page = page.replace(region, (_, open, close) => `${open}${html}${close}`);
}
write('index.html', page);
console.log(`Wrote ${sample.length} components from ${LIBRARIES.length} libraries.`);
