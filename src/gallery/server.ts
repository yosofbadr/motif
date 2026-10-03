import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { Motif } from '../core/motif.js';
import { toMotifError, type ErrorCode } from '../shared/errors.js';
import { VERSION } from '../version.js';
import { hasKey, newKey, readBody, refusal } from './access.js';
import { actionRoutes } from './actions.js';
import { apiRoutes, int } from './api.js';
import { ASSETS, buildId } from './assets.js';
import { commandRunner, Jobs, type RunCommand } from './jobs.js';

/**
 * The gallery: one page on 127.0.0.1 that lists the libraries you added and
 * renders their components live. GET and HEAD routes change nothing. Changes
 * are POST requests that need this server's key (see `access.ts`). Rendered
 * components run in a sandboxed iframe with an opaque origin, so they cannot
 * read this API or change anything through it.
 */

export interface GalleryOptions {
  port?: number;
  /** Stop after this long without a request. Off when 0 or unset. */
  idleMs?: number;
  onIdle?: () => void;
  /** Runs the command behind a library change. Tests pass their own. */
  run?: RunCommand;
}

export interface GalleryServer {
  url: string;
  port: number;
  /** Lets the holder make changes. New for every server. */
  key: string;
  close(): Promise<void>;
}

/** Written to `<home>/gallery.json` while a server runs, so the CLI reuses it. Only you can read the file. */
export interface GalleryState {
  pid: number;
  port: number;
  url: string;
  key: string;
  version: string;
}

export const GALLERY_APP_ID = 'motif-gallery';
/** Changes with every build, so the CLI can replace a server left running from an older build. */
export const GALLERY_BUILD = buildId(fileURLToPath(import.meta.url));
const MAX_RENDERS = 4;

const APP_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "media-src 'self'",
  "frame-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Runs at most `limit` tasks at once; the rest wait their turn. */
