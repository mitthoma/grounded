// Builds an answer out of sentences that are already in the sources.
//
// Nothing here writes a sentence. It picks the ones most likely to answer the
// question and returns them word for word, each tied to the characters it was
// copied from. If nothing is close enough, it says so instead of reaching.
//
// A language model can be slotted in later behind the same Answer shape. This
// version needs no model key and cannot make anything up, which makes it the
// baseline any later version has to beat.

import type { Embedder } from './embed';
import { sentences } from './sentences';
import type { Hit } from './store';
import { cosine, coverage, words } from './words';

export interface Citation {
  n: number;
  passageId: number;
  sourceId: string;
  title: string;
  publisher: string;
  url: string;
  heading: string;
  /** Where the quote starts and ends in the source's text. */
  start: number;
  end: number;
  quote: string;
}

export interface Segment {
  text: string;
  /** The `n` of the citation that backs this sentence. */
  citation: number;
}

export interface Answer {
  question: string;
  /** True when nothing in the sources was close enough to quote. */
  refused: boolean;
  segments: Segment[];
  citations: Citation[];
  /** Whether the search could use meaning as well as words. */
  retrieval: 'words-and-meaning' | 'words-only';
  /** Set when the answer declined: why, and the words that tipped it. */
  declined?: {
    why:
      /** The question uses words the sources never use. */
      | 'unfamiliar-words'
      /** No passage is close enough to the question. */
      | 'nothing-close'
      /** The closest passages hold nothing that can be quoted as a sentence, such as a table. */
      | 'nothing-to-quote';
    /** For unfamiliar-words: the words as the asker typed them. */
    missing: string[];
  };
}

/**
 * The numbers that decide when to answer and when to decline. They were set
 * against evals/questions.json, so that file cannot also be the proof they
 * are right. evals/held-out.json is the set they were never adjusted on.
 */
export const LIMITS = {
  /** Decline if more than this share of the question's meaningful words appear nowhere in the sources. */
  maxUnfamiliar: 0.2,
  /** With meaning available: decline unless the closest passage is at least this similar to the question. */
  minSimilarity: 0.62,
  /** Words only: decline unless some passage contains this share of the question's meaningful words. */
  minCoverage: 0.4,
  /** A sentence is kept if it scores at least this share of the best sentence's score. */
  keepWithin: 0.8,
  maxSentences: 3,
  /** Sentences are taken from this many of the top passages. */
  passages: 3,
};

export interface AnswerOptions {
  embedder?: Embedder | null;
  /** The question as numbers, if the search already worked it out. */
  questionEmbedding?: ArrayLike<number> | null;
  /** From unfamiliarWords(): the question's words that no passage uses. */
  unfamiliar?: { missing: string[]; total: number; asWritten?: string[] } | null;
  limits?: Partial<typeof LIMITS>;
}

type Why = NonNullable<Answer['declined']>['why'];
const decline = (question: string, retrieval: Answer['retrieval'], why: Why, missing: string[] = []): Answer => ({ question, refused: true, segments: [], citations: [], retrieval, declined: { why, missing } });

export async function answer(question: string, hits: Hit[], { embedder = null, questionEmbedding = null, unfamiliar = null, limits = {} }: AnswerOptions = {}): Promise<Answer> {
  const L = { ...LIMITS, ...limits };
  const asked = words(question);
  const withMeaning = Boolean(embedder && questionEmbedding);
  const retrieval: Answer['retrieval'] = withMeaning ? 'words-and-meaning' : 'words-only';
  if (hits.length === 0 || asked.length === 0) return decline(question, retrieval, 'nothing-close');

  // Does the question use words the sources never use? Then they cannot answer it, however close a passage looks.
  if (unfamiliar && unfamiliar.total > 0 && unfamiliar.missing.length / unfamiliar.total > L.maxUnfamiliar) return decline(question, retrieval, 'unfamiliar-words', unfamiliar.asWritten?.length ? unfamiliar.asWritten : unfamiliar.missing);

  // Is anything close enough to be worth quoting at all?
  const close = withMeaning
    ? Math.max(...hits.map((h) => h.similarity ?? -1)) >= L.minSimilarity
    : Math.max(...hits.map((h) => coverage(asked, words(`${h.heading} ${h.body}`)))) >= L.minCoverage;
  if (!close) return decline(question, retrieval, 'nothing-close');

  const candidates = hits.slice(0, L.passages).flatMap((hit, rank) => sentences(hit.body).map((s) => ({ hit, rank, s, said: words(s.text) })));
  if (candidates.length === 0) return decline(question, retrieval, 'nothing-to-quote');

  const vectors = withMeaning ? await embedder!.embed(candidates.map((c) => c.s.text), 'passage') : null;
  const scored = candidates.map((c, i) => {
    // The heading counts toward the match, because "The API" above a sentence is part of what the sentence is about.
    const lexical = coverage(asked, [...c.said, ...words(c.hit.heading)]);
    const meaning = vectors ? Math.max(0, cosine(questionEmbedding!, vectors[i]!)) : null;
    const match = meaning === null ? lexical : 0.6 * meaning + 0.4 * lexical;
    return { ...c, score: match / (1 + 0.25 * c.rank) };
  });

  const best = Math.max(...scored.map((c) => c.score));
  if (!(best > 0)) return decline(question, retrieval, 'nothing-to-quote');
  const picked: typeof scored = [];
  for (const c of [...scored].sort((a, b) => b.score - a.score)) {
    if (picked.length >= L.maxSentences || c.score < best * L.keepWithin) break;
    // Two sentences that say the same thing in the same words are one sentence.
    if (picked.some((p) => coverage(c.said, p.said) > 0.8)) continue;
    picked.push(c);
  }
  // Read in the order the sources give them: best passage first, and top to bottom within it.
  picked.sort((a, b) => a.rank - b.rank || a.s.start - b.s.start);

  const citations = picked.map((c, i): Citation => ({
    n: i + 1, passageId: c.hit.passageId, sourceId: c.hit.sourceId, title: c.hit.title, publisher: c.hit.publisher, url: c.hit.url, heading: c.hit.heading,
    start: c.hit.start + c.s.start, end: c.hit.start + c.s.end, quote: c.s.text,
  }));
  return { question, refused: false, segments: citations.map((c) => ({ text: c.quote, citation: c.n })), citations, retrieval };
}
