import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ask } from '../engine/ask';
import { chunk } from '../engine/chunk';
import { migrate, splitStatements, type Database } from '../engine/db';
import { wordHashing } from '../engine/embed';
import { reorder, type Reranker } from '../engine/rerank';
import { counts, removeSourcesExcept, saveSource, search, unfamiliarWords, type Source } from '../engine/store';
import { freshDb, PLATFORM, TRACKER } from './helpers';

const embedder = wordHashing();
const source = (id: string, text: string): Source => ({ id, title: id, publisher: 'mitthoma', url: `https://example.test/${id}`, license: 'MIT', contentSha: `sha-${text.length}-${text.slice(0, 12)}`, fetchedAt: '2026-12-17T00:00:00Z' });

async function load(db: Database, id: string, text: string, embed = true) {
  const passages = chunk(text);
  return saveSource(db, source(id, text), passages, embed ? await embedder.embed(passages.map((p) => `${p.heading}\n${p.body}`), 'passage') : null);
}

let db: Database;
beforeAll(async () => {
  db = await freshDb();
});
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.query('delete from sources');
});

describe('migrations', () => {
  test('a second run applies nothing', async () => {
    expect(await migrate(db)).toEqual([]);
    const names = (await db.query<{ name: string }>('select name from schema_migrations order by name')).rows.map((r) => r.name);
    expect(names).toEqual(fs.readdirSync('db/migrations').filter((f) => f.endsWith('.sql')).sort());
  });

  test('a migration that fails leaves nothing behind', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
    fs.writeFileSync(path.join(dir, '900_bad.sql'), 'create table half_done (id int);\nselect nope from nowhere;\n');
    await expect(migrate(db, dir)).rejects.toThrow(/900_bad\.sql failed and was rolled back/);
    expect((await db.query<{ t: string | null }>(`select to_regclass('half_done')::text as t`)).rows[0].t).toBeNull();
    expect((await db.query(`select 1 from schema_migrations where name = '900_bad.sql'`)).rows).toHaveLength(0);
  });

  test('a file is split into statements, without its comments', () => {
    expect(splitStatements('-- why\ncreate table a (\n  -- a note\n  id int\n);\n\ncreate index i on a (id);\n')).toEqual(['create table a (\n  id int\n)', 'create index i on a (id)']);
  });
});

describe('saveSource', () => {
  test('stores every passage, and saving unchanged text again touches nothing', async () => {
    const first = await load(db, 'tracker/README.md', TRACKER);
    expect(first).toEqual({ changed: true, passages: 3 });
    expect(await counts(db)).toEqual({ sources: 1, passages: 3, embedded: 3 });
    const ids = (await db.query<{ id: string }>('select id from passages order by id')).rows.map((r) => r.id);
    expect(await load(db, 'tracker/README.md', TRACKER)).toEqual({ changed: false, passages: 0 });
    expect((await db.query<{ id: string }>('select id from passages order by id')).rows.map((r) => r.id)).toEqual(ids);
  });

  test('changed text replaces the old passages, and no old sentence can be found afterwards', async () => {
    await load(db, 'tracker/README.md', TRACKER);
    await load(db, 'tracker/README.md', '# The tracker\n\nIt was rewritten and now says something else about lighthouses.');
    expect(await counts(db)).toEqual({ sources: 1, passages: 1, embedded: 1 });
    expect(await search(db, 'handshake hybrid group')).toEqual([]);
    expect((await search(db, 'lighthouses'))[0].body).toContain('lighthouses');
  });

  test('a mismatch between passages and embeddings is refused before anything is written', async () => {
    const passages = chunk(TRACKER);
    await expect(saveSource(db, source('tracker/README.md', TRACKER), passages, [new Float32Array(384)])).rejects.toThrow(/3 passages but 1 embeddings/);
    expect(await counts(db)).toEqual({ sources: 0, passages: 0, embedded: 0 });
  });

  test('the database refuses an embedding of the wrong size, and the whole save is undone', async () => {
    const passages = chunk(TRACKER);
    await expect(saveSource(db, source('tracker/README.md', TRACKER), passages, passages.map(() => new Float32Array(3)))).rejects.toThrow(/dimensions/);
    expect(await counts(db)).toEqual({ sources: 0, passages: 0, embedded: 0 });
  });

  test('a source id that could not be a path is refused', async () => {
    await expect(saveSource(db, source('Not OK!', 'x'), chunk('some text here'), null)).rejects.toThrow(/check/);
  });

  test('sources dropped from the list are removed with their passages', async () => {
    await load(db, 'tracker/README.md', TRACKER);
    await load(db, 'platform/README.md', PLATFORM);
    expect(await removeSourcesExcept(db, ['platform/README.md'])).toEqual(['tracker/README.md']);
    expect(await counts(db)).toMatchObject({ sources: 1 });
    expect(await search(db, 'handshake hybrid group')).toEqual([]);
  });
});

