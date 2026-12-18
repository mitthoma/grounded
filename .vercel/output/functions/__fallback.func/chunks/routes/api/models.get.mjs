import { d as defineEventHandler, s as setResponseHeader } from '../../nitro/nitro.mjs';
import { m as models } from '../../_/engine.mjs';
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

const models_get = defineEventHandler(async (event) => {
  setResponseHeader(event, "cache-control", "no-store");
  const started = Date.now();
  const meaning = await models.embedder.embed(["ready"], "query").then(() => true, () => false);
  const reranking = await models.reranker.score("Is it ready?", ["It is ready."]).then(() => true, () => false);
  return {
    search: meaning ? "words-and-meaning" : "words-only",
    embedder: meaning ? models.embedder.name : null,
    reranker: reranking ? models.reranker.name : null,
    ms: Date.now() - started
  };
});

export { models_get as default };
//# sourceMappingURL=models.get.mjs.map
