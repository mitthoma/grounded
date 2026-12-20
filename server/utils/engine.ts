// What the server routes share: one database connection and the two models.

import { MAX_QUESTION } from '../../engine/ask';
import { connectMemory, connectPg, LOCAL_DATA, migrate, readiness, type Database } from '../../engine/db';
import { localModel } from '../../engine/embed';
import { localReranker } from '../../engine/rerank';
import { limiter } from './limiter';

let database: Promise<Database> | undefined;

/**
 * The database, or null if this deployment has none attached. With no
 * DATABASE_URL, `nuxt dev` uses the local folder the scripts write to, so the
 * app runs on a laptop with no server. A deployed build never does that.
 */
export async function useDatabase(): Promise<Database | null> {
  const url = process.env.DATABASE_URL;
  if (url) {
    database ??= connectPg(url);
  } else if (import.meta.dev) {
    database ??= connectMemory(LOCAL_DATA).then(async (db) => {
      await migrate(db);
      return db;
    });
  } else {
    return null;
  }
  return database.catch((err) => {
    database = undefined; // so the next request tries again
    throw err;
  });
}

export const models = { embedder: localModel(), reranker: localReranker() };

export const NO_DATABASE = 'No database is connected to this deployment yet.';
export const EMPTY_DATABASE = 'The database is connected but nothing has been loaded yet.';

/**
 * The database, if one is connected and has something in it. Otherwise a 503
 * that says which of the two it is. Any other database error is not caught
 * here, so it still answers 500.
 */
export async function useLoadedDatabase(): Promise<Database> {
  const db = await useDatabase();
  if (!db) throw createError({ statusCode: 503, statusMessage: NO_DATABASE });
  if ((await readiness(db)) === 'empty') throw createError({ statusCode: 503, statusMessage: EMPTY_DATABASE });
  return db;
}

/** What a caller is told when answering a question fails. The reason stays in the log. */
export const FAILED = 'Something went wrong on this end.';

/**
 * What every route that answers a question does first: its answer is never
 * cached and never sniffed as another type. Returns the caller's address,
 * which is what the limit on questions counts.
 */
export function startAnswer(event: Parameters<typeof getRequestIP>[0]): string {
  setResponseHeader(event, 'cache-control', 'no-store');
  setResponseHeader(event, 'x-content-type-options', 'nosniff');
  return getRequestIP(event, { xForwardedFor: true }) ?? 'unknown';
}

/** Shared by every route that answers a question, so asking two ways does not double the allowance. */
const questions = limiter(20, 60_000);

/**
 * The checks every route that answers a question makes, in this order: the
 * per-address limit, then the question itself. Returns the question, trimmed.
 */
export function takeQuestion(who: string, raw: unknown): string {
  if (!questions.allow(who)) throw createError({ statusCode: 429, statusMessage: 'Too many questions. Wait a minute.' });
  const question = typeof raw === 'string' ? raw.trim() : '';
  if (!question) throw createError({ statusCode: 400, statusMessage: 'Send a question.' });
  if (question.length > MAX_QUESTION) throw createError({ statusCode: 400, statusMessage: `A question may be at most ${MAX_QUESTION} characters.` });
  return question;
}
