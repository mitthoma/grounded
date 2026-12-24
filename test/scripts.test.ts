import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { chunk } from '../engine/chunk';
import type { Database } from '../engine/db';
import { wordHashing, type Embedder } from '../engine/embed';
import type { IngestReport } from '../engine/ingest';
import type { Reranker } from '../engine/rerank';
import { saveSource } from '../engine/store';
import { freshDb, PLATFORM, TRACKER } from './helpers';

// The scripts under scripts/ run as they would from npm, one import each.
// What they reach outside this process is swapped for something a test
// controls: the database they connect to, the models, the fetching of
// sources, and fetch itself for the report.
const state = vi.hoisted(() => ({
  db: null as unknown,
  where: 'the test database',
  embedder: null as unknown,
  reranker: null as unknown,
  ingest: null as unknown,
}));

vi.mock('../engine/db', async (importOriginal) => {
  const real = await importOriginal<typeof import('../engine/db')>();
  return { ...real, connectForScripts: async () => ({ db: state.db, where: state.where }) };
});
vi.mock('../engine/embed', async (importOriginal) => {
  const real = await importOriginal<typeof import('../engine/embed')>();
  return { ...real, localModel: () => state.embedder };
});
vi.mock('../engine/rerank', async (importOriginal) => {
  const real = await importOriginal<typeof import('../engine/rerank')>();
  return { ...real, localReranker: () => state.reranker };
});
vi.mock('../engine/ingest', async (importOriginal) => {
  const real = await importOriginal<typeof import('../engine/ingest')>();
  return { ...real, ingest: (...args: unknown[]) => (state.ingest as (...a: unknown[]) => Promise<IngestReport>)(...args) };
});

const SCRIPTS = {
  eval: () => import('../scripts/eval'),
  'eval-diff': () => import('../scripts/eval-diff'),
  'function-size': () => import('../scripts/function-size'),
  ingest: () => import('../scripts/ingest'),
  migrate: () => import('../scripts/migrate'),
  models: () => import('../scripts/models'),
  report: () => import('../scripts/report'),
};

interface Ran {
  out: string;
  err: string;
  exitCodes: unknown[];
  error?: Error;
}

/** Runs one script with these arguments, from this folder, and collects what it printed and how it ended. */
async function run(name: keyof typeof SCRIPTS, args: string[] = [], cwd?: string): Promise<Ran> {
  const argv = process.argv;
  const before = process.cwd();
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { out.push(a.join(' ')); });
  const error = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { err.push(a.join(' ')); });
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  process.argv = ['node', `scripts/${name}.ts`, ...args];
  if (cwd) process.chdir(cwd);
  vi.resetModules();
  try {
    await SCRIPTS[name]();
    return { out: out.join('\n'), err: err.join('\n'), exitCodes: exit.mock.calls.map((c) => c[0]) };
  } catch (e) {
    return { out: out.join('\n'), err: err.join('\n'), exitCodes: exit.mock.calls.map((c) => c[0]), error: e as Error };
  } finally {
    process.argv = argv;
    process.chdir(before);
    log.mockRestore();
    error.mockRestore();
    exit.mockRestore();
  }
}

/** A database the scripts may close as often as they like; the test closes the real one. */
function lent(db: Database): Database & { closed: number } {
  const out = { ...db, closed: 0, close: async () => { out.closed += 1; } };
  return out;
}

const tmp = (prefix: string) => fs.mkdtempSync(path.join(os.tmpdir(), `grounded-${prefix}-`));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  state.db = null;
  state.embedder = null;
  state.reranker = null;
  state.ingest = null;
});

describe('npm run migrate', () => {
  let db: Database;
  beforeAll(async () => { db = await freshDb({ migrated: false }); });
  afterAll(async () => { await db.close(); });

  test('applies what is new, then nothing, and closes the connection each time', async () => {
    const borrowed = lent(db);
    state.db = borrowed;
    expect((await run('migrate')).out).toBe('the test database: applied 001_init.sql');
    expect((await run('migrate')).out).toBe('the test database: nothing to apply');
    expect(borrowed.closed).toBe(2);
  });
});

