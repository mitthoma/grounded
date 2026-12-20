import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import type { Database, Db } from '../../engine/db';
import type { Embedder } from '../../engine/embed';
import { ingest, type Listed } from '../../engine/ingest';
import type { Reranker } from '../../engine/rerank';
import { freshDb, PLATFORM, TRACKER } from '../helpers';
import { serve, type Served } from './h3';

// The routes reach the database through connectPg and the models through
// localModel and localReranker. Each is swapped here for something a test
// controls; with nothing set, connectPg is the real one, which the helpers
// use on a real server.
const state = vi.hoisted(() => ({
  connect: null as null | ((url: string) => Promise<unknown>),
  embed: (async () => { throw new Error('no model here'); }) as Embedder['embed'],
  score: (async () => { throw new Error('no model here'); }) as Reranker['score'],
}));

vi.mock('../../engine/db', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../engine/db')>();
  return { ...real, connectPg: (url: string) => (state.connect ? state.connect(url) : real.connectPg(url)) };
});
vi.mock('../../engine/embed', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../engine/embed')>();
  return { ...real, localModel: (): Embedder => ({ name: 'test-embedder', embed: (texts, kind) => state.embed(texts, kind) }) };
});
vi.mock('../../engine/rerank', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../engine/rerank')>();
  return { ...real, localReranker: (): Reranker => ({ name: 'test-reranker', score: (q, p) => state.score(q, p) }) };
});

const NO_DATABASE = 'No database is connected to this deployment yet.';
const EMPTY_DATABASE = 'The database is connected but nothing has been loaded yet.';
const ANSWERED = 'How is a host counted as post-quantum?';
const QUOTE = 'If the handshake completes, the host is counted as post-quantum.';

const listed = (id: string): Listed => ({ id, title: id, publisher: 'mitthoma', url: `https://example.test/${id}`, fetch: `https://raw.example.test/${id}`, license: 'own' });
const pages: Record<string, string> = { 'https://raw.example.test/tracker/README.md': TRACKER, 'https://raw.example.test/platform/README.md': PLATFORM };

let ready: Database;
let empty: Database;
let bare: Database;
beforeAll(async () => {
  [ready, empty, bare] = await Promise.all([freshDb(), freshDb(), freshDb({ migrated: false })]);
  await ingest(ready, [listed('tracker/README.md'), listed('platform/README.md')], null, async (url) => pages[url]!, () => new Date('2026-12-17T12:00:00Z'));
});
afterAll(async () => {
  await Promise.all([ready.close(), empty.close(), bare.close()]);
});

let server: Served | undefined;
/** A fresh server whose DATABASE_URL leads to `db`, or with no DATABASE_URL when `db` is null. */
async function start(db: Db | null): Promise<Served> {
  vi.resetModules();
  vi.stubEnv('DATABASE_URL', db ? 'postgres://test.invalid/grounded' : '');
  state.connect = db ? async () => db : null;
  server = await serve();
  return server;
}
afterEach(async () => {
  await server?.close();
  server = undefined;
  state.connect = null;
  state.embed = async () => { throw new Error('no model here'); };
  state.score = async () => { throw new Error('no model here'); };
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

let n = 0;
/** An address no other request in this file uses, so no test spends another's allowance. */
const fresh = () => `192.0.2.${++n}`;
const get = (s: Served, path: string, who = fresh()) => fetch(`${s.url}${path}`, { headers: { 'x-forwarded-for': who, accept: 'application/json' } });
const post = (s: Served, body: string, who = fresh()) => fetch(`${s.url}/api/ask`, { method: 'POST', headers: { 'x-forwarded-for': who, 'content-type': 'application/json', accept: 'application/json' }, body });
const events = (text: string) => text.split('\n\n').filter(Boolean).map((f) => ({ event: /^event: (.+)$/m.exec(f)![1], data: JSON.parse(/^data: (.+)$/m.exec(f)![1]) }));

describe('with no database attached', () => {
  test('every route that needs one answers 503 and says none is connected', async () => {
    const s = await start(null);
    for (const res of [await get(s, '/api/health'), await get(s, '/api/sources'), await get(s, `/api/answer?question=${encodeURIComponent(ANSWERED)}`), await post(s, JSON.stringify({ question: ANSWERED }))]) {
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ statusCode: 503, statusMessage: NO_DATABASE });
    }
  });

  test('the models route still answers, since it needs no database', async () => {
    const s = await start(null);
    expect((await get(s, '/api/models')).status).toBe(200);
  });
});

