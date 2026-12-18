// Saving sources and finding passages.

import { toVector, type Database, type Db } from './db';
import { fuse } from './fuse';
import type { Passage } from './chunk';

export interface Source {
  id: string;
  title: string;
  publisher: string;
  url: string;
  license: string;
  contentSha: string;
  fetchedAt: string;
}

/**
 * Saves one source and its passages as a unit. If the text is unchanged since
 * the last save, nothing is touched, so a refresh that finds nothing new costs
 * one query per source and no embedding work.
 */
export async function saveSource(db: Database, source: Source, passages: Passage[], embeddings: ArrayLike<number>[] | null): Promise<{ changed: boolean; passages: number }> {
  if (embeddings && embeddings.length !== passages.length) throw new Error(`${source.id}: ${passages.length} passages but ${embeddings.length} embeddings.`);
  return db.transaction(async (tx) => {
    const before = await tx.query<{ content_sha: string }>('select content_sha from sources where id = $1', [source.id]);
    if (before.rows[0]?.content_sha === source.contentSha) return { changed: false, passages: 0 };
    await tx.query(
      `insert into sources (id, title, publisher, url, license, content_sha, fetched_at) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (id) do update set title = excluded.title, publisher = excluded.publisher, url = excluded.url, license = excluded.license, content_sha = excluded.content_sha, fetched_at = excluded.fetched_at`,
      [source.id, source.title, source.publisher, source.url, source.license, source.contentSha, source.fetchedAt],
    );
    await tx.query('delete from passages where source_id = $1', [source.id]);
    for (const [i, p] of passages.entries()) {
      await tx.query(
        'insert into passages (source_id, position, heading, start_at, end_at, body, embedding) values ($1, $2, $3, $4, $5, $6, $7::vector)',
        [source.id, p.position, p.heading, p.start, p.end, p.body, embeddings ? toVector(embeddings[i]!) : null],
      );
    }
    return { changed: true, passages: passages.length };
  });
}

/** Removes every source not in `keep`. Returns the ids removed. A source dropped from the list should stop being quoted. */
export async function removeSourcesExcept(db: Db, keep: string[]): Promise<string[]> {
  const out = await db.query<{ id: string }>('delete from sources where not (id = any($1::text[])) returning id', [keep]);
  return out.rows.map((r) => r.id).sort();
}

export interface Hit {
  passageId: number;
  sourceId: string;
  title: string;
  publisher: string;
  url: string;
  license: string;
  heading: string;
  position: number;
  start: number;
  end: number;
  body: string;
  /** Fused score. Only meaningful for ordering within one search. */
  score: number;
  /** Place in the word-matching list and in the meaning list, from 1. Null if absent from that list. */
  wordRank: number | null;
  meaningRank: number | null;
  /** Cosine similarity to the question, from -1 to 1. Null when meaning was not searched. */
  similarity: number | null;
}

export interface SearchOptions {
  /** The question as numbers. Leave out to search by words alone. */
  embedding?: ArrayLike<number> | null;
  limit?: number;
  /** How many candidates each list contributes before they are merged. */
  perList?: number;
}

/**
 * Finds passages two ways and merges the lists by position.
 *
 * Words: any passage sharing a meaningful word with the question, best match
 * first. A question is a sentence, and almost no passage contains every word
 * of it, so the words are joined with OR, not AND.
 *
 * Meaning: the passages whose numbers sit closest to the question's.
 */
export async function search(db: Db, question: string, { embedding = null, limit = 8, perList = 30 }: SearchOptions = {}): Promise<Hit[]> {
  const byWords = await db.query<{ id: string }>(
    `with q as (select nullif(replace(plainto_tsquery('english', $1)::text, ' & ', ' | '), '')::tsquery as tsq)
     select p.id from passages p, q where q.tsq is not null and p.words @@ q.tsq
     order by ts_rank(p.words, q.tsq, 1) desc, p.id limit $2`,
    [question, perList],
  );
  const byMeaning = embedding
    ? await db.query<{ id: string; similarity: number }>(
        `select id, 1 - (embedding <=> $1::vector) as similarity from passages where embedding is not null order by embedding <=> $1::vector, id limit $2`,
        [toVector(embedding), perList],
      )
    : { rows: [] };

  const fused = fuse([byWords.rows.map((r) => Number(r.id)), byMeaning.rows.map((r) => Number(r.id))]).slice(0, limit);
  if (fused.length === 0) return [];
  const similarity = new Map(byMeaning.rows.map((r) => [Number(r.id), Number(r.similarity)]));
  const rows = await db.query<Record<string, string | number>>(
    `select p.id, p.source_id, p.heading, p.position, p.start_at, p.end_at, p.body, s.title, s.publisher, s.url, s.license
     from passages p join sources s on s.id = p.source_id where p.id = any($1::bigint[])`,
    [fused.map((f) => f.id)],
  );
  const byId = new Map(rows.rows.map((r) => [Number(r.id), r]));
  return fused.flatMap((f) => {
    const r = byId.get(f.id);
    if (!r) return [];
    return [{
      passageId: f.id, sourceId: String(r.source_id), title: String(r.title), publisher: String(r.publisher), url: String(r.url), license: String(r.license),
      heading: String(r.heading), position: Number(r.position), start: Number(r.start_at), end: Number(r.end_at), body: String(r.body),
      score: f.score, wordRank: f.ranks[0] ?? null, meaningRank: embedding ? (f.ranks[1] ?? null) : null, similarity: similarity.get(f.id) ?? null,
    }];
  });
}

/**
 * The meaningful words of a question that appear nowhere in any passage.
 *
 * This is the plainest sign that the sources cannot answer something: a
 * question about "employees" or "Windows 95" asked of documents that never
 * use either word. Postgres decides what a word is, the same way it does for
 * the search, so "scans" and "scanning" count as one.
 */
export async function unfamiliarWords(db: Db, question: string): Promise<{ missing: string[]; total: number; asWritten: string[] }> {
  const out = await db.query<{ word: string; known: boolean }>(
    `select q.word, exists (select 1 from passages p where p.words @@ quote_literal(q.word)::tsquery) as known
     from unnest(tsvector_to_array(to_tsvector('english', $1))) as q(word) order by q.word`,
    [question],
  );
  const missing = out.rows.filter((r) => !r.known).map((r) => r.word);
  if (missing.length === 0) return { missing, total: out.rows.length, asWritten: [] };
  // "employe" is how Postgres files "employees". To tell a person which words were the problem, find the ones they typed.
  const typed = [...new Set(question.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [])];
  const forms = await db.query<{ word: string; lexemes: string[] }>(
    `select t.word, tsvector_to_array(to_tsvector('english', t.word)) as lexemes from unnest($1::text[]) as t(word)`,
    [typed],
  );
  const gone = new Set(missing);
  const asWritten = forms.rows.filter((r) => r.lexemes.length > 0 && r.lexemes.every((l) => gone.has(l))).map((r) => r.word);
  return { missing, total: out.rows.length, asWritten };
}

export async function counts(db: Db): Promise<{ sources: number; passages: number; embedded: number }> {
  const out = await db.query<{ sources: number; passages: number; embedded: number }>(
    `select (select count(*)::int from sources) as sources, (select count(*)::int from passages) as passages, (select count(*)::int from passages where embedding is not null) as embedded`,
  );
  return out.rows[0]!;
}
