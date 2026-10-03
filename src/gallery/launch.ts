import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Motif } from '../core/motif.js';
import { MotifError } from '../shared/errors.js';
import { VERSION } from '../version.js';
import { cliFile } from './jobs.js';
import { GALLERY_APP_ID, GALLERY_BUILD, startGallery, type GalleryState } from './server.js';

/** A detached gallery stops after this long without a request. The open page pings every minute. */
export const IDLE_MS = 30 * 60 * 1000;

const stateFile = (home: string) => path.join(home, 'gallery.json');

/** The running gallery for this data directory, or null when none answers. */
export async function runningGallery(home: string): Promise<GalleryState | null> {
  let state: GalleryState;
  try {
    state = JSON.parse(fs.readFileSync(stateFile(home), 'utf8')) as GalleryState;
  } catch {
    return null;
  }
  if (!Number.isInteger(state.port) || state.port <= 0 || state.port > 65535) return null;
  const url = `http://127.0.0.1:${state.port}/`;
  try {
    const response = await fetch(`${url}api/ping`, { signal: AbortSignal.timeout(800) });
    const ping = (await response.json()) as { app?: string; version?: string; build?: string; pid?: number };
    if (ping.app !== GALLERY_APP_ID) return null;
    if (ping.version !== VERSION || ping.build !== GALLERY_BUILD) {
      // A server from an older build: stop it, so a fresh one starts.
      if (ping.pid === state.pid && Number.isInteger(state.pid) && state.pid !== process.pid) {
        try {
          process.kill(state.pid, 'SIGTERM');
        } catch {
          // Already gone.
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      return null;
    }
    return { ...state, url };
  } catch {
    return null;
  }
}

/**
 * Serve the gallery in this process until a signal arrives or, with
 * `idleMs`, until nobody has used it for that long.
 */
export async function serveGallery(motif: Motif, options: { port?: number; idleMs?: number; onListening?: (state: GalleryState) => void } = {}): Promise<void> {
  const home = motif.info().home;
  let stop: () => void = () => {};
  const stopped = new Promise<void>((resolve) => (stop = resolve));
  const server = await startGallery(motif, { port: options.port, idleMs: options.idleMs, onIdle: () => stop() });
  const state: GalleryState = { pid: process.pid, port: server.port, url: server.url, key: server.key, version: VERSION };
  // `mode` only applies to a new file.
  fs.rmSync(stateFile(home), { force: true });
  fs.writeFileSync(stateFile(home), JSON.stringify(state), { mode: 0o600 });
  options.onListening?.(state);
  const onSignal = () => stop();
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  await stopped;
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);
  await server.close();
  try {
    const current = JSON.parse(fs.readFileSync(stateFile(home), 'utf8')) as GalleryState;
    if (current.pid === process.pid) fs.rmSync(stateFile(home), { force: true });
  } catch {
    // Already gone.
  }
}

/** Start a gallery in a background process and wait until it answers. */
export async function spawnGallery(home: string, port?: number): Promise<GalleryState> {
  const args = [cliFile(), '--home', home, 'gallery', '--serve', ...(port ? ['--port', String(port)] : [])];
  const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', env: process.env });
  child.unref();
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    const state = await runningGallery(home);
    if (state) return state;
  }
  throw new MotifError('INTERNAL', 'The gallery server did not start within 8 seconds.');
}

/** Open a URL in the default browser. No shell: the URL is one argument. */
export function openInBrowser(url: string): Promise<void> {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(url)) return Promise.reject(new MotifError('USAGE', `Refusing to open ${url}`));
  const [command, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  return new Promise((resolve, reject) => execFile(command, args, (error) => (error ? reject(new MotifError('MISSING_TOOL', `Could not open a browser: ${error.message}`, { hint: `Open ${url} yourself.` })) : resolve())));
}

/** The address of the page, or of one component on it. The key is in the fragment, which browsers never send. */
export function pageUrl({ url, key }: Pick<GalleryState, 'url' | 'key'>, id?: string): string {
  return `${url}#/${id ? `c/${encodeURIComponent(id)}` : ''}?key=${key}`;
}