describe('with a database that has nothing in it', () => {
  test('tables with no passages: 503, and the reason', async () => {
    const s = await start(empty);
    for (const path of ['/api/health', '/api/sources', '/api/answer?question=hello']) {
      const res = await get(s, path);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ statusMessage: EMPTY_DATABASE });
    }
    expect((await post(s, JSON.stringify({ question: ANSWERED }))).status).toBe(503);
  });

  test('no tables yet, as on a database just attached: the same', async () => {
    const s = await start(bare);
    const res = await get(s, '/api/health');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ statusMessage: EMPTY_DATABASE });
  });
});

describe('when the database cannot be reached', () => {
  test('the route answers 500, and the next request tries to connect again', async () => {
    const s = await start(ready);
    let tries = 0;
    state.connect = async () => {
      tries += 1;
      if (tries === 1) throw new Error('connection refused');
      return ready;
    };
    expect((await get(s, '/api/health')).status).toBe(500);
    expect((await get(s, '/api/health')).status).toBe(200);
    expect((await get(s, '/api/health')).status).toBe(200);
    // Connected once, then kept.
    expect(tries).toBe(2);
  });

  test('a database that is down is not reported as empty', async () => {
    const down: Db = { query: () => Promise.reject(Object.assign(new Error('the server went away'), { code: '57P01' })) };
    const s = await start(down);
    const res = await get(s, '/api/health');
    expect(res.status).toBe(500);
    expect((await res.json()).statusMessage).not.toBe(EMPTY_DATABASE);
  });
});

