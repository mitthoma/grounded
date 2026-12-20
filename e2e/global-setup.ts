// Fills the end-to-end database before any test runs. Safe to run again: each
// schema is dropped and made anew.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectPg, migrate } from '../engine/db';
import { ingest, type Listed } from '../engine/ingest';
import { DATABASE_URL, FETCHED_AT, FIXTURES, SCHEMAS, scoped, sourceUrl } from './database';

const here = path.dirname(fileURLToPath(import.meta.url));

export default async function globalSetup(): Promise<void> {
  const admin = await connectPg(DATABASE_URL);
  try {
    await admin.query('create extension if not exists vector with schema public');
    for (const schema of Object.values(SCHEMAS)) {
      await admin.query(`drop schema if exists ${schema} cascade`);
      await admin.query(`create schema ${schema}`);
    }
  } finally {
    await admin.close();
  }

  const db = await connectPg(scoped(SCHEMAS.ready));
  try {
    await migrate(db);
    const list: Listed[] = FIXTURES.map((f) => ({ id: f.id, title: f.title, publisher: f.publisher, url: sourceUrl(f.id), fetch: `https://fixtures.example.test/${f.file}`, license: 'Test fixture' }));
    const texts = new Map(FIXTURES.map((f) => [`https://fixtures.example.test/${f.file}`, fs.readFileSync(path.join(here, 'fixtures', f.file), 'utf8')]));
    // No embedder: the plain build searches by words alone, as it does here.
    await ingest(db, list, null, async (url) => texts.get(url) ?? Promise.reject(new Error(`No fixture for ${url}`)), () => FETCHED_AT);
  } finally {
    await db.close();
  }
}
