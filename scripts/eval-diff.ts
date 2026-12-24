// Compares a score file from main with one from a pull request, question by
// question, and fails if the pull request made things worse by more than
// chance would. See engine/compare.ts.
//
//   npm run eval:diff -- <main eval-result.json> <this change's eval-result.json> [--gate]

import fs from 'node:fs';
import { blocks, compareRuns, markdown } from '../engine/compare';
import type { Row, Summary } from '../engine/eval';

interface ScoreFile {
  set: string;
  summary: Partial<Summary>;
  rows: Row[];
}

function main(): number {
  const [basePath, headPath] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!basePath || !headPath) {
    console.error('usage: npm run eval:diff -- <main eval-result.json> <this change eval-result.json> [--gate]');
    return 2;
  }
  const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8')) as ScoreFile;
  const base = read(basePath);
  const head = read(headPath);
  if (base.set !== head.set) {
    console.error(`The two files score different sets: ${base.set} and ${head.set}.`);
    return 2;
  }
  const comparison = compareRuns(base.rows, head.rows);
  const text = markdown(head.set, base.summary, head.summary, comparison);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
  return process.argv.includes('--gate') && blocks(comparison) ? 1 : 0;
}

const code = main();
if (code) process.exit(code);
