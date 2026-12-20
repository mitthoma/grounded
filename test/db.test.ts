import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { connectMemory, connectPg, splitStatements, toVector } from '../engine/db';

// The pg driver, as far as connectPg uses it: a pool that hands out clients.
// Each call is written down so a test can see what was sent, in what order.
const pg = vi.hoisted(() => {
  const log: string[] = [];
  const pools: Array<{ options: Record<string, unknown> }> = [];
  class Pool {
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      pools.push(this);
    }
    async query(text: string, params?: unknown[]) {
      log.push(`pool: ${text}${params ? ` ${JSON.stringify(params)}` : ''}`);
      return { rows: [{ text }] };
    }
    async connect() {
      return {
        query: async (text: string, params?: unknown[]) => {
          log.push(`client: ${text}${params ? ` ${JSON.stringify(params)}` : ''}`);
          if (text === 'fail') throw new Error('the statement failed');
          return { rows: [] };
        },
        release: () => log.push('released'),
      };
    }
    async end() {
      log.push('ended');
    }
  }
  return { log, pools, Pool };
});
vi.mock('pg', () => ({ default: { Pool: pg.Pool } }));

afterEach(() => {
  pg.log.length = 0;
  pg.pools.length = 0;
  vi.unstubAllEnvs();
});

describe('connectPg', () => {
  test('refuses to start without an address', async () => {
    await expect(connectPg('')).rejects.toThrow('DATABASE_URL is not set.');
  });

  test('keeps few connections, and checks the server certificate in full', async () => {
    await connectPg('postgres://u:p@db.example.test/app?sslmode=require');
    expect(pg.pools[0]!.options).toEqual({ connectionString: 'postgres://u:p@db.example.test/app?sslmode=verify-full', max: 2 });
  });

  test('a query goes straight to the pool, and close ends it', async () => {
    const db = await connectPg('postgres://localhost/app');
    expect(await db.query('select 1', [1])).toEqual({ rows: [{ text: 'select 1' }] });
    await db.close();
    expect(pg.log).toEqual(['pool: select 1 [1]', 'ended']);
  });

  test('a transaction runs on one client, between begin and commit, and gives the client back', async () => {
    const db = await connectPg('postgres://localhost/app');
    const out = await db.transaction(async (tx) => {
      await tx.query('insert one', ['a']);
      await tx.query('insert two');
      return 'done';
    });
    expect(out).toBe('done');
    expect(pg.log).toEqual(['client: begin', 'client: insert one ["a"]', 'client: insert two', 'client: commit', 'released']);
  });

  test('a failed transaction is rolled back, the client given back, and the error passed on', async () => {
    const db = await connectPg('postgres://localhost/app');
    await expect(db.transaction(async (tx) => tx.query('fail'))).rejects.toThrow('the statement failed');
    expect(pg.log).toEqual(['client: begin', 'client: fail', 'client: rollback', 'released']);
  });
});

describe('connectMemory', () => {
  test('with a folder, the data is kept there, and the folder above it is made if missing', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grounded-pglite-'));
    const dataDir = path.join(root, 'nested', 'pg');
    const db = await connectMemory(dataDir);
    await db.query('create table kept (n int)');
    await db.query('insert into kept values (7)');
    await db.close();
    expect(fs.existsSync(dataDir)).toBe(true);
    const again = await connectMemory(dataDir);
    expect((await again.query<{ n: number }>('select n from kept')).rows).toEqual([{ n: 7 }]);
    await again.close();
  });

  test('a transaction commits as a unit, or not at all', async () => {
    const db = await connectMemory();
    await db.query('create table t (n int)');
    await db.transaction(async (tx) => {
      await tx.query('insert into t values ($1)', [1]);
      await tx.query('insert into t values ($1)', [2]);
    });
    await expect(db.transaction(async (tx) => {
      await tx.query('insert into t values ($1)', [3]);
      await tx.query('select nope from nowhere');
    })).rejects.toThrow();
    expect((await db.query<{ n: number }>('select n from t order by n')).rows.map((r) => r.n)).toEqual([1, 2]);
    await db.close();
  });
});

describe('connectForScripts', () => {
  test('with DATABASE_URL, a real server, named by its host', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://u:p@db.example.test:5433/app');
    const { connectForScripts } = await import('../engine/db');
    const { db, where } = await connectForScripts();
    expect(where).toBe('db.example.test:5433');
    expect(pg.pools).toHaveLength(1);
    await db.close();
  });

  test('without it, a local folder in the working folder, made if missing', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grounded-local-'));
    const before = process.cwd();
    vi.stubEnv('DATABASE_URL', '');
    process.chdir(root);
    try {
      vi.resetModules();
      const fresh = await import('../engine/db');
      expect(fresh.LOCAL_DATA).toBe(path.join(fs.realpathSync(root), '.data', 'pg'));
      const { db, where } = await fresh.connectForScripts();
      expect(where).toBe('.data/pg (local, no server)');
      await db.close();
      expect(fs.existsSync(path.join(root, '.data', 'pg'))).toBe(true);
    } finally {
      process.chdir(before);
    }
  });
});

describe('small helpers', () => {
  test('a vector is written as pgvector reads it, with anything not a number as zero', () => {
    expect(toVector([0.5, -1, 2])).toBe('[0.5,-1,2]');
    expect(toVector(new Float32Array([1, 2]))).toBe('[1,2]');
    expect(toVector([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 3])).toBe('[0,0,0,3]');
    expect(toVector([])).toBe('[]');
  });

  test('statements end at a semicolon at the end of a line, and the last needs none', () => {
    expect(splitStatements('select 1;\nselect 2')).toEqual(['select 1', 'select 2']);
    expect(splitStatements("select 'a;b' as x;\n")).toEqual(["select 'a;b' as x"]);
    expect(splitStatements('   -- an indented comment\nselect 1;   \n\n;\n')).toEqual(['select 1']);
    expect(splitStatements('')).toEqual([]);
  });
});
