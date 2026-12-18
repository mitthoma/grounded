import { d as defineEventHandler, c as createError, s as setResponseHeader } from '../../nitro/nitro.mjs';
import { u as useDatabase, N as NO_DATABASE } from '../../_/engine.mjs';
import 'unhead/server';
import '../../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'node:http';
import 'node:https';
import 'node:events';
import 'node:buffer';
import 'node:fs';
import 'node:path';
import 'node:crypto';

const sources_get = defineEventHandler(async (event) => {
  const db = await useDatabase();
  if (!db) throw createError({ statusCode: 503, statusMessage: NO_DATABASE });
  const rows = await db.query(
    `select s.id, s.title, s.publisher, s.url, s.license, s.fetched_at, count(p.id)::int as passages, count(p.embedding)::int as embedded
     from sources s left join passages p on p.source_id = s.id group by s.id order by s.id`
  );
  setResponseHeader(event, "cache-control", "public, max-age=60");
  setResponseHeader(event, "cdn-cache-control", "public, max-age=300, stale-while-revalidate=300");
  return {
    sources: rows.rows.map((r) => ({ id: r.id, title: r.title, publisher: r.publisher, url: r.url, license: r.license, fetchedAt: new Date(r.fetched_at).toISOString(), passages: r.passages })),
    passages: rows.rows.reduce((n, r) => n + r.passages, 0),
    embedded: rows.rows.reduce((n, r) => n + r.embedded, 0)
  };
});

export { sources_get as default };
//# sourceMappingURL=sources.get.mjs.map
