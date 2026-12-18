// What the server routes share: one database connection and the two models.

import { connectMemory, connectPg, LOCAL_DATA, migrate, type Database } from '../../engine/db';
import { localModel } from '../../engine/embed';
import { localReranker } from '../../engine/rerank';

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
