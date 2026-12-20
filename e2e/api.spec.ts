// Every route of the built server, over HTTP, against a real Postgres.

import type { APIRequestContext } from '@playwright/test';
import { FETCHED_AT, FIXTURES, origin, sourceUrl } from './database';
import { expect, parseEvents, QUESTIONS, test, useUpAllowance } from './support';

const NO_DATABASE = 'No database is connected to this deployment yet.';
const EMPTY_DATABASE = 'The database is connected but nothing has been loaded yet.';
const json = { accept: 'application/json' };

test.describe('GET /api/health', () => {
  test('answers ok when there is something to quote', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers()['cache-control']).toBe('no-store');
  });

  test('answers 503 and says which: an empty database, or none at all', async ({ request }) => {
    const empty = await request.get(`${origin('empty')}/api/health`, { headers: json });
    expect(empty.status()).toBe(503);
    expect(await empty.json()).toMatchObject({ statusCode: 503, statusMessage: EMPTY_DATABASE });
    const none = await request.get(`${origin('none')}/api/health`, { headers: json });
    expect(none.status()).toBe(503);
    expect(await none.json()).toMatchObject({ statusCode: 503, statusMessage: NO_DATABASE });
  });
});

test.describe('GET /api/sources', () => {
  test('lists every document, in order, with when it was fetched and how many passages it gave', async ({ request }) => {
    const res = await request.get('/api/sources');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('public, max-age=60');
    const body = (await res.json()) as { sources: Array<Record<string, unknown> & { passages: number }>; passages: number; embedded: number };
    const ids = FIXTURES.map((f) => f.id).sort();
    expect(body.sources.map((s) => s.id)).toEqual(ids);
    for (const s of body.sources) {
      const fixture = FIXTURES.find((f) => f.id === s.id)!;
      expect(s).toEqual({ id: fixture.id, title: fixture.title, publisher: fixture.publisher, url: sourceUrl(fixture.id), license: 'Test fixture', fetchedAt: FETCHED_AT.toISOString(), passages: expect.any(Number) });
      expect(s.passages).toBeGreaterThan(0);
    }
    expect(body.passages).toBe(body.sources.reduce((n, s) => n + s.passages, 0));
    // Loaded with no model, so nothing has numbers for meaning.
    expect(body.embedded).toBe(0);
  });

  test('answers 503 with nothing loaded, or no database', async ({ request }) => {
    expect((await request.get(`${origin('empty')}/api/sources`, { headers: json })).status()).toBe(503);
    expect((await request.get(`${origin('none')}/api/sources`, { headers: json })).status()).toBe(503);
  });
});

test.describe('GET /api/models', () => {
  test('says this build searches by words alone, without failing', async ({ request }) => {
    const res = await request.get('/api/models');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('no-store');
    expect(await res.json()).toEqual({ search: 'words-only', embedder: null, reranker: null, ms: expect.any(Number) });
  });

  test('needs no database to answer', async ({ request }) => {
    expect((await request.get(`${origin('none')}/api/models`)).status()).toBe(200);
  });
});

test.describe('GET /api/answer', () => {
  test('an answered question comes back as one object: what was searched, each quote, and the check', async ({ request, address }) => {
    const res = await request.get('/api/answer', { params: { question: QUESTIONS.answered }, headers: { 'x-forwarded-for': address } });
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('no-store');
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
    const body = await res.json();
    expect(body.declined).toBeNull();
    expect(body.search.retrieval).toBe('words-only');
    expect(body.search.passages[0]).toMatchObject({ sourceId: 'tracker/README.md', heading: 'The tracker > How a host is checked', wordRank: 1, meaningRank: null, similarity: null });
    expect(body.sentences).toHaveLength(1);
    expect(body.sentences[0]).toMatchObject({
      text: QUESTIONS.answeredQuote,
      verdict: 'quoted',
      citation: { n: 1, sourceId: 'tracker/README.md', url: sourceUrl('tracker/README.md'), quote: QUESTIONS.answeredQuote, heading: 'The tracker > How a host is checked' },
    });
    expect(body.sentences[0].context.after).toContain('so a finished handshake is the proof');
    expect(body.check).toEqual({ refused: false, grounded: true, rate: 1, sentences: 1 });
  });

  test('a question the documents cannot answer is declined, with the words that tipped it', async ({ request, address }) => {
    const res = await request.get('/api/answer', { params: { question: QUESTIONS.unfamiliar }, headers: { 'x-forwarded-for': address } });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.declined).toEqual({ why: 'unfamiliar-words', missing: ['many', 'employees'] });
    expect(body.sentences).toEqual([]);
    expect(body.check).toEqual({ refused: true, grounded: true, rate: null, sentences: 0 });
  });

  test('a missing, blank or over-long question is refused with 400 and the reason', async ({ request, address }) => {
    const headers = { 'x-forwarded-for': address, ...json };
    const blanks: Array<Record<string, string>> = [{}, { question: '' }, { question: '    ' }];
    for (const params of blanks) {
      const res = await request.get('/api/answer', { params, headers });
      expect(res.status()).toBe(400);
      expect(await res.json()).toMatchObject({ statusCode: 400, statusMessage: 'Send a question.' });
    }
    const long = await request.get('/api/answer', { params: { question: 'a'.repeat(401) }, headers });
    expect(long.status()).toBe(400);
    expect(await long.json()).toMatchObject({ statusMessage: 'A question may be at most 400 characters.' });
    const atLimit = await request.get('/api/answer', { params: { question: `${QUESTIONS.answered} ${'host '.repeat(80)}`.slice(0, 400) }, headers });
    expect(atLimit.status()).toBe(200);
  });

  test('a question sent twice in the address is refused, not guessed at', async ({ request, address }) => {
    const res = await request.get(`/api/answer?question=one&question=two`, { headers: { 'x-forwarded-for': address, ...json } });
    expect(res.status()).toBe(400);
  });

  test('answers 503 with nothing loaded, or no database', async ({ request, address }) => {
    const headers = { 'x-forwarded-for': address, ...json };
    const empty = await request.get(`${origin('empty')}/api/answer`, { params: { question: QUESTIONS.answered }, headers });
    expect(empty.status()).toBe(503);
    expect(await empty.json()).toMatchObject({ statusMessage: EMPTY_DATABASE });
    const none = await request.get(`${origin('none')}/api/answer`, { params: { question: QUESTIONS.answered }, headers });
    expect(none.status()).toBe(503);
    expect(await none.json()).toMatchObject({ statusMessage: NO_DATABASE });
  });
});

