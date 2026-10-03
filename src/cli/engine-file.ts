import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../version.js';

/** `<home>/engine.json`: how the macOS app and Raycast start this copy of motif. */
export interface EngineFile {
  node: string;
  bin: string;
  version: string;
}

const thisEngine = (): EngineFile => ({
  node: process.execPath,
  bin: fileURLToPath(new URL('./bin.js', import.meta.url)),
  version: VERSION,
});

/**
 * Record where the engine is, when that changed. A run from the TypeScript
 * sources has no `bin.js` that another program could start, so it leaves the
 * file alone.
 */
export function recordEngine(home: string, engine: EngineFile = thisEngine()): void {
  if (!fs.existsSync(engine.bin)) return;
  const file = path.join(home, 'engine.json');
  const content = `${JSON.stringify(engine, null, 2)}\n`;
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return;
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, file);
}
