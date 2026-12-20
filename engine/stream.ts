// The answer as a stream of events, in the format browsers read with
// EventSource or fetch: "event: name", "data: json", blank line.
//
// The order is fixed so a page can draw as it goes: what was searched, then
// each sentence with the passage behind it, then the verdict.

import type { Answer, Citation } from './answer';
import type { Check, Verdict } from './ground';
import type { Hit } from './store';

export const sse = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * One answer as plain data: what was searched, why it declined or each
 * sentence with the passage behind it, and the result of the check. The
 * stream sends these parts as events; GET /api/answer sends them as one object.
 */
export interface Shaped {
  search: {
    retrieval: Answer['retrieval'];
    passages: { sourceId: string; title: string; heading: string; wordRank: number | null; meaningRank: number | null; similarity: number | null }[];
  };
  /** Set when the answer declined, and only then. */
  declined: NonNullable<Answer['declined']> | null;
  sentences: { text: string; citation: Citation; context: { before: string; after: string }; verdict: Verdict }[];
  check: { refused: boolean; grounded: boolean; rate: number | null; sentences: number };
}

export function shape(answer: Answer, check: Check, hits: Hit[]): Shaped {
  return {
    search: {
      retrieval: answer.retrieval,
      passages: hits.map((h) => ({ sourceId: h.sourceId, title: h.title, heading: h.heading, wordRank: h.wordRank, meaningRank: h.meaningRank, similarity: h.similarity === null ? null : Math.round(h.similarity * 1000) / 1000 })),
    },
    declined: answer.refused ? (answer.declined ?? { why: 'nothing-close', missing: [] }) : null,
    sentences: answer.refused
      ? []
      : answer.segments.map((segment, i) => {
          const citation = answer.citations.find((c) => c.n === segment.citation)!;
          return { text: segment.text, citation, context: around(citation, hits), verdict: check.verdicts[i]?.verdict ?? 'uncited' };
        }),
    check: { refused: answer.refused, grounded: check.grounded, rate: check.rate, sentences: answer.segments.length },
  };
}

export function* answerEvents(answer: Answer, check: Check, hits: Hit[]): Generator<string> {
  const shaped = shape(answer, check, hits);
  yield sse('search', shaped.search);
  if (shaped.declined) yield sse('declined', shaped.declined);
  else for (const sentence of shaped.sentences) yield sse('sentence', sentence);
  yield sse('done', shaped.check);
}

/** How much of the passage is shown either side of a quote. */
const CONTEXT = 280;

/** The text just before and just after a quote in its passage, so a reader sees it where it sits. */
export function around(citation: { passageId: number; start: number; end: number }, hits: Hit[]): { before: string; after: string } {
  const hit = hits.find((h) => h.passageId === citation.passageId);
  if (!hit) return { before: '', after: '' };
  const before = hit.body.slice(0, Math.max(0, citation.start - hit.start));
  const after = hit.body.slice(Math.max(0, citation.end - hit.start));
  return {
    before: before.length > CONTEXT ? `…${before.slice(-CONTEXT).replace(/^\S*\s/, '')}` : before,
    after: after.length > CONTEXT ? `${after.slice(0, CONTEXT).replace(/\s\S*$/, '')}…` : after,
  };
}
