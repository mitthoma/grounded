// One question, start to finish: search, put the passages in order, build the
// answer, check it.

import { answer, type Answer, type AnswerOptions } from './answer';
import type { Db } from './db';
import type { Embedder } from './embed';
import { checkGrounded, type Check } from './ground';
import { reorder, type Reranker } from './rerank';
import { search, unfamiliarWords, type Hit } from './store';

export interface Asked {
  hits: Hit[];
  answer: Answer;
  check: Check;
  /** Which of the optional stages ran. A model that could not be loaded is skipped, not fatal. */
  stages: { meaning: boolean; reranked: boolean };
}

export interface Models {
  embedder?: Embedder | null;
  reranker?: Reranker | null;
}

export const MAX_QUESTION = 400;
/** The search hands this many passages to the reranker, and this many go on to the answer. */
const CANDIDATES = 10;
const KEPT = 8;

export async function ask(db: Db, question: string, { embedder = null, reranker = null }: Models = {}, limits?: AnswerOptions['limits']): Promise<Asked> {
  const text = question.trim().slice(0, MAX_QUESTION);
  // If a model cannot be loaded, the search still works on words alone, and the answer says which it was.
  const embedding = embedder && text ? await embedder.embed([text], 'query').then((v) => v[0]).catch(() => null) : null;
  let hits = text ? await search(db, text, { embedding, limit: CANDIDATES }) : [];
  let reranked = false;
  if (reranker && hits.length > 1) {
    const scores = await reranker.score(text, hits.map((h) => `${h.heading}\n${h.body}`)).catch(() => null);
    if (scores) {
      hits = reorder(hits, scores);
      reranked = true;
    }
  }
  hits = hits.slice(0, KEPT);
  const unfamiliar = text ? await unfamiliarWords(db, text) : null;
  const built = await answer(text, hits, { embedder: embedding ? embedder : null, questionEmbedding: embedding, unfamiliar, limits });
  const bodies = new Map(hits.map((h) => [h.passageId, h.body]));
  return { hits, answer: built, check: checkGrounded(built, (id) => bodies.get(id)), stages: { meaning: Boolean(embedding), reranked } };
}
