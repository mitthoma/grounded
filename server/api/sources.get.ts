// GET /api/sources: what can be quoted, who published it, and when it was last fetched.

export default defineEventHandler(async (event) => {
  const db = await useDatabase();
  if (!db) throw createError({ statusCode: 503, statusMessage: NO_DATABASE });
  const rows = await db.query<{ id: string; title: string; publisher: string; url: string; license: string; fetched_at: Date; passages: number; embedded: number }>(
    `select s.id, s.title, s.publisher, s.url, s.license, s.fetched_at, count(p.id)::int as passages, count(p.embedding)::int as embedded
     from sources s left join passages p on p.source_id = s.id group by s.id order by s.id`,
  );
  // The list changes when the sources are fetched again, which is not often.
  setResponseHeader(event, 'cache-control', 'public, max-age=60');
  setResponseHeader(event, 'cdn-cache-control', 'public, max-age=300, stale-while-revalidate=300');
  return {
    sources: rows.rows.map((r) => ({ id: r.id, title: r.title, publisher: r.publisher, url: r.url, license: r.license, fetchedAt: new Date(r.fetched_at).toISOString(), passages: r.passages })),
    passages: rows.rows.reduce((n, r) => n + r.passages, 0),
    embedded: rows.rows.reduce((n, r) => n + r.embedded, 0),
  };
});
