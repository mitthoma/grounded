// GET /api/health: whether the database answers.

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const db = await useDatabase();
  if (!db) throw createError({ statusCode: 503, statusMessage: NO_DATABASE });
  await db.query('select 1');
  return { ok: true };
});