describe('search', () => {
  beforeEach(async () => {
    await load(db, 'tracker/README.md', TRACKER);
    await load(db, 'platform/README.md', PLATFORM);
  });

  test('by words: a question finds the passage that shares its words, with where it came from', async () => {
    const hits = await search(db, 'How does the scanner decide that a host is post-quantum?');
    expect(hits[0]).toMatchObject({ sourceId: 'tracker/README.md', heading: 'The tracker > How a host is checked', wordRank: 1, meaningRank: null, similarity: null, url: 'https://example.test/tracker/README.md', license: 'MIT' });
    expect(TRACKER.slice(hits[0].start, hits[0].end)).toBe(hits[0].body);
  });

  test('a question does not have to share every word: any meaningful word is enough to be a candidate', async () => {
    const hits = await search(db, 'Does the CDN keep an answer, and what about zebras?');
    expect(hits[0]).toMatchObject({ sourceId: 'platform/README.md', heading: 'The platform > The API' });
  });

  test('a heading match outranks the same word in body text', async () => {
    const hits = await search(db, 'costs');
    expect(hits[0].heading).toBe('The tracker > What it costs');
  });

  test('by meaning: a passage can be found with no shared words, and both lists are reported', async () => {
    const target = (await db.query<{ embedding: string }>(`select embedding::text from passages where heading = 'The platform > The API'`)).rows[0].embedding;
    const hits = await search(db, 'zebras', { embedding: JSON.parse(target) });
    expect(hits[0]).toMatchObject({ heading: 'The platform > The API', wordRank: null, meaningRank: 1 });
    expect(hits[0].similarity).toBeCloseTo(1, 3);
  });

  test('a passage both lists agree on comes first', async () => {
    const question = 'token saving the same scan twice';
    const [embedding] = await embedder.embed([question], 'query');
    const hits = await search(db, question, { embedding });
    expect(hits[0]).toMatchObject({ heading: 'The platform > The API', wordRank: 1, meaningRank: 1 });
    expect(hits.length).toBeGreaterThan(1);
    expect(hits.map((h) => h.score)).toEqual([...hits.map((h) => h.score)].sort((a, b) => b - a));
  });

  test('nothing to match gives nothing, without an error', async () => {
    expect(await search(db, 'zebras')).toEqual([]);
    expect(await search(db, 'the of and')).toEqual([]);
    expect(await search(db, '')).toEqual([]);
    expect(await search(db, `'; drop table passages; --`)).toEqual([]);
    expect((await counts(db)).passages).toBeGreaterThan(0);
  });

  test('the limit is respected', async () => {
    expect(await search(db, 'the tracker scan host answer', { limit: 2 })).toHaveLength(2);
  });

  test('passages saved without embeddings are still found by words, and skipped by meaning', async () => {
    await db.query('delete from sources');
    await load(db, 'tracker/README.md', TRACKER, false);
    expect(await counts(db)).toMatchObject({ passages: 3, embedded: 0 });
    const [embedding] = await embedder.embed(['handshake'], 'query');
    const hits = await search(db, 'handshake', { embedding });
    expect(hits[0]).toMatchObject({ wordRank: 1, meaningRank: null, similarity: null });
  });
});

