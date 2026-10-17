import { $, h } from './dom.js';

let timer;

/** One line at the bottom of the window, over anything else that is open. */
export function notify(text, hint) {
  const notice = $('#notice');
  dismiss();
  // Everything outside an open dialog is inert, and a screen reader would not read it out.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(notice);
  notice.showPopover();
  notice.replaceChildren(h('strong', {}, text), hint ? ` ${hint}` : '');
  timer = setTimeout(dismiss, hint ? 8000 : 5000);
}

export function dismiss() {
  clearTimeout(timer);
  $('#notice').hidePopover();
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
