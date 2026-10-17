/** `data-display` reads "Data display". */
export function categoryTitle(category) {
  const text = category.replaceAll('-', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const FRAMEWORKS = { react: 'React', vue: 'Vue', svelte: 'Svelte', vanilla: 'HTML and CSS', html: 'HTML and CSS' };
const ENGINES = { gsap: 'GSAP', three: 'Three.js', ogl: 'OGL', webgl: 'WebGL', animejs: 'Anime.js', 'css-transitions': 'CSS transitions', 'css-keyframes': 'CSS keyframes' };

export const frameworkName = (framework) => FRAMEWORKS[framework] ?? categoryTitle(framework);
export const engineName = (engine) => ENGINES[engine] ?? categoryTitle(engine);

const VARIANTS = { ts: 'TypeScript', js: 'JavaScript', tw: 'Tailwind', css: 'CSS' };

/** `ts-tw` reads "TypeScript, Tailwind". Any other label is a copy's own name and stays as it is. */
export function variantTitle(label) {
  const words = label.split('-').map((part) => VARIANTS[part]);
  return words.every(Boolean) ? words.join(', ') : label;
}

/** The frameworks to choose from. Those that share a name are one choice, with both in its value. */
export function frameworkChoices(frameworks) {
  const names = new Map();
  for (const { framework } of frameworks) names.set(frameworkName(framework), [...(names.get(frameworkName(framework)) ?? []), framework]);
  return [...names].map(([name, values]) => ({ name, value: values.sort().join(',') }));
}

/** One file as it is; several files each under a comment with their name. */
export function sourceText(files) {
  const readable = files.filter((file) => file.content);
  if (readable.length === 1) return readable[0].content;
  return readable.map((file) => `// ${file.label ?? file.path}\n${file.content}`).join('\n\n');
}

function licenceFact({ license, licenseRestricted }) {
  if (!license) return 'Licence: unknown. Use the code as a reference only; do not copy it.';
  if (licenseRestricted) return `Licence: ${license}. Check its terms before you reuse the code, and keep the licence notice.`;
  return `Licence: ${license}. Keep the licence notice when you copy code.`;
}

/** What to paste into a coding agent to hand it a component. The macOS app copies the same text. */
export function agentPrompt(component) {
  const facts = [
    `motif id: ${component.id}`,
    licenceFact(component),
    component.upstreamUrl && `Upstream: ${component.upstreamUrl}`,
    component.demoUrl && `Demo: ${component.demoUrl}`,
  ];
  return [
    `Use the "${component.name}" component from ${component.library} in this project.`,
    '',
    ...facts.filter(Boolean).map((fact) => `- ${fact}`),
    '',
    `Read its source with the motif MCP tool \`get_component_source\` ({"id": "${component.id}"}), or run \`motif source ${component.id}\` in a terminal.`,
    "Adapt it to this project's conventions instead of copying it unchanged.",
  ].join('\n');
}

/** `[A, B, C]` reads "A, B, or C". */
const either = new Intl.ListFormat('en', { type: 'disjunction' });

export const shortlistTitle = ({ task, id }) => task ?? `Shortlist #${id}`;

const pickedName = ({ items, pickedComponentId }) => items.find((item) => item.componentId === pickedComponentId)?.name ?? 'a component that is gone now';

/** The options of a shortlist, or how it was decided, in one line. */
export function shortlistOutcome(shortlist) {
  if (shortlist.status === 'pending') return either.format(shortlist.items.map((item) => item.name));
  if (shortlist.status === 'rejected') return `Rejected all ${shortlist.items.length}`;
  return `${shortlist.origin === 'agent-choice' && shortlist.decidedBy === 'agent' ? 'The agent used' : 'Picked'} ${pickedName(shortlist)}`;
}

export function shortlistVerdict(shortlist) {
  const { status, origin, decidedBy, agent, note } = shortlist;
  const said = note ? ` Note: "${note}"` : '';
  if (origin === 'agent-choice' && decidedBy === 'agent') return `${agent ?? 'The agent'} used ${pickedName(shortlist)}.${said}`;
  const next = origin === 'proposal' ? ` Tell ${agent ?? 'your agent'} to continue.` : '';
  return `${status === 'picked' ? `You picked ${pickedName(shortlist)}.` : 'You rejected all of these.'}${said}${next}`;
}

/** "claude-code in motif", from the agent and the folder it worked in. */
export const shortlistAuthor = ({ agent, project }) => [agent, project?.split(/[\\/]/).at(-1)].filter(Boolean).join(' in ');

const UNITS = [['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3600], ['minute', 60]];
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "yesterday", "3 hours ago". */
export function ago(date, now = Date.now()) {
  const seconds = (now - Date.parse(date)) / 1000;
  const [unit, size] = UNITS.find(([, length]) => seconds >= length) ?? [];
  return unit ? relative.format(-Math.round(seconds / size), unit) : 'just now';
}

export const isFolder = (text) => /^(\/|~\/)/.test(text);
/** Whether text is somewhere to add a library from, and not a search. */
export const isAddress = (text) => isFolder(text) || /^(https:\/\/|git@)/.test(text);

const has = (text, query) => (text ?? '').toLowerCase().includes(query.toLowerCase());

export const popularMatches = (catalog, query) =>
  catalog.filter((entry) => [entry.name, entry.description, entry.repository, ...entry.frameworks].some((text) => has(text, query)));

/** Libraries with the query in their name, then those with it in their description. */
export function directoryMatches(libraries, query) {
  if (!query) return [];
  const named = libraries.filter((library) => has(library.name, query));
  return [...named, ...libraries.filter((library) => !named.includes(library) && has(library.description, query))];
}
