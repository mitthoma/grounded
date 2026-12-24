// Comparing two eval runs question by question: the run on main and the run on
// a pull request, over the same questions and the same documents.
//
// The floors in evals/floor.json catch a figure that falls too low. They don't
// catch a change that makes five questions worse and stays above every floor,
// and they cry wolf over one question flipping when the set is small. So this
// pairs each question with itself: which got better, which got worse, and
// whether the worse outnumber the better by more than chance would. The test
// is McNemar's, done exactly: of the questions that changed, how surprising is
// this many going the wrong way if a change were as likely to help as hurt?
//
// The engine gives the same answer to the same question every time, so the
// "chance" here is which questions happened to be written, not noise in a run.
// A pull request that is blocked has made things worse on enough questions
// that it's unlikely to be the questions' fault.

import { mistake, type Row, type Summary } from './eval';

export interface Change {
  id: string;
  /** What was wrong on main, or null if nothing was. */
  before: string | null;
  /** What is wrong on the pull request, or null if nothing is. */
  after: string | null;
}

export interface Comparison {
  /** Questions in both runs. */
  paired: number;
  fixed: Change[];
  broken: Change[];
  /** Still wrong, but wrong in another way. */
  shifted: Change[];
  /** Question ids in only one run: added or removed by the pull request. */
  added: string[];
  removed: string[];
  /** Probability of at least this many broken among the changed, if each change were a coin toss. One-sided. */
  pWorse: number;
}

/** P(X >= k) for X ~ Binomial(n, 1/2). Exact, for the small n an eval set has. */
export function binomialTail(k: number, n: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  // Sum in log space, so a few hundred questions don't overflow.
  const logChoose = (m: number) => lgammaInt(n) - lgammaInt(m) - lgammaInt(n - m);
  let total = 0;
  for (let m = k; m <= n; m++) total += Math.exp(logChoose(m) - n * Math.LN2);
  return Math.min(1, total);
}

/** log(m!) by summing, exact enough and fast for m under a few thousand. */
function lgammaInt(m: number): number {
  let s = 0;
  for (let i = 2; i <= m; i++) s += Math.log(i);
  return s;
}

/** Pairs two runs' rows by question id. Pure. */
export function compareRuns(base: Row[], head: Row[]): Comparison {
  const before = new Map(base.map((r) => [r.id, r]));
  const after = new Map(head.map((r) => [r.id, r]));
  const fixed: Change[] = [];
  const broken: Change[] = [];
  const shifted: Change[] = [];
  let paired = 0;
  for (const [id, h] of after) {
    const b = before.get(id);
    if (!b) continue;
    paired++;
    const change = { id, before: mistake(b), after: mistake(h) };
    if (change.before !== null && change.after === null) fixed.push(change);
    else if (change.before === null && change.after !== null) broken.push(change);
    else if (change.before !== change.after) shifted.push(change);
  }
  const added = [...after.keys()].filter((id) => !before.has(id)).sort();
  const removed = [...before.keys()].filter((id) => !after.has(id)).sort();
  return { paired, fixed, broken, shifted, added, removed, pWorse: binomialTail(broken.length, broken.length + fixed.length) };
}

/** Whether a comparison should stop the pull request. More broken than fixed is not enough on its own; it has to be unlikely by chance too. Pure. */
export function blocks(c: Comparison, alpha = 0.05): boolean {
  return c.broken.length > c.fixed.length && c.pWorse < alpha;
}

const FIGURES: Array<[keyof Summary, string]> = [
  ['recallAt1', 'Right passage first'],
  ['recallAt5', 'Right passage in top five'],
  ['answered', 'Answered, when it could'],
  ['citationPrecision', 'Citations pointing at the answer'],
  ['grounded', 'Sentences that passed the check'],
  ['declinedWhenItShould', 'Declined, when it should'],
];

const pct = (v: number | null | undefined) => (typeof v === 'number' ? `${(v * 100).toFixed(0)}%` : 'n/a');
const points = (a: number | null | undefined, b: number | null | undefined) => {
  if (typeof a !== 'number' || typeof b !== 'number') return '';
  const d = Math.round((b - a) * 100);
  return d === 0 ? '' : `${d > 0 ? '+' : ''}${d}`;
};

/** The comparison as Markdown, for a job summary. Pure. */
export function markdown(set: string, base: Partial<Summary>, head: Partial<Summary>, c: Comparison, alpha = 0.05): string {
  const out = [`### ${set}`, '', '| | main | this change | |', '|---|---|---|---|'];
  for (const [key, label] of FIGURES) out.push(`| ${label} | ${pct(base[key])} | ${pct(head[key])} | ${points(base[key], head[key])} |`);
  out.push('');
  const verdict = blocks(c, alpha)
    ? `**Worse.** ${c.broken.length} question(s) broke and ${c.fixed.length} got fixed. If a change were as likely to help as hurt, a split this lopsided would happen ${(c.pWorse * 100).toFixed(1)}% of the time. Blocked.`
    : c.broken.length || c.fixed.length
      ? `${c.broken.length} question(s) broke and ${c.fixed.length} got fixed, out of ${c.paired}. Not lopsided enough to block (chance: ${(c.pWorse * 100).toFixed(0)}%), so read the list.`
      : `No question changed between main and this change, out of ${c.paired}.`;
  out.push(verdict);
  const list = (title: string, changes: Change[]) => {
    if (!changes.length) return;
    out.push('', `${title}:`, ...changes.map((ch) => `- \`${ch.id}\`: ${ch.before ?? 'fine'} → ${ch.after ?? 'fine'}`));
  };
  list('Broke', c.broken);
  list('Fixed', c.fixed);
  list('Wrong in a different way', c.shifted);
  if (c.added.length) out.push('', `New questions, not compared: ${c.added.map((id) => `\`${id}\``).join(', ')}.`);
  if (c.removed.length) out.push('', `Removed questions: ${c.removed.map((id) => `\`${id}\``).join(', ')}.`);
  return out.join('\n');
}