describe('unfamiliarWords', () => {
  beforeEach(async () => {
    await load(db, 'tracker/README.md', TRACKER);
  });

  test('lists the words of a question that no passage uses, counting word forms as one word', async () => {
    expect(await unfamiliarWords(db, 'How many employees scanned the hosts?')).toEqual({ missing: ['employe', 'mani'], total: 4, asWritten: ['many', 'employees'] });
    expect(await unfamiliarWords(db, 'Is the host checked with a handshake?')).toEqual({ missing: [], total: 3, asWritten: [] });
  });

  test('a question of only small words has nothing to judge, and odd characters do no harm', async () => {
    expect(await unfamiliarWords(db, 'what is it?')).toEqual({ missing: [], total: 0, asWritten: [] });
    expect(await unfamiliarWords(db, `o'brien & "quotes" \\ ; drop`)).toMatchObject({ total: 4 });
    expect(await unfamiliarWords(db, '')).toEqual({ missing: [], total: 0, asWritten: [] });
  });
});

describe('reorder', () => {
  test('best score first, ties in the order they came, and a count mismatch is refused', () => {
    expect(reorder(['a', 'b', 'c', 'd'], [1, 5, 5, -2])).toEqual(['b', 'c', 'a', 'd']);
    expect(reorder([], [])).toEqual([]);
    expect(() => reorder(['a'], [1, 2])).toThrow(/1 items but 2 scores/);
  });
});

describe('ask', () => {
  // The stand-in embedder scores far lower than the real model for the same closeness, so the bar is lowered to match.
  const limits = { minSimilarity: 0.2 };

  beforeEach(async () => {
    await load(db, 'tracker/README.md', TRACKER);
    await load(db, 'platform/README.md', PLATFORM);
  });

  test('start to finish: the answer quotes the right source and passes its own check', async () => {
    const out = await ask(db, 'How does the CDN keep an answer?', { embedder }, limits);
    expect(out.answer.refused).toBe(false);
    expect(out.answer.retrieval).toBe('words-and-meaning');
    expect(out.answer.citations[0]).toMatchObject({ sourceId: 'platform/README.md', heading: 'The platform > The API' });
    expect(out.answer.segments[0].text).toBe('A browser may keep an answer for one minute and the CDN keeps it for five.');
    expect(PLATFORM.slice(out.answer.citations[0].start, out.answer.citations[0].end)).toBe(out.answer.segments[0].text);
    expect(out.check).toMatchObject({ grounded: true, rate: 1 });
  });

  test('a question the sources cannot answer is declined', async () => {
    const out = await ask(db, 'What is the best pasta recipe for a weeknight?', { embedder });
    expect(out.answer.refused).toBe(true);
    expect(out.answer.declined).toEqual({ why: 'unfamiliar-words', missing: ['best', 'pasta', 'recipe', 'weeknight'] });
    expect(out.check).toEqual({ verdicts: [], rate: null, grounded: true });
  });

  test('if the model cannot be loaded, the search falls back to words and says so', async () => {
    const broken = { name: 'broken', embed: () => Promise.reject(new Error('no model')) };
    const out = await ask(db, 'How is a host counted as post-quantum?', { embedder: broken, reranker: { name: 'broken', score: () => Promise.reject(new Error('no model')) } });
    expect(out.answer.retrieval).toBe('words-only');
    expect(out.answer.refused).toBe(false);
    expect(out.hits[0].meaningRank).toBeNull();
    expect(out.stages).toEqual({ meaning: false, reranked: false });
  });

  test('a reranker reorders what the search found, and the answer quotes its first choice', async () => {
    // This one prefers the passage about cost, whatever the question.
    const prefersCost: Reranker = { name: 'test', score: async (_q, passages) => passages.map((p) => (p.includes('What it costs') ? 10 : 0)) };
    const plain = await ask(db, 'Does the scan run on a scheduled job?', { embedder }, limits);
    const out = await ask(db, 'Does the scan run on a scheduled job?', { embedder, reranker: prefersCost }, limits);
    expect(out.stages).toEqual({ meaning: true, reranked: true });
    expect(out.hits[0].heading).toBe('The tracker > What it costs');
    expect(out.hits.map((h) => h.passageId).sort()).toEqual(plain.hits.map((h) => h.passageId).sort());
    expect(out.answer.citations[0].heading).toBe('The tracker > What it costs');
  });

  test('an over-long question is cut, and an empty one is declined', async () => {
    const out = await ask(db, `How is a host checked? ${'x'.repeat(5000)}`);
    expect(out.answer.question.length).toBeLessThanOrEqual(400);
    expect((await ask(db, '   ')).answer.refused).toBe(true);
  });
});

