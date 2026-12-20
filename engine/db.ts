// The one place that talks to Postgres.
//
// Two things satisfy Db: a `pg` pool in production, and PGlite (Postgres
// compiled to run inside Node) in tests on a laptop. Both run the same SQL
// and the same pgvector extension. CI runs the tests against a real server.

import fs from 'node:fs';
import path from 'node:path';

export interface Db {
  query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}

/** Something that can run several statements as one unit. A `pg` pool and PGlite do this differently, so each adapter supplies it. */
export interface Database extends Db {
  transaction<T>(work: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** pgvector takes a vector as text: "[0.1,0.2,...]". */
export const toVector = (values: ArrayLike<number>): string => `[${Array.from(values, (v) => (Number.isFinite(v) ? v : 0)).join(',')}]`;

export async function connectPg(url: string): Promise<Database> {
  if (!url) throw new Error('DATABASE_URL is not set.');
  const { default: pg } = await import('pg');
  // A serverless function may run as many copies at once, so each keeps few connections.
  const pool = new pg.Pool({ connectionString: withFullVerification(url), max: 2 });
  return {
    query: (text, params) => pool.query(text, params as unknown[]) as never,
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await work({ query: (text, params) => client.query(text, params as unknown[]) as never });
        await client.query('commit');
        return out;
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/**
 * The driver reads sslmode=require, prefer and verify-ca as verify-full today:
 * the server's certificate and name are checked. Its next major version gives
 * them their weaker libpq meaning, and it warns about that on every cold start.
 * Saying verify-full outright keeps the check whichever version is installed.
 * An address that asks for libpq's meanings on purpose, or names no sslmode,
 * is left as it is.
 */
export function withFullVerification(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const mode = parsed.searchParams.get('sslmode');
  if (!mode || !['require', 'prefer', 'verify-ca'].includes(mode) || parsed.searchParams.get('uselibpqcompat') === 'true') return url;
  parsed.searchParams.set('sslmode', 'verify-full');
  return parsed.toString();
}

/**
 * Whether there is anything to quote. 'empty' when the tables have not been
 * made yet, which is every new deployment until its first refresh, or when
 * they hold no passages. Any other failure is thrown as it came: a database
 * that is down is not an empty one.
 */
export async function readiness(db: Db): Promise<'ready' | 'empty'> {
  try {
    const { rows } = await db.query<{ loaded: boolean }>('select exists (select 1 from passages) as loaded');
    return rows[0]?.loaded ? 'ready' : 'empty';
  } catch (err) {
    if (isMissingTable(err)) return 'empty';
    throw err;
  }
}

/** Postgres's code for "relation does not exist". Both drivers pass it through. */
const UNDEFINED_TABLE = '42P01';
const isMissingTable = (err: unknown): boolean => typeof err === 'object' && err !== null && (err as { code?: unknown }).code === UNDEFINED_TABLE;

/**
 * Postgres inside this process, with pgvector. With no folder it is thrown
 * away when the process ends, which is what tests want. With a folder it
 * keeps its data there, which lets the scripts and `npm run dev` work on a
 * laptop with no database server at all.
 */
export async function connectMemory(dataDir?: string): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { vector } = await import('@electric-sql/pglite-pgvector');
  if (dataDir) fs.mkdirSync(path.dirname(dataDir), { recursive: true });
  const lite = await PGlite.create({ dataDir, extensions: { vector } });
  return {
    query: (text, params) => lite.query(text, params as unknown[]) as never,
    transaction: (work) => lite.transaction((tx: Db) => work({ query: (text, params) => tx.query(text, params as unknown[]) as never })) as never,
    close: () => lite.close(),
  };
}

/** Where the scripts keep a local database when DATABASE_URL is not set. */
export const LOCAL_DATA = path.join(process.cwd(), '.data', 'pg');

/** A real server if DATABASE_URL names one, otherwise the local folder. For scripts, never for a deployed function. */
export async function connectForScripts(): Promise<{ db: Database; where: string }> {
  const url = process.env.DATABASE_URL;
  return url ? { db: await connectPg(url), where: new URL(url).host } : { db: await connectMemory(LOCAL_DATA), where: '.data/pg (local, no server)' };
}

export const MIGRATIONS_DIR = path.join(process.cwd(), 'db', 'migrations');

/**
 * Applies every migration file not yet recorded, in name order, each as one
 * unit. Returns the names it applied.
 */
export async function migrate(db: Database, dir: string = MIGRATIONS_DIR): Promise<string[]> {
  await db.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query<{ name: string }>('select name from schema_migrations')).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    const statements = splitStatements(fs.readFileSync(path.join(dir, file), 'utf8'));
    try {
      await db.transaction(async (tx) => {
        for (const statement of statements) await tx.query(statement);
        await tx.query('insert into schema_migrations (name) values ($1)', [file]);
      });
    } catch (err) {
      throw new Error(`Migration ${file} failed and was rolled back: ${(err as Error).message}`);
    }
    applied.push(file);
  }
  return applied;
}

/**
 * Splits a migration file into statements. Both drivers take one statement
 * per call when parameters are in play, so files are split on semicolons that
 * end a line. Comments are dropped. A semicolon inside a string would need
 * more than this, and no migration here has one.
 */
export function splitStatements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}
