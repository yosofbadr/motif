import { h } from './dom.js';

const dark = matchMedia('(prefers-color-scheme: dark)');

export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

export const systemTheme = () => (dark.matches ? 'dark' : 'light');
export const onSystemTheme = (listener) => dark.addEventListener('change', () => listener(systemTheme()));

/**
 * A component running in its own page. The sandbox gives it an opaque origin,
 * so the two sides can only post messages. `allow` adds sandbox permissions.
 */
export function renderFrame({ id, name }, { entry = 0, theme = systemTheme(), allow = '' } = {}) {
  return h('iframe', {
    src: `/render?${new URLSearchParams({ id, entry, theme })}`,
    sandbox: `allow-scripts ${allow}`.trim(),
    title: name,
  });
}

export const setTheme = (frame, theme) => frame.contentWindow?.postMessage({ type: 'motif:theme', theme }, '*');
export const replay = (frame) => frame.contentWindow?.postMessage({ type: 'motif:replay' }, '*');

/** Calls back with the window and the key when F or Escape is pressed inside a component's page. */
export function onRenderKey(listener) {
  addEventListener('message', ({ data, source }) => {
    if (data?.type === 'motif:key') listener(source, String(data.key));
  });
}

/** Calls back with the window a report came from, and its error message, or null when the component has mounted. */
export function onRenderReport(listener) {
  addEventListener('message', ({ data, source }) => {
    if (data?.type === 'motif:ready') listener(source, null);
    if (data?.type === 'motif:error') listener(source, String(data.message));
  });
}