describe('search and ask, at the edges', () => {
  const many = `# Widgets\n\n${Array.from({ length: 12 }, (_, i) => `## Part ${i}\n\nThe widget number ${i} is described in this paragraph about widgets.`).join('\n\n')}`;

  test('each list gives at most perList candidates before they are merged', async () => {
    await load(db, 'widgets/README.md', many, false);
    expect(await search(db, 'widget', { perList: 3, limit: 10 })).toHaveLength(3);
    expect(await search(db, 'widget', { limit: 10 })).toHaveLength(10);
  });

  test('ask hands the answer at most eight passages', async () => {
    await load(db, 'widgets/README.md', many, false);
    const out = await ask(db, 'Which widget is described?');
    expect(out.hits).toHaveLength(8);
  });

  test('a reranker is not asked to order a single passage, nor anything at all for a blank question', async () => {
    await load(db, 'tracker/README.md', TRACKER, false);
    const score = vi.fn(async (_q: string, passages: string[]) => passages.map(() => 1));
    const one = await ask(db, 'handshake', { reranker: { name: 'spy', score } });
    expect(one.hits).toHaveLength(1);
    expect(score).not.toHaveBeenCalled();
    expect(one.stages).toEqual({ meaning: false, reranked: false });
    const blank = await ask(db, '  ', { embedder, reranker: { name: 'spy', score } });
    expect(blank.hits).toEqual([]);
    expect(blank.stages).toEqual({ meaning: false, reranked: false });
    expect(score).not.toHaveBeenCalled();
  });

  test('a reranker that fails leaves the search order as it was', async () => {
    await load(db, 'tracker/README.md', TRACKER);
    await load(db, 'platform/README.md', PLATFORM);
    const plain = await ask(db, 'the tracker scan host answer');
    const out = await ask(db, 'the tracker scan host answer', { reranker: { name: 'broken', score: () => Promise.reject(new Error('no model')) } });
    expect(out.stages.reranked).toBe(false);
    expect(out.hits.map((h) => h.passageId)).toEqual(plain.hits.map((h) => h.passageId));
  });

  test('the passages handed to the reranker carry their headings, and the question is trimmed', async () => {
    await load(db, 'tracker/README.md', TRACKER);
    const seen: Array<[string, string[]]> = [];
    await ask(db, '   the tracker scan host   ', { reranker: { name: 'spy', score: async (q, passages) => { seen.push([q, passages]); return passages.map(() => 0); } } });
    expect(seen[0]![0]).toBe('the tracker scan host');
    expect(seen[0]![1].every((p) => /^The tracker/.test(p))).toBe(true);
  });

  test('the answer is checked against the passages the search returned', async () => {
    await load(db, 'tracker/README.md', TRACKER);
    const out = await ask(db, 'How is a host counted as post-quantum?');
    expect(out.check.verdicts.every((v) => v.verdict === 'quoted')).toBe(true);
    expect(out.check.verdicts).toHaveLength(out.answer.segments.length);
  });

  test('counts on an empty database are zeros', async () => {
    expect(await counts(db)).toEqual({ sources: 0, passages: 0, embedded: 0 });
  });

  test('removing every source but none leaves nothing, and removing nothing returns nothing', async () => {
    await load(db, 'tracker/README.md', TRACKER);
    expect(await removeSourcesExcept(db, ['tracker/README.md'])).toEqual([]);
    expect(await removeSourcesExcept(db, [])).toEqual(['tracker/README.md']);
    expect(await counts(db)).toEqual({ sources: 0, passages: 0, embedded: 0 });
  });
});
