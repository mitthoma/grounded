import { describe, expect, test } from 'vitest';
import { binomialTail, blocks, compareRuns, markdown } from '../engine/compare';
import type { Row } from '../engine/eval';

const ok = (id: string): Row => ({ id, answerable: true, firstRelevant: 1, refused: false, citations: 2, relevantCitations: 2, groundedRate: 1 });
const declined = (id: string): Row => ({ ...ok(id), refused: true, citations: 0, relevantCitations: 0, groundedRate: null });
const missed = (id: string): Row => ({ ...ok(id), firstRelevant: 7 });
const answeredWrongly = (id: string): Row => ({ id, answerable: false, firstRelevant: null, refused: false, citations: 1, relevantCitations: 0, groundedRate: 1 });

describe('the exact test', () => {
  test('matches the binomial by hand', () => {
    expect(binomialTail(0, 0)).toBe(1);
    expect(binomialTail(1, 1)).toBeCloseTo(0.5);
    expect(binomialTail(3, 3)).toBeCloseTo(0.125);
    expect(binomialTail(5, 5)).toBeCloseTo(1 / 32);
    expect(binomialTail(4, 6)).toBeCloseTo(22 / 64);
    expect(binomialTail(7, 6)).toBe(0);
    expect(binomialTail(150, 300)).toBeGreaterThan(0.5);
  });
});

describe('pairing two runs', () => {
  const base = [ok('a'), ok('b'), declined('c'), missed('d'), answeredWrongly('e'), ok('gone')];
  const head = [declined('a'), ok('b'), ok('c'), declined('d'), answeredWrongly('e'), ok('new')];

  test('sorts each question into broke, fixed or wrong in another way, and keeps added and removed apart', () => {
    const c = compareRuns(base, head);
    expect(c.paired).toBe(5);
    expect(c.broken).toEqual([{ id: 'a', before: null, after: 'declined a question it could answer' }]);
    expect(c.fixed.map((x) => x.id)).toEqual(['c']);
    expect(c.shifted.map((x) => x.id)).toEqual(['d']);
    expect(c.added).toEqual(['new']);
    expect(c.removed).toEqual(['gone']);
    expect(c.pWorse).toBeCloseTo(0.75);
    expect(blocks(c)).toBe(false);
  });

  test('blocks only when the broken outnumber the fixed by more than chance', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const five = compareRuns(ids.map(ok), ids.map(declined));
    expect(five.pWorse).toBeCloseTo(1 / 32);
    expect(blocks(five)).toBe(true);
    const three = compareRuns(ids.slice(0, 3).map(ok), ids.slice(0, 3).map(declined));
    expect(blocks(three)).toBe(false);
    // As many fixed as broken is never blocked, however many there are.
    const even = compareRuns([...ids.map(ok), ...ids.map((i) => declined(`x${i}`))], [...ids.map(declined), ...ids.map((i) => ok(`x${i}`))]);
    expect(blocks(even)).toBe(false);
  });
});

describe('the summary for a pull request', () => {
  const s = { recallAt1: 0.9, recallAt5: 1, answered: 1, citationPrecision: 0.8, grounded: 1, declinedWhenItShould: 0.75 };

  test('says when nothing changed', () => {
    const text = markdown('held-out', s, s, compareRuns([ok('a')], [ok('a')]));
    expect(text).toContain('### held-out');
    expect(text).toContain('| Right passage first | 90% | 90% |  |');
    expect(text).toContain('No question changed');
  });

  test('lists what broke and what got fixed, and says it is not enough to block', () => {
    const text = markdown('questions', s, { ...s, recallAt1: 0.85, grounded: null }, compareRuns([ok('a'), declined('b'), ok('gone')], [declined('a'), ok('b'), ok('new')]));
    expect(text).toContain('| Right passage first | 90% | 85% | -5 |');
    expect(text).toContain('| Sentences that passed the check | 100% | n/a |  |');
    expect(text).toContain('Not lopsided enough to block');
    expect(text).toContain('- `a`: fine → declined a question it could answer');
    expect(text).toContain('- `b`: declined a question it could answer → fine');
    expect(text).toContain('New questions, not compared: `new`.');
    expect(text).toContain('Removed questions: `gone`.');
  });

  test('says blocked, with the chance, when it blocks', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const text = markdown('questions', s, s, compareRuns(ids.map(ok), ids.map(missed)));
    expect(text).toContain('**Worse.** 5 question(s) broke and 0 got fixed');
    expect(text).toContain('3.1% of the time. Blocked.');
  });
});
