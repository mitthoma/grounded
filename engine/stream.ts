// The answer as a stream of events, in the format browsers read with
// EventSource or fetch: "event: name", "data: json", blank line.
//
// The order is fixed so a page can draw as it goes: what was searched, then
// each sentence with the passage behind it, then the verdict.

import type { Answer } from './answer';
import type { Check } from './ground';
import type { Hit } from './store';

export const sse = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export function* answerEvents(answer: Answer, check: Check, hits: Hit[]): Generator<string> {
  yield sse('search', {
    retrieval: answer.retrieval,
    passages: hits.map((h) => ({ sourceId: h.sourceId, title: h.title, heading: h.heading, wordRank: h.wordRank, meaningRank: h.meaningRank, similarity: h.similarity === null ? null : Math.round(h.similarity * 1000) / 1000 })),
  });
  if (answer.refused) {
    yield sse('declined', answer.declined ?? { why: 'nothing-close', missing: [] });
  } else {
    for (const [i, segment] of answer.segments.entries()) {
      const citation = answer.citations.find((c) => c.n === segment.citation)!;
      yield sse('sentence', { text: segment.text, citation, context: around(citation, hits), verdict: check.verdicts[i]?.verdict ?? 'uncited' });
    }
  }
  yield sse('done', { refused: answer.refused, grounded: check.grounded, rate: check.rate, sentences: answer.segments.length });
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
