/** Runs a sample component inside a `.live` box. What was in the box stays until the component is ready. */

const SLOW = 15_000;
const frames = new Map();
const told = new WeakMap();
const dark = matchMedia('(prefers-color-scheme: dark)');

/** Scales the component's page with its box, so a component always fills its place. */
const sizes = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) {
    const entry = frames.get(target);
    if (!entry) continue;
    const [x, y, width] = entry.view;
    entry.frame.style.transform = `scale(${contentRect.width / width}) translate(${-x}px, ${-y}px)`;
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

/** Sends props to the component in the box, now or as soon as it is ready. */
export function tell(box, props) {
  told.set(box, props);
  if (box.classList.contains('running')) frames.get(box).frame.contentWindow.postMessage({ type: 'motif:props', props }, '*');
}

/**
 * The box says what to run: data-id and data-name. data-view is the part of
 * the component's page to show, as in an SVG viewBox. data-page is the size of
 * that page, when it is larger than the view.
 */
export function run(box) {
  stop(box);
  box.querySelector('.run')?.remove();
  const { id, name } = box.dataset;
  const view = box.dataset.view.split(' ').map(Number);
  const [width, height] = box.dataset.page?.split(' ') ?? view.slice(2);
  const frame = document.createElement('iframe');
  frame.title = `${name}, running`;
  frame.sandbox = 'allow-scripts';
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  frame.src = `sample/${id.replace('/', '__')}.html${dark.matches ? '?theme=dark' : ''}`;

  const settle = (trouble) => {
    clearTimeout(entry.timer);
    if (box.classList.contains('running') || box.querySelector('.trouble')) return;
    if (!trouble) {
      box.classList.add('running');
      box.dispatchEvent(new Event('running'));
      if (told.has(box)) tell(box, told.get(box));
      return;
    }
    const message = document.createElement('p');
    message.className = 'trouble';
    message.setAttribute('role', 'alert');
    message.textContent = trouble;
    box.append(message);
  };
  const entry = { frame, view, settle, timer: setTimeout(settle, SLOW, 'No answer from esm.sh, where the packages come from. Check your connection and reload.') };
  frames.set(box, entry);
  box.append(frame);
  sizes.observe(box);
}
