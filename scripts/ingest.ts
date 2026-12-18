// Fetches every source in corpus/sources.json and brings the database in line
// with it. Safe to run again: unchanged text is skipped.
//
//   npm run ingest               with the local sentence model
//   npm run ingest -- --no-embed words only, no model download

import fs from 'node:fs';
import { connectForScripts, migrate } from '../engine/db';
import { localModel } from '../engine/embed';
import { ingest, validateList } from '../engine/ingest';
import { counts } from '../engine/store';

const list = validateList(JSON.parse(fs.readFileSync('corpus/sources.json', 'utf8')));
const { db, where } = await connectForScripts();
try {
  await migrate(db);
  const embedder = process.argv.includes('--no-embed') ? null : localModel();
  const report = await ingest(db, list, embedder);
  for (const row of report.rows) console.log(`${row.changed ? 'saved    ' : 'unchanged'} ${row.id}${row.changed ? ` (${row.passages} passages)` : ''}`);
  for (const id of report.removed) console.log(`removed   ${id}`);
  const total = await counts(db);
  console.log(`\n${where}: ${total.sources} sources, ${total.passages} passages, ${total.embedded} with embeddings (${embedder?.name ?? 'none'}).`);
} finally {
  await db.close();
}
