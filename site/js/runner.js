/** Runs a sample component inside a `.live` box. What was in the box stays until the component is ready. */

const SLOW = 15_000;
/** Height of a box at zoom 1. */
const FULL = 480;
const frames = new Map();
const dark = matchMedia('(prefers-color-scheme: dark)');

/** Scales the page with its box, so a component fills a small box as it fills a large one. */
const sizes = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) {
    frames.get(target)?.frame.style.setProperty('--zoom', (target.dataset.zoom * contentRect.height) / FULL);
  }
});

addEventListener('message', ({ data, source }) => {
  for (const { frame, settle } of frames.values()) {
    if (frame.contentWindow !== source) continue;
    if (data?.type === 'motif:ready') settle();
    if (data?.type === 'motif:error') settle('This component could not start.');
  }
});

dark.addEventListener('change', () => {
  for (const box of [...frames.keys()]) run(box);
});

function stop(box) {
  const running = frames.get(box);
  if (!running) return;
  clearTimeout(running.timer);
  sizes.unobserve(box);
  running.frame.remove();
  frames.delete(box);
  box.classList.remove('running');
  box.querySelector('.trouble')?.remove();
}

/** The box says what to run: data-id, data-zoom and data-name. */
export function run(box) {
  stop(box);
  const { id, name } = box.dataset;
  const frame = document.createElement('iframe');
  frame.title = `${name}, running`;
  frame.sandbox = 'allow-scripts';
  frame.src = `sample/${id.replace('/', '__')}.html${dark.matches ? '?theme=dark' : ''}`;

  const settle = (trouble) => {
    clearTimeout(entry.timer);
    if (box.classList.contains('running') || box.querySelector('.trouble')) return;
    if (!trouble) {
      box.classList.add('running');
      return;
    }
    const message = document.createElement('p');
    message.className = 'trouble';
    message.setAttribute('role', 'alert');
    message.textContent = trouble;
    box.append(message);
  };
  const entry = { frame, settle, timer: setTimeout(settle, SLOW, 'No answer from esm.sh, where the packages come from. Check your connection and reload.') };
  frames.set(box, entry);
  box.append(frame);
  sizes.observe(box);
}
