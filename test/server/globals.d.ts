// What Nitro puts in scope for files under server/ without an import. The
// route tests set the same names on globalThis from h3, so the routes run
// unchanged; this tells the type checker they are there.

import type * as h3 from 'h3';

declare global {
  const defineEventHandler: typeof h3.defineEventHandler;
  const setResponseHeader: typeof h3.setResponseHeader;
  const getRequestIP: typeof h3.getRequestIP;
  const readBody: typeof h3.readBody;
  const getQuery: typeof h3.getQuery;
  const createError: typeof h3.createError;
  const models: typeof import('../../server/utils/engine').models;
  interface ImportMeta {
    /** True under `nuxt dev`. */
    readonly dev?: boolean;
  }
}

export {};