describe('npm run ingest', () => {
  let db: Database;
  const report: IngestReport = { rows: [{ id: 'tracker/README.md', changed: true, passages: 3 }, { id: 'platform/README.md', changed: false, passages: 0 }], removed: ['gone/README.md'] };
  beforeAll(async () => { db = await freshDb({ migrated: false }); });
  afterAll(async () => { await db.close(); });

  test('migrates, fetches every listed source with the sentence model, and says what changed', async () => {
    const borrowed = lent(db);
    const calls: unknown[][] = [];
    state.db = borrowed;
    state.embedder = wordHashing();
    state.ingest = async (...args: unknown[]) => { calls.push(args); return report; };
    const ran = await run('ingest');
    expect(ran.error).toBeUndefined();
    const listed = JSON.parse(fs.readFileSync('corpus/sources.json', 'utf8')) as Array<{ id: string }>;
    expect(calls).toHaveLength(1);
    expect((calls[0]![1] as Array<{ id: string }>).map((l) => l.id)).toEqual(listed.map((l) => l.id));
    expect(calls[0]![2]).toBe(state.embedder);
    expect(ran.out.split('\n')).toEqual([
      'saved     tracker/README.md (3 passages)',
      'unchanged platform/README.md',
      'removed   gone/README.md',
      '',
      'the test database: 0 sources, 0 passages, 0 with embeddings (word-hashing (tests only)).',
    ]);
    // The tables were made first.
    expect((await db.query('select 1 from schema_migrations')).rows.length).toBeGreaterThan(0);
    expect(borrowed.closed).toBe(1);
  });

  test('with --no-embed, no model is used', async () => {
    const calls: unknown[][] = [];
    state.db = lent(db);
    state.embedder = wordHashing();
    state.ingest = async (...args: unknown[]) => { calls.push(args); return { rows: [], removed: [] }; };
    const ran = await run('ingest', ['--no-embed']);
    expect(calls[0]![2]).toBeNull();
    expect(ran.out).toContain('with embeddings (none).');
  });

  test('a failed fetch stops the run, and the connection is still closed', async () => {
    const borrowed = lent(db);
    state.db = borrowed;
    state.ingest = async () => { throw new Error('tracker/README.md could not be fetched, so nothing was changed: 404'); };
    const ran = await run('ingest', ['--no-embed']);
    expect(ran.error?.message).toMatch(/could not be fetched/);
    expect(borrowed.closed).toBe(1);
  });
});

