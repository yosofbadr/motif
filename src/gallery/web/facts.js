import { getJson, mediaUrl } from './api.js';
import { h } from './dom.js';
import { reducedMotion } from './render.js';
import { componentHash } from './route.js';
import { agentPrompt, categoryTitle, engineName, frameworkName, sourceText } from './text.js';
import { pattern } from './tile.js';

function copyButton(label, done, text) {
  const button = h('button', { type: 'button', class: 'button', onclick: async () => {
    try {
      await navigator.clipboard.writeText(await text());
      button.textContent = done;
    } catch (error) {
      button.textContent = `Copy failed: ${error.message}`;
    }
    setTimeout(() => { button.textContent = label; }, 1600);
  } }, label);
  return button;
}

const link = (label, url) => (url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label) : null);
const fact = (label, value) => (value ? [h('dt', {}, label), h('dd', {}, value)] : []);

function propList(props) {
  if (!props.length) return null;
  return h('details', {}, h('summary', {}, `Props (${props.length})`), h('ul', {}, props.map(({ name, type, default: value, required }) =>
    h('li', {}, h('code', {}, name), required ? ' required' : '', type ? h('code', { class: 'secondary' }, value === null ? type : `${type} = ${value}`) : null))));
}

export const clip = ({ id, name }) => h('img', { class: 'clip', src: mediaUrl(reducedMotion.matches ? 'poster' : 'clip', id), alt: `${name}, as its library shows it` });

/**
 * Everything beside the preview: what the component is, whether you may use it and what it needs.
 * `readSource` gives its files, `changes` are the buttons that need the key, and `onFilter` shows the grid with a filter.
 */
export function facts(component, { library, readSource, changes, onFilter }) {
  const filterButton = (label, filter) => h('button', { type: 'button', class: 'link', onclick: () => onFilter(filter) }, label);
  const packages = component.install?.replace(/^npm install /, '').split(' ').join(', ');
  const links = [link('Open docs', component.demoUrl), link('Open source file', component.upstreamUrl)].filter(Boolean);
  return [
    // Next to the live render, which can be empty when a component needs props or a parent.
    component.clip && component.entries.length ? clip(component) : null,
    component.description ? h('p', {}, component.description) : null,
    h('div', { class: 'actions', 'aria-live': 'polite' },
      copyButton('Copy source', 'Source copied', async () => sourceText(await readSource())),
      component.install ? copyButton('Copy install command', 'Command copied', () => component.install) : null,
      copyButton('Copy agent prompt', 'Prompt copied', () => agentPrompt(component)),
      changes),
    links.length ? h('p', { class: 'links' }, links) : null,
    h('dl', {},
      fact('ID', component.id),
      fact('Library', filterButton(library, { library: component.sourceId })),
      fact('Category', component.category && filterButton(categoryTitle(component.category), { category: component.category })),
      fact('Framework', frameworkName(component.framework)),
      fact('Built with', component.engines.map(engineName).join(', ')),
      fact('Packages', packages),
      fact('Needs', component.dependencies.registry.join(', ')),
      fact('Licence', component.license ?? 'Unknown')),
    h('p', { class: 'guidance' }, component.licenseGuidance),
    propList(component.props),
  ].filter(Boolean);
}

/** Components that do much the same, as links. `describe(sourceId)` gives a library's name and dye. */
export async function similar(id, describe) {
  const { results } = await getJson('/api/similar', { id, limit: 6 });
  if (!results.length) return [];
  return [h('section', { class: 'similar' }, h('h3', {}, 'Similar'), results.map((row) => {
    const { dye, library } = describe(row.sourceId);
    return h('a', { href: componentHash(row.id), 'data-dye': dye },
      row.poster ? h('img', { src: mediaUrl('poster', row.id), alt: '' }) : pattern(row.id),
      h('span', { class: 'row-text' }, h('strong', {}, row.name), h('span', {}, library)));
  }))];
}
