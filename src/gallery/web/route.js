/**
 * Addresses inside the page, to bookmark or share: `#/c/<id>` for a component,
 * `#/shortlists`, and `#/shortlists/<number>`. Without one it shows the grid.
 */
export const componentHash = (id) => `#/c/${encodeURIComponent(id)}`;
export const shortlistHash = (id) => (id ? `#/shortlists/${id}` : '#/shortlists');

export function componentInHash(hash) {
  const id = /^#\/c\/(.+)$/.exec(hash)?.[1];
  try {
    return id ? decodeURIComponent(id) : null;
  } catch {
    return null; // A stray % in a hand-typed address.
  }
}

/** `{ id }` with the shortlist's number, or null for the list of them. Null for any other address. */
export function shortlistsInHash(hash) {
  const match = /^#\/shortlists(?:\/(\d+))?$/.exec(hash);
  return match && { id: match[1] ? Number(match[1]) : null };
}

/** `#/c/x?key=abc` is the address `#/c/x` and the key `abc`. */
export function splitKey(hash) {
  const [address, key] = hash.split('?key=');
  return { hash: address, key: key || null };
}