describe('npm run eval', () => {
  let db: Database;
  let dir: string;
  const gold = [
    { id: 'a1', question: 'How is a host counted as post-quantum?', answerable: true, expect: [{ source: 'tracker/README.md', heading: 'How a host is checked' }] },
    { id: 'a2', question: 'What is the best pasta recipe for a weeknight?', answerable: true, expect: [{ source: 'platform/README.md' }] },
    { id: 'n1', question: 'What is the capital of France?', answerable: false },
    { id: 'n2', question: 'Does the CDN keep an answer?', answerable: false },
  ];

  beforeAll(async () => {
    db = await freshDb();
    for (const [id, text] of [['tracker/README.md', TRACKER], ['platform/README.md', PLATFORM]] as const) {
      await saveSource(db, { id, title: id, publisher: 'mitthoma', url: `https://example.test/${id}`, license: 'MIT', contentSha: id, fetchedAt: '2026-12-17T00:00:00Z' }, chunk(text), null);
    }
  });
  afterAll(async () => { await db.close(); });
  beforeEach(() => {
    dir = tmp('eval');
    fs.mkdirSync(path.join(dir, 'evals'));
    fs.writeFileSync(path.join(dir, 'evals', 'questions.json'), JSON.stringify(gold));
    fs.writeFileSync(path.join(dir, 'evals', 'held-out.json'), JSON.stringify(gold.slice(0, 1)));
  });
  const floor = (value: Record<string, Record<string, number>>) => fs.writeFileSync(path.join(dir, 'evals', 'floor.json'), JSON.stringify(value));

  test('words only: prints the table, names the questions to look at, and writes the scores to a file', async () => {
    const borrowed = lent(db);
    state.db = borrowed;
    const ran = await run('eval', ['--words-only'], dir);
    expect(ran.error).toBeUndefined();
    expect(ran.out).toContain('the test database: 2 sources, 5 passages. Set: questions. Search by words only.');
    expect(ran.out).toContain('Questions                        4 (2 answerable, 2 not)');
    expect(ran.out).toContain('- a2: declined a question it could answer');
    expect(ran.out).toContain('- n2: answered a question it should have declined');
    expect(ran.out).toContain('said: ');
    expect(ran.out).not.toContain('- a1:');
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'eval-result.json'), 'utf8'));
    expect(saved).toMatchObject({ set: 'questions', search: 'words-only', model: null, reranker: null, sources: 2, passages: 5, embedded: 0 });
    expect(saved.rows.map((r: { id: string }) => r.id)).toEqual(['a1', 'a2', 'n1', 'n2']);
    expect(saved.rows[0]).toMatchObject({ firstRelevant: 1, refused: false, why: null, top: expect.any(Array), answer: expect.any(Array) });
    expect(saved.rows[1]).toMatchObject({ refused: true, why: 'nothing-close', missing: [] });
    expect(new Date(saved.ranAt).toString()).not.toBe('Invalid Date');
    expect(ran.exitCodes).toEqual([]);
    expect(borrowed.closed).toBe(1);
  });

  test('--check passes when every figure is at or above its floor', async () => {
    state.db = lent(db);
    floor({ questions: { recallAt1: 0.5, declinedWhenItShould: 0.5 } });
    const ran = await run('eval', ['--words-only', '--check'], dir);
    expect(ran.out).toContain('Every figure is at or above its floor.');
    expect(ran.exitCodes).toEqual([]);
  });

  test('--check fails the run, naming each figure under its floor and any that is missing', async () => {
    state.db = lent(db);
    floor({ questions: { recallAt1: 0.9, declinedWhenItShould: 0.4, notAFigure: 0.1 } });
    const ran = await run('eval', ['--words-only', '--check'], dir);
    expect(ran.err).toContain('Under the floor: recallAt1 is 0.500, and must be at least 0.9.');
    expect(ran.err).toContain('Under the floor: notAFigure is missing, and must be at least 0.1.');
    expect(ran.err).not.toContain('declinedWhenItShould');
    expect(ran.out).not.toContain('Every figure is at or above its floor.');
    expect(ran.exitCodes).toEqual([1]);
  });

  test('a set with no floor of its own passes --check', async () => {
    state.db = lent(db);
    floor({ questions: { recallAt1: 1 } });
    const ran = await run('eval', ['--words-only', '--check', '--set', 'held-out'], dir);
    expect(ran.out).toContain('Set: held-out.');
    expect(ran.exitCodes).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'eval-result.held-out.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'eval-result.json'))).toBe(false);
  });

  test('with the models, it says which ran, and --no-rerank leaves the second one out', async () => {
    state.db = lent(db);
    state.embedder = wordHashing();
    state.reranker = { name: 'test-reranker', score: async (_q: string, p: string[]) => p.map(() => 0) } satisfies Reranker;
    const both = await run('eval', [], dir);
    expect(both.out).toContain('Search by words and meaning (word-hashing (tests only)), reordered by test-reranker.');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'eval-result.json'), 'utf8'))).toMatchObject({ search: 'words-and-meaning', model: 'word-hashing (tests only)', reranker: 'test-reranker' });
    state.db = lent(db);
    const one = await run('eval', ['--no-rerank'], dir);
    expect(one.out).toContain('Search by words and meaning (word-hashing (tests only)).');
  });

  test('a set name that could reach outside evals/ is refused before anything is read', async () => {
    const ran = await run('eval', ['--set', '../secrets'], dir);
    expect(ran.error?.message).toBe('A set name is lower-case letters and hyphens.');
  });

  test('an empty database is an error that says to ingest first', async () => {
    const empty = await freshDb();
    const borrowed = lent(empty);
    state.db = borrowed;
    const ran = await run('eval', ['--words-only'], dir);
    expect(ran.error?.message).toBe('The database has no passages. Run `npm run ingest` first.');
    expect(borrowed.closed).toBe(1);
    await empty.close();
  });
});

describe('npm run eval:diff', () => {
  const row = (id: string, refused: boolean) => ({ id, answerable: true, firstRelevant: 1, refused, citations: refused ? 0 : 1, relevantCitations: refused ? 0 : 1, groundedRate: refused ? null : 1 });
  const write = (dir: string, name: string, set: string, refused: boolean) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, JSON.stringify({ set, summary: { recallAt1: 1 }, rows: ['a', 'b', 'c', 'd', 'e'].map((id) => row(id, refused)) }));
    return file;
  };

  test('prints the comparison, writes it to the job summary, and with --gate fails a change that broke five questions', async () => {
    const dir = tmp('diff');
    const good = write(dir, 'main.json', 'questions', false);
    const bad = write(dir, 'pr.json', 'questions', true);
    const summary = path.join(dir, 'summary.md');
    vi.stubEnv('GITHUB_STEP_SUMMARY', summary);
    const plain = await run('eval-diff', [good, bad]);
    expect(plain.out).toContain('**Worse.** 5 question(s) broke');
    expect(plain.exitCodes).toEqual([]);
    expect(fs.readFileSync(summary, 'utf8')).toContain('### questions');
    expect((await run('eval-diff', [good, bad, '--gate'])).exitCodes).toEqual([1]);
    expect((await run('eval-diff', [good, good, '--gate'])).exitCodes).toEqual([]);
  });

  test('refuses without two files, or with files from different sets', async () => {
    const dir = tmp('diff-bad');
    expect((await run('eval-diff', [])).exitCodes).toEqual([2]);
    const mixed = await run('eval-diff', [write(dir, 'a.json', 'questions', false), write(dir, 'b.json', 'held-out', false)]);
    expect(mixed.err).toContain('different sets');
    expect(mixed.exitCodes).toEqual([2]);
  });
});

