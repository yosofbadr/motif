import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MotifError } from '../shared/errors.js';
import type { StoredComponent } from '../shared/types.js';
import { FFMPEG_HINT, findTool, runTool } from './clips.js';
import type { Motif } from './motif.js';

/**
 * Pictures of components for an agent that can see. A poster is about 300
 * tokens for the model, so a look at six candidates costs less than reading
 * one source file. Everything comes from files motif already has.
 */

export const MAX_LOOK = 6;
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 3 * 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Frames of a clip on one sheet, left to right and top to bottom. */
const SHEET = { columns: 3, rows: 3, width: 320 } as const;

export interface Look {
  id: string;
  name: string;
  library: string;
  /** `poster` is one still, `frames` is a sheet of stills in time order. */
  shows: 'poster' | 'frames' | null;
  /** Why there is no picture, or not the one that was asked for. */
  note?: string;
  /** Where the user can see it run. */
  demoUrl: string | null;
  /** PNG data. Null when there is no picture. */
  image: Buffer | null;
}

function readPng(file: string): Buffer | string {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) return 'The picture is not a regular file.';
    if (stat.size > MAX_IMAGE_BYTES) return `The picture is larger than ${MAX_IMAGE_BYTES / 1024} KB.`;
    const data = fs.readFileSync(file);
    return data.subarray(0, PNG.length).equals(PNG) ? data : 'The picture is not a PNG file.';
  } catch {
    return 'The picture could not be read.';
  }
}

/** Nine frames spread over the clip, as one PNG. */
async function frameSheet(ffmpeg: string, clip: string): Promise<Buffer | string> {
  const file = path.join(os.tmpdir(), `motif-frames-${crypto.randomBytes(6).toString('hex')}.png`);
  const { columns, rows, width } = SHEET;
  try {
    // Clips are at most 5 s long, so two frames a second fill the sheet; a short clip leaves cells empty.
    await runTool(ffmpeg, [
      '-y', '-loglevel', 'error', '-nostdin', '-f', 'gif', '-t', '5', '-i', clip,
      '-filter_complex', `fps=2,scale=${width}:-2:flags=lanczos,tile=${columns}x${rows}:padding=4:color=gray,format=rgb24`,
      '-frames:v', '1', '-f', 'image2', '-c:v', 'png', file,
    ]);
    return readPng(file);
  } catch (error) {
    return (error as Error).message;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export async function lookAt(motif: Motif, refs: string[], options: { frames?: boolean; env?: NodeJS.ProcessEnv } = {}): Promise<Look[]> {
  const components = refs.map((ref) => motif.getComponent(ref)).filter((c, i, all) => all.findIndex((o) => o.id === c.id) === i);
  if (components.length > MAX_LOOK) throw new MotifError('USAGE', `Look at ${MAX_LOOK} components at most.`);
  if (options.frames && components.length !== 1) throw new MotifError('USAGE', 'Frames work for one component at a time.', { hint: 'Compare stills first, then ask for the frames of one.' });

  const { clip, poster } = motif.previews.lookup();
  const looks: Look[] = [];
  let total = 0;
  for (const component of components) {
    // Search merges copies into one result, so a copy's picture stands in for its group.
    const group = [component.id, ...motif.copiesOf(component)];
    const look = await picture(component, group.map(clip).find(Boolean), group.map(poster).find(Boolean));
    if (look.image && total + look.image.length > MAX_TOTAL_BYTES) Object.assign(look, { image: null, shows: null, note: 'Left out to keep the answer small. Look at it on its own.' });
    total += look.image?.length ?? 0;
    looks.push(look);
  }
  return looks;

  async function picture(component: StoredComponent, clipFile: string | null | undefined, posterFile: string | null | undefined): Promise<Look> {
    const base = { id: component.id, name: component.name, library: component.library, demoUrl: motif.demoPage(component)?.url ?? null };
    let note: string | undefined;
    if (options.frames) {
      const ffmpeg = findTool('ffmpeg', options.env);
      const sheet = !clipFile ? 'It has no clip.' : !clipFile.endsWith('.gif') ? 'Its clip is not a GIF, so frames cannot be read.' : !ffmpeg ? `ffmpeg is not installed. ${FFMPEG_HINT}` : await frameSheet(ffmpeg, clipFile);
      if (typeof sheet !== 'string') return { ...base, shows: 'frames', note: `Frames every half second, left to right, top to bottom. Empty cells mean the clip ended.`, image: sheet };
      note = `No frames: ${sheet}`;
    }
    const still = posterFile ? readPng(posterFile) : 'Motif has no picture of it.';
    if (typeof still !== 'string') return { ...base, shows: 'poster', ...(note ? { note } : {}), image: still };
    return { ...base, shows: null, note: [note, still].filter(Boolean).join(' '), image: null };
  }
}
