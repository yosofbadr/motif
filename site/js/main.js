import { patternPath } from './pattern.js';
import { run } from './runner.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

/** With reduced motion or data saver, nothing starts until it is asked to. */
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData;

function offer(box) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'run';
  button.textContent = 'Run it';
  button.setAttribute('aria-label', `Run it, ${box.dataset.name}`);
  button.addEventListener('click', () => { button.remove(); run(box); });
  box.append(button);
}

/** Components start once somebody is here and can see them. */
const SIGNS = ['pointermove', 'pointerdown', 'keydown', 'scroll'];
const seen = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    seen.unobserve(target);
    run(target);
  }
}, { rootMargin: '0px 0px -15% 0px' });
function wake() {
  for (const sign of SIGNS) removeEventListener(sign, wake);
  $$('.live').forEach((box) => seen.observe(box));
}

/* Phrases */
const stage = $('#stage');
const phrases = $$('.phrases button');
function show(button) {
  const { id, zoom, name, library, dye } = button.dataset;
  for (const other of phrases) other.setAttribute('aria-pressed', other === button);
  Object.assign(stage.dataset, { id, zoom, name });
  stage.parentElement.dataset.dye = dye;
  $('.swatch > svg path').setAttribute('d', patternPath(id, 6, 5));
  $('#caption').textContent = `${name} from ${library}, MIT licence`;
}
for (const button of phrases) {
  button.addEventListener('click', () => {
    show(button);
    seen.unobserve(stage);
    $('.run', stage)?.remove();
    run(stage);
  });
}
show(phrases[0]);

/* Shortlist. The loop stays closed around the choice and the other two come undone. */
const candidates = $$('.candidate');
const reply = $('.reply');
const waiting = reply.innerHTML;
function decide(choice) {
  for (const candidate of candidates) {
    const passed = choice !== undefined && candidate !== choice;
    candidate.classList.toggle('passed', passed);
    candidate.classList.toggle('picked', candidate === choice);
    $('.live', candidate).inert = passed;
  }
  if (!choice) {
    reply.innerHTML = waiting;
    return;
  }
  const words = document.createElement('span');
  words.textContent = `Your agent reads: “${$('button[data-reply]', choice).dataset.reply}”`;
  const again = document.createElement('button');
  again.type = 'button';
  again.textContent = 'Choose again';
  again.addEventListener('click', () => { decide(); $('button[data-reply]', choice).focus(); });
  reply.replaceChildren(words, ' ', again);
}
for (const candidate of candidates) $('button[data-reply]', candidate).addEventListener('click', () => decide(candidate));

/* Install commands */
const copy = $('#copy');
copy.addEventListener('click', async () => {
  const copied = await navigator.clipboard.writeText($('#commands').textContent).then(() => true, () => false);
  copy.textContent = copied ? 'Copied' : 'Could not copy';
  setTimeout(() => { copy.textContent = 'Copy commands'; }, 1600);
});

if (calm) $$('.live').forEach(offer);
else for (const sign of SIGNS) addEventListener(sign, wake, { passive: true });