describe('npm run models', () => {
  test('loads both models once and says so', async () => {
    state.embedder = { name: 'e', embed: async () => [new Float32Array(384)] } satisfies Embedder;
    state.reranker = { name: 'r', score: async () => [0.25] } satisfies Reranker;
    const ran = await run('models');
    expect(ran.error).toBeUndefined();
    expect(ran.out).toMatch(/^Xenova\/bge-small-en-v1\.5 and Xenova\/ms-marco-MiniLM-L-6-v2 are on disk and load\. \d+\.\d s\.$/);
  });

  test('a model that loads but gives a wrong-sized vector or no score is a failure', async () => {
    state.reranker = { name: 'r', score: async () => [0.25] } satisfies Reranker;
    state.embedder = { name: 'e', embed: async () => [new Float32Array(3)] } satisfies Embedder;
    expect((await run('models')).error?.message).toBe('A model loaded and did not give a usable answer.');
    state.embedder = { name: 'e', embed: async () => [new Float32Array(384)] } satisfies Embedder;
    state.reranker = { name: 'r', score: async () => [Number.NaN] } satisfies Reranker;
    expect((await run('models')).error?.message).toBe('A model loaded and did not give a usable answer.');
    state.reranker = { name: 'r', score: async () => [] } satisfies Reranker;
    expect((await run('models')).error?.message).toBe('A model loaded and did not give a usable answer.');
  });
});

describe('npm run function:size', () => {
  function built(withEverything: boolean): string {
    const root = tmp('function');
    const dir = path.join(root, 'functions', '__fallback.func');
    const write = (file: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'x');
    };
    write(path.join(dir, 'node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node'));
    write(path.join(dir, 'node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime.so.1'));
    if (withEverything) {
      write(path.join(root, 'config.json'));
      for (const model of ['Xenova/bge-small-en-v1.5', 'Xenova/ms-marco-MiniLM-L-6-v2']) write(path.join(dir, 'node_modules/@huggingface/transformers/.cache', model, 'onnx/model_quantized.onnx'));
    }
    return dir;
  }

  test('a complete function under the limit passes, and its size and largest parts are printed', async () => {
    const ran = await run('function-size', [built(true)]);
    expect(ran.error).toBeUndefined();
    expect(ran.out.split('\n')[0]).toBe('The function is 0 MB. The limit set here is 200 MB.');
    expect(ran.out).toContain('onnxruntime-node');
    expect(ran.exitCodes).toEqual([]);
  });

  test('a missing file fails the run and is named', async () => {
    const ran = await run('function-size', [built(false)]);
    expect(ran.err).toContain('Missing: ../../config.json');
    expect(ran.err).toContain('model_quantized.onnx');
    expect(ran.exitCodes).toEqual([1]);
  });

  test('a folder that is not there says to build first', async () => {
    const ran = await run('function-size', [path.join(tmp('function'), 'nope')]);
    expect(ran.error?.message).toMatch(/does not exist\. Build it first with `npm run build:function`\./);
  });

  test('with no folder given, it looks where the host build puts the function', async () => {
    const ran = await run('function-size', [], tmp('function'));
    expect(ran.error?.message).toBe('.vercel/output/functions/__fallback.func does not exist. Build it first with `npm run build:function`.');
  });
});

