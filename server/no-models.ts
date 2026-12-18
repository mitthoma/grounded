// Stands in for the model runtime, and for the in-process database that only
// `nuxt dev` uses, in a deployment that carries neither.
//
// A plain production build swaps this file in for the runtime. The engine's
// attempt to load a model then fails cleanly, and the search runs on words
// alone and says so. `npm run build:function` keeps the real runtime and
// packs the models in with it. See nuxt.config.ts.

/** The real runtime says here where its downloaded models are. This one has none. */
export const env: { cacheDir: string | null } = { cacheDir: null };

const missing = (..._args: unknown[]): Promise<never> => Promise.reject(new Error('The models are not part of this deployment.'));

export const pipeline = missing;
export const AutoTokenizer = { from_pretrained: missing };
export const AutoModelForSequenceClassification = { from_pretrained: missing };

// The in-process Postgres. A deployed build always talks to a real server.
// Typed loosely so the code that calls the real thing still type-checks against this stand-in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const PGlite = { create: missing as (...args: unknown[]) => Promise<any> };
export const vector = {};
