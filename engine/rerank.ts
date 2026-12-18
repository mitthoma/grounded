// A second opinion on the order of the passages the search found.
//
// The search compares the question and each passage separately. This model
// reads the question and one passage together and scores how well the passage
// answers it, which is slower and better. It only sees the handful of
// passages the search already picked, so the cost stays small. Like the
// sentence model it runs on this machine, with no key.

import { withModel } from './models';

export const RERANK_MODEL = 'Xenova/ms-marco-MiniLM-L-6-v2';

export interface Reranker {
  name: string;
  /** One score per passage, higher is better. Only meaningful for ordering within one question. */
  score(question: string, passages: string[]): Promise<number[]>;
}

type Loaded = { tokenize: (q: string[], options: Record<string, unknown>) => unknown; model: (inputs: unknown) => Promise<{ logits: { data: ArrayLike<number> } }> };
let loading: Promise<Loaded> | undefined;

export function localReranker(): Reranker {
  return {
    name: RERANK_MODEL,
    async score(question, passages) {
      if (passages.length === 0) return [];
      loading ??= withModel(RERANK_MODEL, async ({ AutoModelForSequenceClassification, AutoTokenizer }, options) => {
        const tokenizer = await AutoTokenizer.from_pretrained(RERANK_MODEL, { local_files_only: options.local_files_only });
        const model = await AutoModelForSequenceClassification.from_pretrained(RERANK_MODEL, options);
        return { tokenize: tokenizer as unknown as Loaded['tokenize'], model: model as unknown as Loaded['model'] };
      });
      const { tokenize, model } = await loading.catch((err) => {
        loading = undefined;
        throw err;
      });
      const inputs = tokenize(passages.map(() => question), { text_pair: passages, padding: true, truncation: true, max_length: 512 });
      const { logits } = await model(inputs);
      return Array.from(logits.data).slice(0, passages.length);
    },
  };
}

/** Puts items in the order of their scores, best first. Equal scores keep the order they came in. */
export function reorder<T>(items: T[], scores: number[]): T[] {
  if (scores.length !== items.length) throw new Error(`${items.length} items but ${scores.length} scores.`);
  return items.map((item, i) => ({ item, score: scores[i] ?? 0, i })).sort((a, b) => b.score - a.score || a.i - b.i).map((x) => x.item);
}
