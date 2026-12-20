import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { Database } from '../engine/db';
import { wordHashing, type Embedder } from '../engine/embed';
import { ingest, validateList, type Listed } from '../engine/ingest';
import { counts, search } from '../engine/store';
import { freshDb, PLATFORM, TRACKER } from './helpers';

const listed = (id: string): Listed => ({ id, title: id, publisher: 'mitthoma', url: `https://example.test/${id}`, fetch: `https://raw.example.test/${id}`, license: 'own' });
const LIST = [listed('tracker/README.md'), listed('platform/README.md')];
const pages: Record<string, string> = { 'https://raw.example.test/tracker/README.md': TRACKER, 'https://raw.example.test/platform/README.md': PLATFORM };
const fetcher = async (url: string) => pages[url] ?? Promise.reject(new Error(`404 from ${url}`));
const at = () => new Date('2026-12-17T12:00:00Z');

/** Counts how many texts it was asked to embed, to show when work is skipped. */
function counting(name = 'counting'): Embedder & { embedded: number } {
  const inner = wordHashing();
  const self = { name, embedded: 0, embed: async (texts: string[], kind: 'query' | 'passage') => { self.embedded += texts.length; return inner.embed(texts, kind); } };
  return self;
}

let db: Database;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });
beforeEach(async () => { await db.query('delete from sources'); });

describe('validateList', () => {
  test('accepts a good list and names the first thing wrong with a bad one', () => {
    expect(validateList(LIST)).toEqual(LIST);
    expect(() => validateList([])).toThrow(/empty/);
    expect(() => validateList('nope')).toThrow(/not a list/);
    expect(() => validateList([{ ...LIST[0], license: ' ' }])).toThrow(/sources\[0\]: license is missing/);
    expect(() => validateList([LIST[0], LIST[0]])).toThrow(/listed twice/);
    expect(() => validateList([{ ...LIST[0], id: '../etc/passwd' }])).toThrow(/not a usable id/);
    expect(() => validateList([{ ...LIST[0], fetch: 'http://raw.example.test/x' }])).toThrow(/fetch must be https/);
    expect(() => validateList([{ ...LIST[0], url: 'javascript:alert(1)' }])).toThrow(/url must be https/);
    expect(() => validateList([{ ...LIST[0], fetch: 'not an address' }])).toThrow(/fetch is not an address/);
  });
});

describe('ingest', () => {
  test('saves every source with its passages and embeddings, stamped with when it was fetched', async () => {
    const embedder = counting();
    const report = await ingest(db, LIST, embedder, fetcher, at);
    expect(report).toEqual({ rows: [{ id: 'tracker/README.md', changed: true, passages: 3 }, { id: 'platform/README.md', changed: true, passages: 2 }], removed: [] });
    expect(await counts(db)).toEqual({ sources: 2, passages: 5, embedded: 5 });
    expect(embedder.embedded).toBe(5);
    const row = (await db.query<{ fetched_at: Date; url: string; license: string }>(`select fetched_at, url, license from sources where id = 'tracker/README.md'`)).rows[0];
    expect(new Date(row.fetched_at).toISOString()).toBe('2026-12-17T12:00:00.000Z');
    expect(row).toMatchObject({ url: 'https://example.test/tracker/README.md', license: 'own' });
  });

  test('a second run with nothing new embeds nothing and changes nothing', async () => {
    await ingest(db, LIST, counting(), fetcher, at);
    const again = counting();
    const report = await ingest(db, LIST, again, fetcher, at);
    expect(report.rows.every((r) => !r.changed)).toBe(true);
    expect(again.embedded).toBe(0);
  });

  test('one source that cannot be fetched stops the run before anything is written', async () => {
    await ingest(db, [LIST[0]], counting(), fetcher, at);
    const broken = [LIST[0], listed('gone/README.md')];
    await expect(ingest(db, broken, counting(), fetcher, at)).rejects.toThrow(/gone\/README\.md could not be fetched, so nothing was changed: 404/);
    expect(await counts(db)).toEqual({ sources: 1, passages: 3, embedded: 3 });
  });

  test('a source dropped from the list is removed, and can no longer be found', async () => {
    await ingest(db, LIST, counting(), fetcher, at);
    const report = await ingest(db, [LIST[1]], counting(), fetcher, at);
    expect(report.removed).toEqual(['tracker/README.md']);
    expect(await search(db, 'handshake hybrid group')).toEqual([]);
  });

  test('switching the embedding model re-embeds everything, even though the text is the same', async () => {
    await ingest(db, LIST, counting('model-a'), fetcher, at);
    const b = counting('model-b');
    const report = await ingest(db, LIST, b, fetcher, at);
    expect(report.rows.every((r) => r.changed)).toBe(true);
    expect(b.embedded).toBe(5);
  });

  test('without a model the passages are saved for word search, with no embeddings', async () => {
    await ingest(db, LIST, null, fetcher, at);
    expect(await counts(db)).toEqual({ sources: 2, passages: 5, embedded: 0 });
    expect((await search(db, 'handshake'))[0].sourceId).toBe('tracker/README.md');
  });

  test('a source with nothing to quote is an error, not an empty entry', async () => {
    await expect(ingest(db, [LIST[0]], null, async () => '# Only a heading\n', at)).rejects.toThrow(/has no text to quote/);
  });

  test('Windows line endings do not change where a passage starts and ends', async () => {
    await ingest(db, [LIST[0]], null, async () => TRACKER.replace(/\n/g, '\r\n'), at);
    const rows = (await db.query<{ start_at: number; end_at: number; body: string }>('select start_at, end_at, body from passages order by position')).rows;
    for (const r of rows) expect(TRACKER.slice(r.start_at, r.end_at)).toBe(r.body);
  });
});