describe('npm run report', () => {
  let dir: string;
  const score = (set: string, ranAt: string) => ({ ranAt, set, passages: 5, sources: 2, summary: { recallAt1: 1, grounded: 1 } });
  beforeEach(() => {
    dir = tmp('report');
    fs.writeFileSync(path.join(dir, 'eval-result.json'), JSON.stringify(score('questions', '2026-12-18T03:15:52.777Z')));
    fs.writeFileSync(path.join(dir, 'eval-result.held-out.json'), JSON.stringify(score('held-out', '2026-12-18T03:16:06.429Z')));
    for (const name of ['PLATFORM_URL', 'PLATFORM_REPORT_TOKEN', 'GITHUB_SHA', 'GITHUB_RUN_ID', 'GITHUB_SERVER_URL', 'GITHUB_REPOSITORY']) vi.stubEnv(name, '');
  });

  test('with no score files there is nothing to report', async () => {
    const ran = await run('report', [], tmp('report'));
    expect(ran.out).toBe('No score files here, so there is nothing to report.');
  });

  test('without an address or a token it prints what it would have sent, and sends nothing', async () => {
    const fake = vi.fn();
    vi.stubGlobal('fetch', fake);
    const ran = await run('report', ['--ok'], dir);
    expect(ran.out).toContain('PLATFORM_URL or PLATFORM_REPORT_TOKEN is not set, so the report was not sent. It would have been:');
    const printed = JSON.parse(ran.out.slice(ran.out.indexOf('{')));
    expect(printed).toMatchObject({ kind: 'eval', ok: true, ranAt: '2026-12-18T03:16:06Z', figures: { recallAt1: 1, 'heldOut.recallAt1': 1, passages: 5, sources: 2 } });
    expect(fake).not.toHaveBeenCalled();
  });

  test('an address that is not https is never sent a token', async () => {
    vi.stubEnv('PLATFORM_URL', 'http://platform.example.test');
    vi.stubEnv('PLATFORM_REPORT_TOKEN', 'secret-token');
    const fake = vi.fn();
    vi.stubGlobal('fetch', fake);
    const ran = await run('report', [], dir);
    expect(ran.out).toBe('PLATFORM_URL is not https, so the report was not sent.');
    expect(fake).not.toHaveBeenCalled();
  });

  test('sends the report with the token, from a run on GitHub with its commit and link', async () => {
    vi.stubEnv('PLATFORM_URL', 'https://platform.example.test//');
    vi.stubEnv('PLATFORM_REPORT_TOKEN', 'secret-token');
    vi.stubEnv('GITHUB_SHA', 'af3b1e05c102f91952dfe808be22fd377c84d368');
    vi.stubEnv('GITHUB_RUN_ID', '42');
    vi.stubEnv('GITHUB_SERVER_URL', 'https://github.com');
    vi.stubEnv('GITHUB_REPOSITORY', 'mitthoma/grounded');
    const fake = vi.fn(async () => new Response('{"saved":true}', { status: 201 }));
    vi.stubGlobal('fetch', fake);
    const ran = await run('report', ['--ok'], dir);
    expect(ran.out).toBe('Sent. The platform answered 201: {"saved":true}');
    const [url, init] = fake.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://platform.example.test/v1/products/grounded/reports');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ authorization: 'Bearer secret-token', 'content-type': 'application/json' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toMatchObject({ ok: true, commit: 'af3b1e05c102f91952dfe808be22fd377c84d368', url: 'https://github.com/mitthoma/grounded/actions/runs/42' });
  });

  test('a failed run is sent as failed', async () => {
    vi.stubEnv('PLATFORM_URL', 'https://platform.example.test');
    vi.stubEnv('PLATFORM_REPORT_TOKEN', 'secret-token');
    const fake = vi.fn(async () => new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fake);
    await run('report', [], dir);
    const [, init] = fake.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ ok: false });
    expect(JSON.parse(init.body as string)).not.toHaveProperty('url');
  });

  test('a refusal or a failure to send is a warning, not a failed run, and the answer is cut short', async () => {
    vi.stubEnv('PLATFORM_URL', 'https://platform.example.test');
    vi.stubEnv('PLATFORM_REPORT_TOKEN', 'secret-token');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(1000), { status: 401 })));
    const refused = await run('report', ['--ok'], dir);
    expect(refused.out).toBe(`::warning::The platform refused the report with 401: ${'x'.repeat(300)}`);
    expect(refused.error).toBeUndefined();

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('getaddrinfo ENOTFOUND'); }));
    const failed = await run('report', ['--ok'], dir);
    expect(failed.out).toBe('::warning::The report could not be sent: getaddrinfo ENOTFOUND');
    expect(failed.error).toBeUndefined();
    expect(failed.exitCodes).toEqual([]);
  });
});
