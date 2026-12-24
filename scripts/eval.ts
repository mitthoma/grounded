// Runs every question in evals/questions.json through the engine and scores
// the result. Run `npm run ingest` first.
//
//   npm run eval                    print the table
//   npm run eval -- --check         also fail if a figure is under its floor in evals/floor.json
//   npm run eval -- --words-only    search without either model
//   npm run eval -- --no-rerank     skip the second-opinion model
//   npm run eval -- --set held-out  use evals/held-out.json

import fs from 'node:fs';
import { ask } from '../engine/ask';
import { connectForScripts } from '../engine/db';
import { localModel } from '../engine/embed';
import { localReranker } from '../engine/rerank';
import { judge, mistake, summarize, table, type Gold, type Row, type Summary } from '../engine/eval';
import { counts } from '../engine/store';

/** One question's row as written to the score file, with what is needed to look into it. */
interface Detail extends Row {
  question: string;
  topSimilarity: number;
  top: string[];
  why: string | null;
  missing: string[];
  answer: string[];
  /** Each sentence of the answer with the source and section it was quoted from, so a person can judge it without the database. */
  quotes: Array<{ text: string; source: string; heading: string }>;
}

const set = (process.argv.includes('--set') ? process.argv[process.argv.indexOf('--set') + 1] : undefined) ?? 'questions';
if (!/^[a-z-]+$/.test(set)) throw new Error('A set name is lower-case letters and hyphens.');
const gold = JSON.parse(fs.readFileSync(`evals/${set}.json`, 'utf8')) as Gold[];
const wordsOnly = process.argv.includes('--words-only');
const { db, where } = await connectForScripts();
let failed = false;
try {
  const total = await counts(db);
  if (total.passages === 0) throw new Error('The database has no passages. Run `npm run ingest` first.');
  const embedder = wordsOnly ? null : localModel();
  const reranker = wordsOnly || process.argv.includes('--no-rerank') ? null : localReranker();
  const rows: Row[] = [];
  const detail: Detail[] = [];
  for (const g of gold) {
    const out = await ask(db, g.question, { embedder, reranker });
    const row = judge(g, { hits: out.hits, refused: out.answer.refused, citations: out.answer.citations, groundedRate: out.check.rate });
    rows.push(row);
    detail.push({ ...row, question: g.question, topSimilarity: out.hits.reduce((m, h) => Math.max(m, h.similarity ?? -1), -1), top: out.hits.slice(0, 3).map((h) => `${h.sourceId} | ${h.heading}`), why: out.answer.declined?.why ?? null, missing: out.answer.declined?.missing ?? [], answer: out.answer.segments.map((s) => s.text), quotes: out.answer.segments.map((s) => { const c = out.answer.citations.find((x) => x.n === s.citation); return { text: s.text, source: c?.sourceId ?? '', heading: c?.heading ?? '' }; }) });
  }
  const summary = summarize(rows);
  console.log(`${where}: ${total.sources} sources, ${total.passages} passages. Set: ${set}. Search by ${wordsOnly ? 'words only' : `words and meaning (${embedder!.name})`}${reranker ? `, reordered by ${reranker.name}` : ''}.\n`);
  console.log(table(summary));

  const wrong = detail.flatMap((d) => {
    const problem = mistake(d);
    return problem ? [{ d, problem }] : [];
  });
  if (wrong.length) {
    console.log(`\n${wrong.length} to look at:`);
    for (const { d, problem } of wrong) {
      console.log(`- ${d.id}: ${problem}\n    ${d.question}\n    top: ${d.top[0] ?? 'nothing'}${d.answer.length ? `\n    said: ${d.answer[0]}` : ''}`);
    }
  }
  fs.writeFileSync(set === 'questions' ? 'eval-result.json' : `eval-result.${set}.json`, JSON.stringify({ ranAt: new Date().toISOString(), set, search: wordsOnly ? 'words-only' : 'words-and-meaning', model: embedder?.name ?? null, reranker: reranker?.name ?? null, ...total, summary, rows: detail }, null, 1));

  if (process.argv.includes('--check')) {
    const floor = (JSON.parse(fs.readFileSync('evals/floor.json', 'utf8')) as Record<string, Partial<Record<keyof Summary, number>>>)[set] ?? {};
    for (const [name, least] of Object.entries(floor)) {
      const got = summary[name as keyof Summary];
      if (typeof got !== 'number' || got < (least as number)) {
        console.error(`\nUnder the floor: ${name} is ${typeof got === 'number' ? got.toFixed(3) : 'missing'}, and must be at least ${least}.`);
        failed = true;
      }
    }
    if (!failed) console.log('\nEvery figure is at or above its floor.');
  }
} finally {
  await db.close();
}
if (failed) process.exit(1);
