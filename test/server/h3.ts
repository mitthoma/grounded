// Runs the server's routes the way Nitro does, on a real HTTP server, without
// building the app: the names Nitro puts in scope are set from h3 itself.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as h3 from 'h3';

Object.assign(globalThis, {
  defineEventHandler: h3.defineEventHandler,
  setResponseHeader: h3.setResponseHeader,
  getRequestIP: h3.getRequestIP,
  readBody: h3.readBody,
  getQuery: h3.getQuery,
  createError: h3.createError,
});

export interface Served {
  url: string;
  close(): Promise<void>;
}

/**
 * Loads every route fresh, so each server starts with its own connection and
 * its own allowance of questions, and listens on a free port.
 */
export async function serve(): Promise<Served> {
  const { models } = await import('../../server/utils/engine');
  Object.assign(globalThis, { models });
  const router = h3.createRouter();
  router.post('/api/ask', (await import('../../server/api/ask.post')).default);
  router.get('/api/answer', (await import('../../server/api/answer.get')).default);
  router.get('/api/health', (await import('../../server/api/health.get')).default);
  router.get('/api/models', (await import('../../server/api/models.get')).default);
  router.get('/api/sources', (await import('../../server/api/sources.get')).default);
  const app = h3.createApp();
  app.use(router);
  const server = createServer(h3.toNodeListener(app));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
