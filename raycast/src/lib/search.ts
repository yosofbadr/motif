import { filterArgs, filterParams } from "./filters";
import type { SearchResponse, SearchResult } from "./types";

export interface SearchRequest {
  text: string;
  filter: string;
  limit: number;
  offset: number;
}

interface Connection {
  /** Starts motif's local server, or finds the running one, and returns its address. */
  start: () => Promise<string>;
  /** Runs one `motif` command. */
  run: (args: string[], options: { signal?: AbortSignal }) => Promise<SearchResponse>;
}

/** A row of the server's `/api/search`, where it differs from the CLI's. */
type Row = Omit<SearchResult, "preview" | "poster"> & { clipPath: string | null; posterPath: string | null };

/**
 * Search as you type. A new `motif` process takes about half a second to
 * answer, most of it loading the search model, so searches go to the server
 * that Motif.app and the gallery use too. The CLI answers when it cannot.
 */
export function createSearch({ start, run }: Connection) {
  let server: Promise<string> | undefined;

  return async (request: SearchRequest, signal?: AbortSignal): Promise<SearchResponse> => {
    try {
      server ??= start();
      return await ask(await server, request, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      // It stops after 30 idle minutes, and an update of motif replaces it.
      server = undefined;
      return run(searchArgs(request), { signal });
    }
  };
}

async function ask(server: string, { text, filter, limit, offset }: SearchRequest, signal?: AbortSignal) {
  const url = new URL("api/search", server);
  // `load` waits for the search model, so the first answer is as good as the later ones.
  const params = { q: text, limit: String(limit), offset: String(offset), load: "1", ...filterParams(filter) };
  url.search = new URLSearchParams(params).toString();
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error(`motif's server answered ${response.status}`);
  const { results, ...totals } = (await response.json()) as Omit<SearchResponse, "results"> & { results: Row[] };
  return {
    ...totals,
    results: results.map(({ clipPath, posterPath, ...row }) => ({ ...row, preview: clipPath, poster: posterPath })),
  };
}

function searchArgs({ text, filter, limit, offset }: SearchRequest): string[] {
  const paging = ["--limit", String(limit), "--offset", String(offset)];
  return ["search", ...paging, "--exclude-category", "sound", ...filterArgs(filter), "--", ...(text ? [text] : [])];
}
