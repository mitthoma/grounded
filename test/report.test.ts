import { describe, expect, test } from 'vitest';
import { buildReport, type ScoreFile } from '../engine/report';

const first: ScoreFile = { ranAt: '2026-12-18T03:15:52.777Z', set: 'questions', passages: 98, sources: 9, summary: { questions: 47, recallAt1: 0.972972972972973, recallAt5: 1, meanReciprocalRank: 0.981981981981982, answered: 1, citationPrecision: 0.9375, grounded: 1, declinedWhenItShould: 1 } };
const heldOut: ScoreFile = { ranAt: '2026-12-18T03:16:06.429Z', set: 'held-out', passages: 98, sources: 9, summary: { questions: 25, recallAt1: 0.8823529411764706, recallAt5: 0.8823529411764706, meanReciprocalRank: 0.8823529411764706, answered: 1, citationPrecision: 0.7714285714285715, grounded: 1, declinedWhenItShould: 0.75 } };

describe('the report sent to the platform', () => {
  test('both sets become one report, the held-out figures under their own names', () => {
    const report = buildReport([first, heldOut], { ok: true, commit: 'af3b1e05c102f91952dfe808be22fd377c84d368', url: 'https://github.com/mitthoma/grounded/actions/runs/1' });
    expect(report).toEqual({
      kind: 'eval',
      ranAt: '2026-12-18T03:16:06Z',
      ok: true,
      commit: 'af3b1e05c102f91952dfe808be22fd377c84d368',
      url: 'https://github.com/mitthoma/grounded/actions/runs/1',
      figures: {
        recallAt1: 0.973, recallAt5: 1, meanReciprocalRank: 0.982, answered: 1, citationPrecision: 0.9375, grounded: 1, declinedWhenItShould: 1,
        'heldOut.recallAt1': 0.8824, 'heldOut.recallAt5': 0.8824, 'heldOut.meanReciprocalRank': 0.8824, 'heldOut.answered': 1, 'heldOut.citationPrecision': 0.7714, 'heldOut.grounded': 1, 'heldOut.declinedWhenItShould': 0.75,
        passages: 98, sources: 9,
      },
    });
    // What the platform accepts: at most 40 figures, names of letters, digits, dots, dashes and underscores.
    expect(Object.keys(report.figures).length).toBeLessThanOrEqual(40);
    for (const name of Object.keys(report.figures)) expect(name).toMatch(/^[A-Za-z][A-Za-z0-9_.-]{0,59}$/);
  });

  test('a figure that could not be worked out is left out, not sent as zero', () => {
    const report = buildReport([{ ...first, summary: { ...first.summary, citationPrecision: null, grounded: Number.NaN } }], { ok: false });
    expect(report.figures).not.toHaveProperty('citationPrecision');
    expect(report.figures).not.toHaveProperty('grounded');
    expect(report.figures.recallAt1).toBe(0.973);
  });

  test('a run that scored only one set says so, and a failed run is reported as failed', () => {
    const report = buildReport([first], { ok: false });
    expect(report.ok).toBe(false);
    expect(report.note).toBe('Not scored in this run: held-out.');
    expect(report).not.toHaveProperty('commit');
    expect(report).not.toHaveProperty('url');
  });

  test('a commit or link that is not what it should be is dropped, not passed on', () => {
    const report = buildReport([first, heldOut], { ok: true, commit: 'main; rm -rf', url: 'http://example.com' });
    expect(report).not.toHaveProperty('commit');
    expect(report).not.toHaveProperty('url');
    expect(report).not.toHaveProperty('note');
  });

  test('no score files is an error, not an empty report', () => {
    expect(() => buildReport([], { ok: true })).toThrow('no score files');
  });
});

describe('the report, at the edges', () => {
  test('a set named with hyphens becomes a prefix in camel case; the first set has none', () => {
    const report = buildReport([first, { ...heldOut, set: 'held-out-2025' }], { ok: true });
    expect(report.figures).toHaveProperty('heldOut2025.recallAt1');
    expect(report.figures).toHaveProperty('recallAt1');
    // Neither set is the held-out one by that exact name, so the run says so.
    expect(report.note).toBe('Not scored in this run: held-out.');
  });

  test('passages and sources come from the first file, and the run is dated by the latest scoring', () => {
    const later = { ...heldOut, ranAt: '2026-12-19T00:00:00Z', passages: 1, sources: 1 };
    const report = buildReport([first, later], { ok: true });
    expect(report.ranAt).toBe('2026-12-19T00:00:00Z');
    expect(report.figures).toMatchObject({ passages: 98, sources: 9 });
  });

  test('a commit is from 7 to 40 lower-case hex characters, nothing else', () => {
    expect(buildReport([first], { ok: true, commit: 'abc1234' }).commit).toBe('abc1234');
    expect(buildReport([first], { ok: true, commit: 'abc123' })).not.toHaveProperty('commit');
    expect(buildReport([first], { ok: true, commit: 'ABC1234' })).not.toHaveProperty('commit');
    expect(buildReport([first], { ok: true, commit: 'a'.repeat(41) })).not.toHaveProperty('commit');
  });

  test('figures are rounded to four places, and summary entries outside the kept list are not sent', () => {
    // A score file read from disk may hold a figure this code has never heard of.
    const summary = { ...first.summary, recallAt1: 0.123456, questions: 47, somethingNew: 0.5 };
    const report = buildReport([{ ...first, summary }], { ok: true });
    expect(report.figures.recallAt1).toBe(0.1235);
    expect(report.figures).not.toHaveProperty('questions');
    expect(report.figures).not.toHaveProperty('somethingNew');
  });
});
