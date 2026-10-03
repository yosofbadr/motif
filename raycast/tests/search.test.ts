import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALL, CLIPS, filterFor } from "../src/lib/filters";
import { createSearch } from "../src/lib/search";

const fromCli = { total: 1, totalIsLowerBound: false, results: [] };
const row = { id: "ui/dock", name: "Dock", clipPath: "/clips/dock.webp", posterPath: null };
const request = { text: "dock", filter: ALL, limit: 40, offset: 0 };

let server: http.Server | undefined;
afterEach(() => server?.close());

/** A server that answers every request with `status`, and the queries it received. */
async function serve(status = 200) {
  const asked: URLSearchParams[] = [];
  server = http.createServer((message, response) => {
    asked.push(new URL(message.url!, "http://localhost").searchParams);
    response.writeHead(status).end(JSON.stringify({ total: 1, totalIsLowerBound: false, results: [row] }));
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, asked };
}

describe("search", () => {
  it("asks the server, and starts it once", async () => {
    const { url, asked } = await serve();
    const start = vi.fn(async () => url);
    const run = vi.fn(async () => fromCli);
    const search = createSearch({ start, run });
    const { results } = await search(request);
    await search({ ...request, filter: filterFor("ui", "button"), offset: 40 });
    await search({ ...request, filter: CLIPS });

    expect(results[0]).toMatchObject({ id: "ui/dock", preview: "/clips/dock.webp", poster: null });
    expect(asked[0].get("q")).toBe("dock");
    expect(asked[1].get("library")).toBe("ui");
    expect(asked[1].get("category")).toBe("button");
    expect(asked[1].get("offset")).toBe("40");
    expect(asked[2].get("clips")).toBe("1");
    expect(start).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });

  it("falls back to the CLI, then looks for the server again", async () => {
    const { url } = await serve(500);
    const start = vi.fn(async () => url);
    const run = vi.fn(async () => fromCli);
    const search = createSearch({ start, run });
    expect(await search({ ...request, text: "--help" })).toBe(fromCli);
    await search(request);

    expect(run).toHaveBeenCalledWith(expect.arrayContaining(["--", "--help"]), expect.anything());
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("does not run the CLI for a search that was cancelled", async () => {
    const { url } = await serve();
    const run = vi.fn(async () => fromCli);
    const search = createSearch({ start: async () => url, run });
    await expect(search(request, AbortSignal.abort())).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
});