test.describe('POST /api/ask', () => {
  const ask = (request: APIRequestContext, address: string, data: unknown, url = '') =>
    request.post(`${url}/api/ask`, { data, headers: { 'x-forwarded-for': address, ...json } });

  test('streams what was searched, each quote, then the check, in that order', async ({ request, address }) => {
    const res = await ask(request, address, { question: QUESTIONS.answered });
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers()['cache-control']).toBe('no-store');
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
    const events = parseEvents(await res.text());
    expect(events.map((e) => e.event)).toEqual(['search', 'sentence', 'done']);
    expect(events[1]!.data).toMatchObject({ text: QUESTIONS.answeredQuote, verdict: 'quoted', citation: { sourceId: 'tracker/README.md' } });
    expect(events[2]!.data).toEqual({ refused: false, grounded: true, rate: 1, sentences: 1 });
  });

  test('the stream and the one-object route give the same answer', async ({ request, address }) => {
    for (const question of [QUESTIONS.answered, QUESTIONS.nightshift, QUESTIONS.unfamiliar]) {
      const events = parseEvents(await (await ask(request, address, { question })).text());
      const whole = await (await request.get('/api/answer', { params: { question }, headers: { 'x-forwarded-for': address } })).json();
      expect(events[0]!.data).toEqual(whole.search);
      expect(events.at(-1)!.data).toEqual(whole.check);
      expect(events.slice(1, -1).map((e) => e.data)).toEqual(whole.declined ? [whole.declined] : whole.sentences);
    }
  });

  test('a declined question streams search, declined, done', async ({ request, address }) => {
    const events = parseEvents(await (await ask(request, address, { question: QUESTIONS.unfamiliar })).text());
    expect(events.map((e) => e.event)).toEqual(['search', 'declined', 'done']);
    expect(events[1]!.data).toEqual({ why: 'unfamiliar-words', missing: ['many', 'employees'] });
  });

  test('a body with no usable question is refused with 400', async ({ request, address }) => {
    for (const data of [{}, { question: 42 }, { question: '   ' }, 'not json at all']) {
      const res = await ask(request, address, data);
      expect(res.status()).toBe(400);
      expect(await res.json()).toMatchObject({ statusMessage: 'Send a question.' });
    }
    const long = await ask(request, address, { question: 'b'.repeat(401) });
    expect(long.status()).toBe(400);
    expect(await long.json()).toMatchObject({ statusMessage: 'A question may be at most 400 characters.' });
  });

  test('answers 503 with nothing loaded, or no database', async ({ request, address }) => {
    const empty = await ask(request, address, { question: QUESTIONS.answered }, origin('empty'));
    expect(empty.status()).toBe(503);
    expect(await empty.json()).toMatchObject({ statusMessage: EMPTY_DATABASE });
    const none = await ask(request, address, { question: QUESTIONS.answered }, origin('none'));
    expect(none.status()).toBe(503);
    expect(await none.json()).toMatchObject({ statusMessage: NO_DATABASE });
  });
});

test.describe('the limit on questions', () => {
  test('after 20 questions in a minute from one address, the 21st is refused with 429, by either route', async ({ request, address }) => {
    await useUpAllowance(request, origin('ready'), address);
    const headers = { 'x-forwarded-for': address, ...json };
    const viaAnswer = await request.get('/api/answer', { params: { question: QUESTIONS.answered }, headers });
    expect(viaAnswer.status()).toBe(429);
    expect(await viaAnswer.json()).toMatchObject({ statusCode: 429, statusMessage: 'Too many questions. Wait a minute.' });
    const viaAsk = await request.post('/api/ask', { data: { question: QUESTIONS.answered }, headers });
    expect(viaAsk.status()).toBe(429);
  });

  test('the limit is checked before the question, so a refused caller learns nothing about it', async ({ request, address }) => {
    await useUpAllowance(request, origin('ready'), address);
    const res = await request.get('/api/answer', { headers: { 'x-forwarded-for': address, ...json } });
    expect(res.status()).toBe(429);
  });

  test('another address is not held back by the first', async ({ request, address }) => {
    await useUpAllowance(request, origin('ready'), address);
    const other = await request.get('/api/answer', { params: { question: QUESTIONS.answered }, headers: { 'x-forwarded-for': `${address.split('.').slice(0, 3).join('.')}.251` } });
    expect(other.status()).toBe(200);
  });
});

test.describe('anything else', () => {
  test('an unknown API route answers 404', async ({ request }) => {
    const res = await request.get('/api/no-such-route', { headers: json });
    expect(res.status()).toBe(404);
  });
});
