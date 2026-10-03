// tsc only emits compiled TypeScript. The gallery page is plain HTML, CSS and
// JavaScript, so the build copies it next to the compiled server.
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const target = new URL('dist/gallery/web/', root);
fs.rmSync(target, { recursive: true, force: true });
fs.cpSync(new URL('src/gallery/web/', root), target, { recursive: true });