function limiter(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((resolve) => queue.push(resolve));
    active++;
    try {
      return await task();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

const STATUS: Partial<Record<ErrorCode, number>> = { NOT_FOUND: 404, USAGE: 400, ALREADY_EXISTS: 409 };

const MEDIA_TYPES: Record<string, string> = { '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };

type Route = (query: URLSearchParams, res: http.ServerResponse) => Promise<void> | void;

export async function startGallery(motif: Motif, options: GalleryOptions = {}): Promise<GalleryServer> {
  const renderSlot = limiter(MAX_RENDERS);
  const key = newKey();
  const jobs = new Jobs(options.run ?? commandRunner(motif.paths.home));
  const actions = new Map(Object.entries(actionRoutes(motif, jobs)));
  const inFlight = new Map<string, Promise<string>>();
  let lastRequest = Date.now();
  let port = 0;

  const render = (id: string, entry: number): Promise<string> => {
    const page = `${id}#${entry}`;
    let job = inFlight.get(page);
    if (!job) {
      job = renderSlot(() => motif.render(id, { entry })).then((r) => r.html).finally(() => inFlight.delete(page));
      inFlight.set(page, job);
    }
    return job;
  };

  const send = (res: http.ServerResponse, status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) => {
    res.writeHead(status, {
      'Content-Type': type,
      'Content-Length': Buffer.byteLength(body),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      ...headers,
    });
    res.end(res.req.method === 'HEAD' ? undefined : body);
  };
  const json = (res: http.ServerResponse, status: number, data: unknown) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(data));

  /** `file` comes from a Previews lookup, so it is always one of motif's own pictures. */
  const sendPicture = async (res: http.ServerResponse, file: string | null) => {
    if (!file) return json(res, 404, { error: 'not found' });
    // The macOS app can replace or delete a picture between the lookup and the read.
    let data: Buffer;
    try {
      data = await fs.promises.readFile(file);
    } catch {
      return json(res, 404, { error: 'not found' });
    }
    send(res, 200, MEDIA_TYPES[path.extname(file)]!, data, { 'Cache-Control': 'max-age=300' });
  };

  const pages = [...ASSETS].map(([pathname, { type, body }]): [string, Route] => [
    pathname,
    (_query, res) => send(res, 200, type, body, pathname === '/' ? { 'Content-Security-Policy': APP_CSP } : {}),
  ]);
  const api = Object.entries(apiRoutes(motif)).map(([pathname, route]): [string, Route] => [pathname, async (query, res) => json(res, 200, await route(query))]);

  const routes = new Map<string, Route>([
    ...pages,
    ...api,
    ['/favicon.ico', (_query, res) => send(res, 204, 'image/x-icon', '')],
    ['/api/ping', (_query, res) => json(res, 200, { app: GALLERY_APP_ID, version: VERSION, build: GALLERY_BUILD, pid: process.pid })],
    ['/api/session', (_query, res) => json(res, 200, { canChange: hasKey(res.req, key) })],
    ['/api/job', (_query, res) => json(res, 200, { job: jobs.current })],
    ['/render', async (query, res) => {
      const id = query.get('id') ?? '';
      const entry = int(query.get('entry'), 0, 0, 100);
      // The page runs code from the library. The sandbox gives it an opaque
      // origin even when it is opened directly, so it cannot read this API.
      const sandbox = { 'Content-Security-Policy': 'sandbox allow-scripts allow-popups', 'Cache-Control': 'max-age=60' };
      try {
        send(res, 200, 'text/html; charset=utf-8', await render(id, entry), sandbox);
      } catch (error) {
        const err = toMotifError(error);
        const message = escapeHtml(err.message + (err.hint ? `\n${err.hint}` : ''));
        const body = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><style>body{margin:0;display:grid;place-items:center;height:100vh;font:12px/1.5 ui-monospace,monospace;color:#888;background:transparent;padding:16px;box-sizing:border-box;text-align:center;white-space:pre-wrap}</style><body>${message}<script>parent.postMessage({type:"motif:error",message:${JSON.stringify(err.message).replace(/</g, '\\u003c')}},"*")</script>`;
        send(res, 200, 'text/html; charset=utf-8', body, { 'Content-Security-Policy': "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" });
      }
    }],
    ['/media/poster', (query, res) => sendPicture(res, motif.previews.lookup().poster(query.get('id') ?? ''))],
    ['/media/clip', (query, res) => sendPicture(res, motif.previews.lookup().clip(query.get('id') ?? ''))],
  ]);

  const server = http.createServer(async (req, res) => {
    lastRequest = Date.now();
    // Only this machine, by the names the gallery uses. A page elsewhere that
    // points its own hostname at 127.0.0.1 (DNS rebinding) is refused here.
    const host = req.headers.host ?? '';
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 421, 'text/plain', 'Wrong host');
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://${host}`);
    } catch {
      return send(res, 400, 'text/plain', 'Bad request');
    }
    const route = routes.get(url.pathname);
    const action = actions.get(url.pathname);
    if (!route && !action) return json(res, 404, { error: 'not found' });
    const allowed = action ? ['POST'] : ['GET', 'HEAD'];
    if (!allowed.includes(req.method ?? '')) return send(res, 405, 'text/plain', 'Method not allowed', { Allow: allowed.join(', ') });
    try {
      if (route) return await route(url.searchParams, res);
      const refused = refusal(req, key);
      if (refused) return json(res, refused.status, refused);
      json(res, 200, await action!(await readBody(req)));
    } catch (error) {
      const err = toMotifError(error);
      if (!res.headersSent) json(res, STATUS[err.code] ?? 500, { error: err.message, code: err.code, hint: err.hint ?? null });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => resolve());
  });
  port = (server.address() as AddressInfo).port;

  let idleTimer: NodeJS.Timeout | null = null;
  if (options.idleMs) {
    idleTimer = setInterval(() => {
      if (Date.now() - lastRequest > options.idleMs!) options.onIdle?.();
    }, Math.min(60_000, options.idleMs));
    idleTimer.unref();
  }

  return {
    url: `http://127.0.0.1:${port}/`,
    port,
    key,
    close: () =>
      new Promise<void>((resolve) => {
        if (idleTimer) clearInterval(idleTimer);
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
