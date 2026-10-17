import type { Motif } from '../core/motif.js';
import { MotifError } from '../shared/errors.js';
import type { Jobs } from './jobs.js';

/** What the gallery page can change. Each route takes the body of a POST. */
export type Action = (body: Record<string, unknown>) => unknown;

function text(body: Record<string, unknown>, field: string): string {
  const value = body[field];
  if (typeof value !== 'string' || !value.trim()) throw new MotifError('USAGE', `"${field}" is missing.`);
  return value.trim();
}

function shortlistId(body: Record<string, unknown>): number {
  if (!Number.isInteger(body.id)) throw new MotifError('USAGE', '"id" must be the number of a shortlist.');
  return body.id as number;
}

const note = (body: Record<string, unknown>) => (typeof body.note === 'string' ? body.note : null);

/** `https://github.com/owner/name.git` reads "name", and a registry goes by its host. */
export function sourceName(source: string): string {
  const parts = source.replace(/\/+$/, '').split('/');
  const last = parts.at(-1)!.replace(/\.git$/, '');
  return last === 'registry.json' && URL.canParse(source) ? new URL(source).host : last;
}

export function actionRoutes(motif: Motif, jobs: Jobs): Record<string, Action> {
  const libraryNamed = (id: string) => {
    const library = motif.listSources().find((source) => source.id === id);
    if (!library) throw new MotifError('NOT_FOUND', `There is no library "${id}".`);
    return motif.catalog().find((entry) => entry.installed?.sourceId === id)?.name ?? library.name;
  };

  return {
    '/api/favourite': (body) => {
      const id = text(body, 'id');
      if (body.favourite === true) motif.favourites.add(id);
      else if (motif.favourites.has(id)) motif.favourites.remove(id);
      return { id, favourite: body.favourite === true };
    },

    '/api/shortlists/new': (body) => {
      if (!Array.isArray(body.ids) || !body.ids.every((id) => typeof id === 'string')) throw new MotifError('USAGE', '"ids" must be a list of component IDs.');
      const options = (body.ids as string[]).map((id) => ({ id }));
      return { id: motif.shortlists.create({ task: text(body, 'task'), createdBy: 'user', origin: 'user', options }).id };
    },
    '/api/shortlists/pick': (body) => ({ id: motif.shortlists.pick(shortlistId(body), text(body, 'component'), { note: note(body) }).id }),
    '/api/shortlists/reject': (body) => ({ id: motif.shortlists.reject(shortlistId(body), { note: note(body) }).id }),
    '/api/shortlists/remove': (body) => motif.shortlists.remove(shortlistId(body)),

    // The text after `--` cannot be read as an option.
    '/api/libraries/add': (body) => {
      const source = text(body, 'source');
      const known = motif.catalog().find((entry) => entry.repository === source);
      return { job: jobs.start(`Adding ${known?.name ?? sourceName(source)}`, ['add', '--', source]) };
    },
    '/api/libraries/update': (body) => {
      const id = text(body, 'id');
      return { job: jobs.start(`Updating ${libraryNamed(id)}`, ['update', '--', id]) };
    },
    '/api/libraries/remove': (body) => {
      const id = text(body, 'id');
      return { job: jobs.start(`Removing ${libraryNamed(id)}`, ['remove', '--', id]) };
    },
  };
}
