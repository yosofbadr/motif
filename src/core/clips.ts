import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MotifError } from '../shared/errors.js';
import { POSTER_SUFFIX, PREVIEW_EXTENSIONS, previewStem } from './previews.js';

/**
 * Encodes preview clips: a short looping GIF per component, the format
 * Raycast plays, from the videos a library ships in its repository.
 */

/** Clips above this size are encoded again one step down the ladder. */
export const MAX_CLIP_BYTES = 600 * 1024;
/** Busy clips (shaders, particles) compress poorly in GIF; each step trades smoothness and size for bytes. */
const LADDER = [
  { fps: 12, width: 360, seconds: 5 },
  { fps: 10, width: 300, seconds: 4 },
  { fps: 8, width: 240, seconds: 4 },
] as const;
const TOOL_TIMEOUT_MS = 60_000;
/** Where Homebrew and similar installers put tools, for when PATH is minimal (for example under Raycast). */
const EXTRA_BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

export const FFMPEG_HINT = 'Install ffmpeg: `brew install ffmpeg` on macOS, or your package manager elsewhere.';

/** Find an executable on PATH or in well-known bin directories. Returns an absolute path or null. */
export function findTool(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = [...(env.PATH ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d)), ...EXTRA_BIN_DIRS];
  for (const dir of dirs) {
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // Not here.
    }
  }
  return null;
}

/** Run a tool without a shell. Errors become CLIP errors with the tool's last lines of output. */
export function runTool(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: 'utf8', timeout: TOOL_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new MotifError('CLIP', `${path.basename(file)} failed: ${(stderr || error.message).trim().split('\n').slice(-2).join(' ')}`));
      else resolve(stdout);
    });
  });
}

export interface ClipInput {
  file: string;
  /**
   * ffmpeg demuxer to force. Set it for files from a repository: ffmpeg
   * otherwise detects the format from the content, and a "video" that is
   * really a playlist could make it read other files.
   */
  format?: 'matroska' | 'mov';
  /** Seconds into the input to start at. */
  start?: number;
  /** Seconds to keep. Defaults to the ladder step's length (5 s, then 4 s). */
  seconds?: number;
}

/**
 * Encode `input` as the component's clip in `previewsDir`. The file is
 * written to a temporary name and renamed, and a clip in another format is
 * removed, so a lookup never sees a half-written or stale clip.
 */
export async function encodeClip(ffmpeg: string, input: ClipInput, previewsDir: string, componentId: string): Promise<{ file: string; bytes: number }> {
  const stem = previewStem(componentId);
  const temp = path.join(previewsDir, `.${stem}.${crypto.randomBytes(4).toString('hex')}.gif.tmp`);
  try {
    for (const [step, quality] of LADDER.entries()) {
      const seconds = input.seconds ?? quality.seconds;
      await runTool(ffmpeg, [
        '-y', '-loglevel', 'error', '-nostdin',
        ...(input.format ? ['-f', input.format, '-protocol_whitelist', 'file'] : []),
        ...(input.start ? ['-ss', input.start.toFixed(2)] : []),
        '-t', seconds.toFixed(2), '-i', input.file,
        '-an', '-filter_complex',
        `fps=${quality.fps},scale=${quality.width}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`,
        '-loop', '0', '-f', 'gif', temp,
      ]);
      if (fs.statSync(temp).size <= MAX_CLIP_BYTES || step === LADDER.length - 1) break;
    }
    const file = path.join(previewsDir, stem + '.gif');
    fs.renameSync(temp, file);
    for (const other of PREVIEW_EXTENSIONS) if (other !== '.gif') fs.rmSync(path.join(previewsDir, stem + other), { force: true });
    await makePoster(ffmpeg, file, previewsDir, stem);
    return { file, bytes: fs.statSync(file).size };
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/** Posters match the Raycast grid's 16:9 cells, so the grid neither crops nor letterboxes them. */
const POSTER = { width: 640, height: 360 } as const;

/**
 * Write `<stem>.poster.png`, one still frame of the clip at 640x360, through
 * a temporary file. ffmpeg's thumbnail filter picks the frame closest to the
 * clip's average, which skips blank first frames. The frame is scaled to fit
 * and centred on a blurred, enlarged copy of itself, so a clip of any shape
 * fills the 16:9 poster without bars. Returns null when the clip cannot be
 * decoded (ffmpeg reads animated WebP poorly); grids then show a name tile.
 */
export async function makePoster(ffmpeg: string, clip: string, previewsDir: string, stem: string): Promise<string | null> {
  const file = path.join(previewsDir, stem + POSTER_SUFFIX);
  const temp = path.join(previewsDir, `.${stem}.${crypto.randomBytes(4).toString('hex')}.png.tmp`);
  try {
    await runTool(ffmpeg, [
      '-y', '-loglevel', 'error', '-nostdin',
      ...(clip.endsWith('.gif') ? ['-f', 'gif'] : []),
      '-i', clip, '-filter_complex',
      `thumbnail=n=80,split[a][b];` +
        `[a]scale=${POSTER.width}:${POSTER.height}:force_original_aspect_ratio=increase,crop=${POSTER.width}:${POSTER.height},boxblur=24:2,eq=brightness=-0.04[bg];` +
        `[b]scale=${POSTER.width}:${POSTER.height}:force_original_aspect_ratio=decrease:flags=lanczos[fg];` +
        `[bg][fg]overlay=(W-w)/2:(H-h)/2,format=rgb24`,
      '-frames:v', '1', '-f', 'image2', '-c:v', 'png', temp,
    ]);
    fs.renameSync(temp, file);
    return file;
  } catch {
    return null;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}
