// GET /api/models: whether this deployment searches by meaning as well as by
// words. It loads both models to find out, so the page calls it on arrival
// and the first question does not pay for the loading.

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const started = Date.now();
  const meaning = await models.embedder.embed(['ready'], 'query').then(() => true, () => false);
  const reranking = await models.reranker.score('Is it ready?', ['It is ready.']).then(() => true, () => false);
  return {
    search: meaning ? 'words-and-meaning' : 'words-only',
    embedder: meaning ? models.embedder.name : null,
    reranker: reranking ? models.reranker.name : null,
    ms: Date.now() - started,
  };
});