describe('GET /api/health', () => {
  test('ok, and never cached', async () => {
    const s = await start(ready);
    const res = await get(s, '/api/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe('GET /api/sources', () => {
  test('every source in id order, with its passages counted, and cacheable for a minute', async () => {
    const s = await start(ready);
    const res = await get(s, '/api/sources');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    expect(res.headers.get('cdn-cache-control')).toBe('public, max-age=300, stale-while-revalidate=300');
    expect(await res.json()).toEqual({
      sources: [
        { id: 'platform/README.md', title: 'platform/README.md', publisher: 'mitthoma', url: 'https://example.test/platform/README.md', license: 'own', fetchedAt: '2026-12-17T12:00:00.000Z', passages: 2 },
        { id: 'tracker/README.md', title: 'tracker/README.md', publisher: 'mitthoma', url: 'https://example.test/tracker/README.md', license: 'own', fetchedAt: '2026-12-17T12:00:00.000Z', passages: 3 },
      ],
      passages: 5,
      embedded: 0,
    });
  });
});

describe('GET /api/models', () => {
  test('with both models loading, it names them and says meaning is searched', async () => {
    const s = await start(null);
    state.embed = async () => [new Float32Array(384)];
    state.score = async () => [1];
    const res = await get(s, '/api/models');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ search: 'words-and-meaning', embedder: 'test-embedder', reranker: 'test-reranker', ms: expect.any(Number) });
  });

  test('with neither, it says words only and names nothing', async () => {
    const s = await start(null);
    expect(await (await get(s, '/api/models')).json()).toEqual({ search: 'words-only', embedder: null, reranker: null, ms: expect.any(Number) });
  });

  test('each model is reported on its own', async () => {
    const s = await start(null);
    state.score = async () => [0.5];
    expect(await (await get(s, '/api/models')).json()).toMatchObject({ search: 'words-only', embedder: null, reranker: 'test-reranker' });
  });
});

describe('GET /api/answer', () => {
  test('the whole answer as one object, never cached and never sniffed', async () => {
    const s = await start(ready);
    const res = await get(s, `/api/answer?question=${encodeURIComponent(ANSWERED)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const body = await res.json();
    expect(body.declined).toBeNull();
    expect(body.search.retrieval).toBe('words-only');
    expect(body.sentences.map((x: { text: string }) => x.text)).toContain(QUOTE);
    expect(body.sentences.every((x: { verdict: string }) => x.verdict === 'quoted')).toBe(true);
    expect(body.check).toMatchObject({ refused: false, grounded: true, rate: 1 });
  });

  test('a question the sources cannot answer is declined, with why', async () => {
    const s = await start(ready);
    // Searching by words alone, a question that shares no word with any passage finds nothing at all.
    const none = await (await get(s, `/api/answer?question=${encodeURIComponent('What is the best pasta recipe for a weeknight?')}`)).json();
    expect(none.declined).toEqual({ why: 'nothing-close', missing: [] });
    expect(none.sentences).toEqual([]);
    // One that shares some, with too many the passages never use, is declined naming those.
    const some = await (await get(s, `/api/answer?question=${encodeURIComponent('How many employees count a host?')}`)).json();
    expect(some.declined).toEqual({ why: 'unfamiliar-words', missing: ['many', 'employees'] });
  });

  test('a missing, blank, repeated or over-long question is a 400 with the reason', async () => {
    const s = await start(ready);
    for (const path of ['/api/answer', '/api/answer?question=', '/api/answer?question=%20%20%20', '/api/answer?question=a&question=b']) {
      const res = await get(s, path);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ statusMessage: 'Send a question.' });
    }
    const long = await get(s, `/api/answer?question=${'a'.repeat(401)}`);
    expect(long.status).toBe(400);
    expect(await long.json()).toMatchObject({ statusMessage: 'A question may be at most 400 characters.' });
    expect((await get(s, `/api/answer?question=${encodeURIComponent(` ${'a'.repeat(400)} `)}`)).status).toBe(200);
  });

  test('a failure while answering is a 500 that tells the caller nothing more, and is logged', async () => {
    const failing: Db = {
      query: (text, params) => (text.includes('exists (select 1 from passages)') ? ready.query(text, params) : Promise.reject(new Error('secret detail'))) as never,
    };
    const s = await start(failing);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await get(s, `/api/answer?question=${encodeURIComponent(ANSWERED)}`);
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.statusMessage).toBe('Something went wrong on this end.');
    expect(JSON.stringify(body)).not.toContain('secret detail');
    expect(logged).toHaveBeenCalled();
  });
});

describe('POST /api/ask', () => {
  test('streams search, each sentence, then done, as server-sent events', async () => {
    const s = await start(ready);
    const res = await post(s, JSON.stringify({ question: `   ${ANSWERED}   ` }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const out = events(await res.text());
    expect(out[0]!.event).toBe('search');
    expect(out.at(-1)).toEqual({ event: 'done', data: expect.objectContaining({ refused: false, grounded: true }) });
    expect(out.slice(1, -1).every((e) => e.event === 'sentence')).toBe(true);
    expect(out.slice(1, -1).map((e) => e.data.text)).toContain(QUOTE);
  });

  test('gives the same answer as GET /api/answer', async () => {
    const s = await start(ready);
    for (const question of [ANSWERED, 'What is the best pasta recipe for a weeknight?']) {
      const streamed = events(await (await post(s, JSON.stringify({ question }))).text());
      const whole = await (await get(s, `/api/answer?question=${encodeURIComponent(question)}`)).json();
      expect(streamed[0]!.data).toEqual(whole.search);
      expect(streamed.at(-1)!.data).toEqual(whole.check);
      expect(streamed.slice(1, -1).map((e) => e.data)).toEqual(whole.declined ? [whole.declined] : whole.sentences);
    }
  });

  test('a body that is not JSON, or holds no question, is a 400', async () => {
    const s = await start(ready);
    for (const body of ['{not json', '{}', '{"question":42}', '{"question":"  "}', '[]']) {
      const res = await post(s, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ statusMessage: 'Send a question.' });
    }
    const long = await post(s, JSON.stringify({ question: 'q'.repeat(401) }));
    expect(long.status).toBe(400);
  });

  test('a failure mid-answer ends the stream with a "failed" event and no detail', async () => {
    const failing: Db = {
      query: (text, params) => (text.includes('exists (select 1 from passages)') ? ready.query(text, params) : Promise.reject(new Error('secret detail'))) as never,
    };
    const s = await start(failing);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(s, JSON.stringify({ question: ANSWERED }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(events(text)).toEqual([{ event: 'failed', data: { message: 'Something went wrong on this end.' } }]);
    expect(text).not.toContain('secret detail');
    expect(logged).toHaveBeenCalled();
  });
});

describe('the limit on questions', () => {
  test('20 a minute from one address, counted across both routes, then 429', async () => {
    const s = await start(ready);
    const who = fresh();
    for (let i = 0; i < 10; i++) expect((await get(s, `/api/answer?question=${encodeURIComponent(ANSWERED)}`, who)).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await post(s, JSON.stringify({ question: ANSWERED }), who)).status).toBe(200);
    const refused = await get(s, `/api/answer?question=${encodeURIComponent(ANSWERED)}`, who);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ statusCode: 429, statusMessage: 'Too many questions. Wait a minute.' });
    expect((await post(s, JSON.stringify({ question: ANSWERED }), who)).status).toBe(429);
    // Someone else is not held back.
    expect((await get(s, `/api/answer?question=${encodeURIComponent(ANSWERED)}`)).status).toBe(200);
  });

  test('the limit comes first: a refused caller is not told what was wrong with the question', async () => {
    const s = await start(ready);
    const who = fresh();
    for (let i = 0; i < 20; i++) await get(s, '/api/answer', who);
    expect((await get(s, '/api/answer', who)).status).toBe(429);
  });

  test('a caller with no forwarded address is counted by the address it connected from', async () => {
    const s = await start(ready);
    const plain = () => fetch(`${s.url}/api/answer?question=${encodeURIComponent(ANSWERED)}`);
    for (let i = 0; i < 20; i++) expect((await plain()).status).toBe(200);
    expect((await plain()).status).toBe(429);
  });
});
