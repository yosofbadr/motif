import { $, h } from './dom.js';

let timer;

/** One line at the bottom of the window, over anything else that is open. */
export function notify(text, hint) {
  const notice = $('#notice');
  notice.replaceChildren(h('strong', {}, text), hint ? ` ${hint}` : '');
  notice.hidePopover();
  notice.showPopover();
  clearTimeout(timer);
  timer = setTimeout(() => notice.hidePopover(), hint ? 8000 : 5000);
}

export const report = (error) => notify(error.message, error.hint);

/** Ask before something that cannot be undone. Resolves to whether to go on. */
export function confirm({ title, text, action }) {
  const dialog = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-action').textContent = action;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true }));
}

$('#confirm-action').addEventListener('click', () => $('#confirm').close('yes'));
$('#confirm-cancel').addEventListener('click', () => $('#confirm').close());
