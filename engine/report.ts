// Turns the two score files into the one report the platform keeps, so a
// score that slides over a month can be seen. See mitthoma/platform.

import type { Summary } from './eval';

export interface ScoreFile {
  ranAt: string;
  set: string;
  passages: number;
  sources: number;
  /** What summarize() gave, read back from the file. */
  summary: Partial<Record<keyof Summary, number | null>>;
}

export interface Report {
  kind: 'eval';
  ranAt: string;
  ok: boolean;
  commit?: string;
  url?: string;
  figures: Record<string, number>;
  note?: string;
}

/** The figures sent. Typed against the summary, so renaming a figure there cannot quietly stop it being sent. */
const KEPT: Array<keyof Summary> = ['recallAt1', 'recallAt5', 'meanReciprocalRank', 'answered', 'citationPrecision', 'grounded', 'declinedWhenItShould'];

/**
 * One report from whichever score files exist. Figures from the first set
 * keep their names; the held-out set's are prefixed. A figure that could not
 * be worked out is left out, not sent as zero.
 */
export function buildReport(files: ScoreFile[], run: { ok: boolean; commit?: string; url?: string }): Report {
  if (files.length === 0) throw new Error('There are no score files to report.');
  const figures: Record<string, number> = {};
  for (const file of files) {
    const prefix = file.set === 'questions' ? '' : `${file.set.replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ?? '').toUpperCase())}.`;
    for (const name of KEPT) {
      const value = file.summary[name];
      if (typeof value === 'number' && Number.isFinite(value)) figures[prefix + name] = Math.round(value * 10000) / 10000;
    }
  }
  const first = files[0] as ScoreFile;
  figures.passages = first.passages;
  figures.sources = first.sources;
  // The run is dated by its last scoring, which is when all of it was known.
  const ranAt = files.map((f) => f.ranAt).sort().at(-1) as string;
  const report: Report = { kind: 'eval', ranAt: ranAt.replace(/\.\d+Z$/, 'Z'), ok: run.ok, figures };
  if (run.commit && /^[0-9a-f]{7,40}$/.test(run.commit)) report.commit = run.commit;
  if (run.url?.startsWith('https://')) report.url = run.url;
  const missing = ['questions', 'held-out'].filter((set) => !files.some((f) => f.set === set));
  if (missing.length) report.note = `Not scored in this run: ${missing.join(', ')}.`;
  return report;
}
