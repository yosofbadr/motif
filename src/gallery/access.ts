import crypto from 'node:crypto';
import type http from 'node:http';
import { MotifError } from '../shared/errors.js';

/**
 * Who may change things through the gallery server. Any website can send a
 * request to 127.0.0.1, so a change has to come from the gallery's own page
 * and carry the key that `motif gallery` put in the address it opened.
 */

export const KEY_HEADER = 'x-motif-key';
const MAX_BODY = 64 * 1024;

export const newKey = (): string => crypto.randomBytes(24).toString('base64url');

const digest = (text: string) => crypto.createHash('sha256').update(text).digest();

export function hasKey(req: http.IncomingMessage, key: string): boolean {
  const given = req.headers[KEY_HEADER];
  return typeof given === 'string' && crypto.timingSafeEqual(digest(given), digest(key));
}

/**
 * Why a change is refused, or null when it may go ahead. A rendered
 * component has the origin "null", so it fails here even if it learns the key.
 */
export function refusal(req: http.IncomingMessage, key: string): { status: number; error: string; code: string; hint?: string } | null {
  if (req.headers.origin !== `http://${req.headers.host}`) return { status: 403, code: 'FORBIDDEN', error: 'Changes are only accepted from the gallery page.' };
  if (!hasKey(req, key)) {
    return { status: 403, code: 'FORBIDDEN', error: 'This page can no longer make changes.', hint: 'Run "motif gallery" to open a current one.' };
  }
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return { status: 415, code: 'USAGE', error: 'Send JSON.' };
  if (Number(req.headers['content-length']) > MAX_BODY) return { status: 413, code: 'USAGE', error: 'The request is too large.' };
  return null;
}

/** Leaving the loop early closes the connection, which only a body of undeclared length can cause. */
export async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new MotifError('USAGE', 'The request is too large.');
    chunks.push(chunk);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new MotifError('USAGE', 'The request is not valid JSON.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new MotifError('USAGE', 'Send a JSON object.');
  return body as Record<string, unknown>;
}
