// Stands in for the model runtime, and for the in-process database that only
// `nuxt dev` uses, in a deployment that carries neither.
//
// The runtime and its models are several hundred megabytes, more than a
// serverless function may hold. A production build swaps this file in, the
// engine's attempt to load a model fails cleanly, and the search runs on
// words alone and says so. Set GROUNDED_MODELS=local at build time to keep
// the real runtime, for a server with room for it.

const missing = (..._args: unknown[]): Promise<never> => Promise.reject(new Error('The models are not part of this deployment.'));

export const pipeline = missing;
export const AutoTokenizer = { from_pretrained: missing };
export const AutoModelForSequenceClassification = { from_pretrained: missing };

// The in-process Postgres. A deployed build always talks to a real server.
// Typed loosely so the code that calls the real thing still type-checks against this stand-in.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const PGlite = { create: missing as (...args: unknown[]) => Promise<any> };
export const vector = {};
