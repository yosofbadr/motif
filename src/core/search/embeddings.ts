import crypto from 'node:crypto';
import path from 'node:path';
import type { ComponentRecord } from '../../shared/types.js';
import { splitIdentifier } from './document.js';

/**
 * Semantic search: each component gets a vector from a small local text
 * embedding model, and a query matches components whose vectors are close
 * to its own, whether or not they share a word ("typing effect" finds
 * TextType). The model runs on this machine through transformers.js, an
 * optional dependency. It is downloaded once from Hugging Face into
 * `<home>/models`; component text never leaves the machine.
 */

export interface Embedder {
  /** Identifies the vectors; changing the model rebuilds them. */
  readonly model: string;
  /** One unit-length vector per text. */
  embed(texts: string[], kind: 'query' | 'document'): Promise<Float32Array[]>;
}

export const MODEL = 'Xenova/bge-small-en-v1.5';
/** bge models expect this prefix on queries, not on documents. */
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
const BATCH = 32;

/** The text a component is embedded from: what it is, not how it is built. */
export function embeddingText(record: Pick<ComponentRecord, 'name' | 'title' | 'description' | 'category' | 'tags' | 'keywords'>): string {
  const names = [...new Set([splitIdentifier(record.name), splitIdentifier(record.title)].map((n) => n.trim()).filter(Boolean))];
  const parts = [
    names.join(', '),
    record.category ? record.category.value.replaceAll('-', ' ') : '',
    record.description ?? '',
    [...record.keywords, ...record.tags.map((t) => t.value.replaceAll('-', ' '))].join(', '),
  ];
  return parts.filter(Boolean).join('. ').slice(0, 800);
}

export function textHash(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
}

export function toBlob(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function fromBlob(blob: Uint8Array): Float32Array {
  // Copy: SQLite's buffer may not be 4-byte aligned.
  return new Float32Array(Uint8Array.from(blob).buffer);
}

export function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

/** Semantic search is on unless MOTIF_SEMANTIC is `off`, `0` or `false`. */
export function semanticEnabled(env: NodeJS.ProcessEnv): boolean {
  return !['off', '0', 'false'].includes((env.MOTIF_SEMANTIC ?? '').trim().toLowerCase());
}

/**
 * The transformers.js embedder, or null when the optional dependency is not
 * installed. The model loads on first use.
 */
export async function openLocalEmbedder(home: string): Promise<Embedder | null> {
  let transformers: typeof import('@huggingface/transformers');
  try {
    transformers = await import('@huggingface/transformers');
  } catch {
    return null;
  }
  transformers.env.cacheDir = path.join(home, 'models');
  transformers.env.allowLocalModels = false;
  let extractor: Promise<import('@huggingface/transformers').FeatureExtractionPipeline> | null = null;
  return {
    model: MODEL,
    async embed(texts, kind) {
      extractor ??= transformers.pipeline('feature-extraction', MODEL, { dtype: 'q8', session_options: { logSeverityLevel: 3 } });
      const run = await extractor;
      const out: Float32Array[] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const batch = texts.slice(i, i + BATCH).map((t) => (kind === 'query' ? QUERY_PREFIX + t : t));
        const tensor = await run(batch, { pooling: 'cls', normalize: true });
        const [rows, dims] = tensor.dims as [number, number];
        const data = tensor.data as Float32Array;
        for (let r = 0; r < rows; r++) out.push(data.slice(r * dims, (r + 1) * dims));
      }
      return out;
    },
  };
}
