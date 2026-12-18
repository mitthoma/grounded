// Checks an answer against the passages it cites.
//
// This runs on every answer, whoever or whatever wrote it. Today every answer
// is made of quotes, so every sentence should come back "quoted", and anything
// else is a bug. When a language model starts writing answers, this is the
// check that stops a sentence going out with nothing behind it.

import type { Answer } from './answer';
import { coverage, words } from './words';

export type Verdict =
  /** The sentence appears word for word in the passage it cites. */
  | 'quoted'
  /** Not word for word, but nearly every meaningful word of it is in the passage. */
  | 'supported'
  /** The passage it cites does not back it. */
  | 'unsupported'
  /** It cites nothing, or cites something that does not exist. */
  | 'uncited';

export interface Check {
  verdicts: Array<{ segment: number; verdict: Verdict; support: number }>;
  /** Share of sentences that are quoted or supported. Null for an answer that declined, which claims nothing. */
  rate: number | null;
  grounded: boolean;
}

/** A sentence that is not a quote needs this share of its meaningful words in the cited passage. */
export const MIN_SUPPORT = 0.85;

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

export function checkGrounded(answer: Answer, bodyOf: (passageId: number) => string | undefined): Check {
  if (answer.refused) return { verdicts: [], rate: null, grounded: answer.segments.length === 0 };
  const verdicts = answer.segments.map((segment, i) => {
    const cited = answer.citations.find((c) => c.n === segment.citation);
    const body = cited ? bodyOf(cited.passageId) : undefined;
    if (!cited || body === undefined) return { segment: i, verdict: 'uncited' as const, support: 0 };
    if (flat(body).includes(flat(segment.text))) return { segment: i, verdict: 'quoted' as const, support: 1 };
    const support = coverage(words(segment.text), words(body));
    return { segment: i, verdict: support >= MIN_SUPPORT ? ('supported' as const) : ('unsupported' as const), support };
  });
  const ok = verdicts.filter((v) => v.verdict === 'quoted' || v.verdict === 'supported').length;
  const rate = verdicts.length ? ok / verdicts.length : 0;
  return { verdicts, rate, grounded: verdicts.length > 0 && ok === verdicts.length };
}
