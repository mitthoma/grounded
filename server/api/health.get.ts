// GET /api/health: whether the database answers, and has something in it.

import { useLoadedDatabase } from '../utils/engine';

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  // Reaching the database and finding it filled is the check. An error from it still answers 500.
  await useLoadedDatabase();
  return { ok: true };
});
