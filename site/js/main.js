import { run, tell } from './runner.js';

const boxes = document.querySelectorAll('.live');
const board = document.querySelector('.entrance .live');

/** With reduced motion or data saver, nothing starts until it is asked to. */
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData;

function offer(box) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'run';
  button.textContent = 'Run it';
  button.setAttribute('aria-label', `Run it, ${box.dataset.name}`);
  button.addEventListener('click', () => run(box));
  box.append(button);
}

/** Components start once somebody is here, a little before they come into sight. */
const SIGNS = ['pointermove', 'pointerdown', 'keydown', 'scroll'];
const near = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    near.unobserve(target);
    run(target);
  }
}, { rootMargin: '0px 0px 40% 0px' });
function wake() {
  for (const sign of SIGNS) removeEventListener(sign, wake);
  boxes.forEach((box) => near.observe(box));
}

if (calm) boxes.forEach((box) => { if (box !== board) offer(box); });
else for (const sign of SIGNS) addEventListener(sign, wake, { passive: true });

const words = document.querySelector('#words');
const REST = 'Try it first';

/** One turn when it starts, so people see it move. Then it rests, unless somebody types. */
if (!calm) board.addEventListener('running', () => {
  const show = (text) => { if (!words.value) tell(board, { text }); };
  setTimeout(show, 1200, 'Then take it');
  setTimeout(show, 6000, REST);
}, { once: true });

/** The board shows what is typed. Typing also starts it, if nothing has yet. */
words.addEventListener('input', () => {
  tell(board, { text: words.value.trim() || REST });
  if (!board.querySelector('iframe')) { near.unobserve(board); run(board); }
});

const copy = document.querySelector('#copy');
copy.addEventListener('click', async () => {
  const copied = await navigator.clipboard.writeText(document.querySelector('#commands').textContent).then(() => true, () => false);
  copy.textContent = copied ? 'Copied' : 'Could not copy';
  setTimeout(() => { copy.textContent = 'Copy commands'; }, 1600);
});
