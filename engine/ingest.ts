// Fetching the sources and turning them into passages.

import { createHash } from 'node:crypto';
import { chunk } from './chunk';
import type { Database } from './db';
import type { Embedder } from './embed';
import { removeSourcesExcept, saveSource } from './store';

export interface Listed {
  id: string;
  title: string;
  publisher: string;
  /** Where a reader is sent. */
  url: string;
  /** Where the text is fetched from. */
  fetch: string;
  license: string;
}

export const MAX_BYTES = 2 * 1024 * 1024;

/** Checks the list before anything is fetched. Throws with the first thing wrong. */
export function validateList(input: unknown): Listed[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error('The source list is empty or not a list.');
  const seen = new Set<string>();
  return input.map((raw, i) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    for (const key of ['id', 'title', 'publisher', 'url', 'fetch', 'license']) {
      if (typeof item[key] !== 'string' || !(item[key] as string).trim()) throw new Error(`sources[${i}]: ${key} is missing.`);
    }
    const listed = item as unknown as Listed;
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(listed.id)) throw new Error(`sources[${i}]: ${JSON.stringify(listed.id)} is not a usable id.`);
    if (seen.has(listed.id)) throw new Error(`sources[${i}]: ${listed.id} is listed twice.`);
    seen.add(listed.id);
    for (const key of ['url', 'fetch'] as const) {
      let parsed: URL;
      try { parsed = new URL(listed[key]); } catch { throw new Error(`sources[${i}]: ${key} is not an address.`); }
      if (parsed.protocol !== 'https:') throw new Error(`sources[${i}]: ${key} must be https.`);
    }
    return listed;
  });
}

export type Fetcher = (url: string) => Promise<string>;

/** Fetches text over https, with a size limit and a time limit, and refuses anything that is not text. */
export const fetchText: Fetcher = async (url) => {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { accept: 'text/plain, text/markdown, */*;q=0.1' } });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  const type = res.headers.get('content-type') ?? '';
  if (!/^text\/|charset=/i.test(type)) throw new Error(`${url} is ${type || 'of no stated type'}, not text.`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error(`${url} is larger than ${MAX_BYTES} bytes.`);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
};

export interface IngestReport {
  rows: Array<{ id: string; changed: boolean; passages: number }>;
  removed: string[];
}

/**
 * Brings the database in line with the list. Every source is fetched before
 * anything is written, so one failed fetch stops the run with the database
 * exactly as it was.
 */
export async function ingest(db: Database, list: Listed[], embedder: Embedder | null, fetcher: Fetcher = fetchText, now: () => Date = () => new Date()): Promise<IngestReport> {
  const fetched: Array<{ listed: Listed; text: string }> = [];
  for (const listed of list) {
    try {
      fetched.push({ listed, text: (await fetcher(listed.fetch)).replace(/\r\n/g, '\n') });
    } catch (err) {
      throw new Error(`${listed.id} could not be fetched, so nothing was changed: ${(err as Error).message}`);
    }
  }
  const rows: IngestReport['rows'] = [];
  for (const { listed, text } of fetched) {
    const passages = chunk(text);
    if (passages.length === 0) throw new Error(`${listed.id} has no text to quote.`);
    // The fingerprint covers the model too, so switching models re-embeds everything.
    const contentSha = createHash('sha256').update(`${embedder?.name ?? 'no-embeddings'}\n${text}`).digest('hex');
    const unchanged = (await db.query<{ content_sha: string }>('select content_sha from sources where id = $1', [listed.id])).rows[0]?.content_sha === contentSha;
    // The passage is embedded with its headings, because "The API" above a paragraph is part of what the paragraph is about.
    const embeddings = embedder && !unchanged ? await embedder.embed(passages.map((p) => `${p.heading}\n${p.body}`), 'passage') : null;
    const saved = await saveSource(db, { id: listed.id, title: listed.title, publisher: listed.publisher, url: listed.url, license: listed.license, contentSha, fetchedAt: now().toISOString() }, passages, embeddings);
    rows.push({ id: listed.id, ...saved });
  }
  return { rows, removed: await removeSourcesExcept(db, list.map((l) => l.id)) };
}
