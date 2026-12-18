import { d as defineEventHandler, s as setResponseHeader, c as createError } from '../../nitro/nitro.mjs';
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

const health_get = defineEventHandler(async (event) => {
  setResponseHeader(event, "cache-control", "no-store");
  const db = await useDatabase();
  if (!db) throw createError({ statusCode: 503, statusMessage: NO_DATABASE });
  await db.query("select 1");
  return { ok: true };
});

export { health_get as default };
//# sourceMappingURL=health.get.mjs.map
