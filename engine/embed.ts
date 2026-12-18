// Turning text into a list of numbers that sit close together when two texts
// mean similar things.
//
// The model runs on this machine. No text leaves it and there is no key. It
// is a small open sentence model (384 numbers per text), downloaded once from
// the Hugging Face hub and then cached.

import { withModel } from './models';

export const DIMENSIONS = 384;
export const MODEL = 'Xenova/bge-small-en-v1.5';
/** This model was trained with questions carrying this lead-in, and passages carrying none. */
const QUERY_LEAD = 'Represent this sentence for searching relevant passages: ';

export interface Embedder {
  name: string;
  /** `kind` matters: a question and a passage are prepared differently. */
  embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]>;
}

type Extractor = (texts: string[], options: { pooling: 'cls'; normalize: boolean }) => Promise<{ data: Float32Array; dims: number[] }>;
let loading: Promise<Extractor> | undefined;

export function localModel(): Embedder {
  return {
    name: MODEL,
    async embed(texts, kind) {
      if (texts.length === 0) return [];
      loading ??= withModel(MODEL, ({ pipeline }, options) => pipeline('feature-extraction', MODEL, options) as unknown as Promise<Extractor>);
      const extract = await loading.catch((err) => {
        loading = undefined; // so the next call tries again instead of failing forever
        throw err;
      });
      const out: Float32Array[] = [];
      // Small batches keep memory flat however many passages there are.
      for (let i = 0; i < texts.length; i += 16) {
        const batch = texts.slice(i, i + 16).map((t) => (kind === 'query' ? QUERY_LEAD + t : t));
        const { data, dims } = await extract(batch, { pooling: 'cls', normalize: true });
        const [rows = 0, width = 0] = dims;
        for (let row = 0; row < rows; row++) out.push(data.slice(row * width, (row + 1) * width));
      }
      return out;
    },
  };
}

/**
 * A stand-in for tests: each word is hashed to a few fixed positions, so texts
 * that share words land near each other. It knows nothing about meaning, and
 * is here so tests run in milliseconds with no download.
 */
export function wordHashing(): Embedder {
  return {
    name: 'word-hashing (tests only)',
    async embed(texts) {
      const { words } = await import('./words');
      return texts.map((text) => {
        const v = new Float32Array(DIMENSIONS);
        for (const w of words(text)) {
          let h = 2166136261;
          for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619);
          for (let k = 0; k < 3; k++) {
            h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
            const at = (h >>> 0) % DIMENSIONS;
            v[at] = (v[at] ?? 0) + ((h & 1) === 0 ? 1 : -1);
          }
        }
        const norm = Math.hypot(...v) || 1;
        return v.map((x) => x / norm);
      });
    },
  };
}
