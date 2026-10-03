import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Asset {
  type: string;
  body: Buffer;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

/** `web/` sits next to this file in `src` and, copied by the build, in `dist`. */
const WEB_DIR = fileURLToPath(new URL('./web/', import.meta.url));

/**
 * The page's files by URL path, with `index.html` at `/`. They are read once,
 * so a request can only name a file that was in the folder at startup.
 */
function loadAssets(dir: string): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  for (const name of fs.readdirSync(dir).sort()) {
    const type = TYPES[path.extname(name)];
    if (type) assets.set(name === 'index.html' ? '/' : `/${name}`, { type, body: fs.readFileSync(path.join(dir, name)) });
  }
  return assets;
}

export const ASSETS = loadAssets(WEB_DIR);

/** Changes when the page or the compiled server does. */
export function buildId(serverFile: string): string {
  const hash = crypto.createHash('sha256').update(String(fs.statSync(serverFile).mtimeMs));
  for (const { body } of ASSETS.values()) hash.update(body);
  return hash.digest('hex').slice(0, 16);
}
