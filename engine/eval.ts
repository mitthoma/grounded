// Scoring. A question in the eval set says which source (and optionally which
// section) holds its answer, or that nothing does. These functions turn what
// the engine did with each question into numbers that can be compared from
// one change to the next.

export interface Gold {
  id: string;
  question: string;
  /** False for a question the sources cannot answer. The right behaviour is to decline. */
  answerable: boolean;
  /** Where the answer lives. Any one of these counts. */
  expect?: Array<{ source: string; heading?: string }>;
}

export interface Observed {
  hits: Array<{ sourceId: string; heading: string }>;
  refused: boolean;
  citations: Array<{ sourceId: string; heading: string }>;
  /** From the groundedness check. Null when the answer declined. */
  groundedRate: number | null;
}

export interface Row {
  id: string;
  answerable: boolean;
  /** Position of the first relevant passage in the search results, from 1. Null if none was found. */
  firstRelevant: number | null;
  refused: boolean;
  citations: number;
  relevantCitations: number;
  groundedRate: number | null;
}

const matches = (found: { sourceId: string; heading: string }, expect: NonNullable<Gold['expect']>) =>
  expect.some((e) => e.source === found.sourceId && (!e.heading || found.heading.toLowerCase().includes(e.heading.toLowerCase())));

export function judge(gold: Gold, seen: Observed): Row {
  const expect = gold.expect ?? [];
  const first = seen.hits.findIndex((h) => matches(h, expect));
  return {
    id: gold.id,
    answerable: gold.answerable,
    firstRelevant: gold.answerable && first >= 0 ? first + 1 : null,
    refused: seen.refused,
    citations: seen.citations.length,
    relevantCitations: gold.answerable ? seen.citations.filter((c) => matches(c, expect)).length : 0,
    groundedRate: seen.groundedRate,
  };
}

/**
 * What went wrong with one question, in a few words, or null if nothing did.
 * An answerable question goes wrong by declining, by not finding the right
 * passage in the top five, or by citing none of the places that hold the
 * answer. An unanswerable one goes wrong by being answered.
 */
export function mistake(row: Row): string | null {
  if (!row.answerable) return row.refused ? null : 'answered a question it should have declined';
  if (row.refused) return 'declined a question it could answer';
  if (row.firstRelevant === null || row.firstRelevant > 5) return 'right passage not in the top five';
  if (row.relevantCitations === 0) return 'answered from the wrong place';
  return null;
}

export interface Summary {
  questions: number;
  answerable: number;
  unanswerable: number;
  /** Of answerable questions: the right passage came first, or in the top five. */
  recallAt1: number | null;
  recallAt5: number | null;
  /** Mean of 1 / position of the first right passage. 1.0 means always first. */
  meanReciprocalRank: number | null;
  /** Of answerable questions: share that got an answer and not a decline. */
  answered: number | null;
  /** Of all citations given for answerable questions: share pointing at a source that holds the answer. */
  citationPrecision: number | null;
  /** Of all sentences in all answers: share the groundedness check passed. */
  grounded: number | null;
  /** Of unanswerable questions: share correctly declined. */
  declinedWhenItShould: number | null;
}

const share = (part: number, whole: number): number | null => (whole === 0 ? null : part / whole);

export function summarize(rows: Row[]): Summary {
  const can = rows.filter((r) => r.answerable);
  const cannot = rows.filter((r) => !r.answerable);
  const answered = rows.filter((r) => !r.refused && r.groundedRate !== null);
  const sentences = answered.reduce((n, r) => n + r.citations, 0);
  return {
    questions: rows.length,
    answerable: can.length,
    unanswerable: cannot.length,
    recallAt1: share(can.filter((r) => r.firstRelevant === 1).length, can.length),
    recallAt5: share(can.filter((r) => r.firstRelevant !== null && r.firstRelevant <= 5).length, can.length),
    meanReciprocalRank: can.length ? can.reduce((n, r) => n + (r.firstRelevant ? 1 / r.firstRelevant : 0), 0) / can.length : null,
    answered: share(can.filter((r) => !r.refused).length, can.length),
    citationPrecision: share(can.reduce((n, r) => n + r.relevantCitations, 0), can.reduce((n, r) => n + r.citations, 0)),
    // Each answer's rate is weighted by how many sentences it has, so one long answer cannot hide behind several short ones.
    grounded: sentences ? answered.reduce((n, r) => n + (r.groundedRate ?? 0) * r.citations, 0) / sentences : null,
    declinedWhenItShould: share(cannot.filter((r) => r.refused).length, cannot.length),
  };
}

const pct = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(0)}%`);

export function table(s: Summary): string {
  return [
    `Questions                        ${s.questions} (${s.answerable} answerable, ${s.unanswerable} not)`,
    `Right passage first              ${pct(s.recallAt1)}`,
    `Right passage in top five        ${pct(s.recallAt5)}`,
    `Mean reciprocal rank             ${s.meanReciprocalRank === null ? 'n/a' : s.meanReciprocalRank.toFixed(2)}`,
    `Answered, when it could          ${pct(s.answered)}`,
    `Citations pointing at the answer ${pct(s.citationPrecision)}`,
    `Sentences that passed the check  ${pct(s.grounded)}`,
    `Declined, when it should         ${pct(s.declinedWhenItShould)}`,
  ].join('\n');
}
