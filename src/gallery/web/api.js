import { splitKey } from './route.js';

const STORED_KEY = 'motif-key';

/**
 * `motif gallery` opens the page with a key that lets it make changes. The key
 * moves from the address to storage, so that links people copy leave it out
 * and new tabs still have it.
 */
export function takeKey() {
  const { hash, key } = splitKey(location.hash);
  if (!key) return;
  localStorage.setItem(STORED_KEY, key);
  history.replaceState(null, '', location.pathname + (hash === '#/' ? '' : hash));
}

const keyHeader = () => ({ 'X-Motif-Key': localStorage.getItem(STORED_KEY) ?? '' });

/** Controls that change something have the class `change` and are hidden without a good key. */
const allowChanges = (allowed) => document.documentElement.classList.toggle('can-change', allowed);
export const canChange = () => document.documentElement.classList.contains('can-change');

/** The browser's own words for a server that is gone, "Failed to fetch", say nothing about what to do. */
async function request(path, options) {
  try {
    return await fetch(path, options);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw Object.assign(new Error('The gallery server stopped answering.'), { hint: 'Run "motif gallery" to open it again.' });
  }
}

export async function checkKey() {
  const response = await request('/api/session', { headers: keyHeader() });
  allowChanges((await response.json()).canChange);
}

async function answer(response) {
  const data = await response.json();
  if (response.ok) return data;
  if (data.code === 'FORBIDDEN') allowChanges(false);
  throw Object.assign(new Error(data.error ?? response.statusText), { hint: data.hint });
}

/** GET a JSON route. Parameters that are empty or unset are left out. */
export async function getJson(path, parameters = {}, signal) {
  const query = new URLSearchParams(Object.entries(parameters).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  return answer(await request(`${path}?${query}`, { signal }));
}

/** Change something. */
export async function post(path, body) {
  return answer(await request(path, { method: 'POST', headers: { ...keyHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
}

export const mediaUrl = (kind, id) => `/media/${kind}?${new URLSearchParams({ id })}`;
