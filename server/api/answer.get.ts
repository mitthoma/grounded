// GET /api/answer?question=...
//
// The same answer as POST /api/ask, as one JSON object instead of a stream,
// for scripts and agents: what the search found, why it declined or each
// sentence with the passage it was copied from, then the result of the check.

import { ask } from '../../engine/ask';
import { shape } from '../../engine/stream';
import { models, takeQuestion, useLoadedDatabase } from '../utils/engine';

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  setResponseHeader(event, 'x-content-type-options', 'nosniff');

  const who = getRequestIP(event, { xForwardedFor: true }) ?? 'unknown';
  const question = takeQuestion(who, getQuery(event).question);
  const db = await useLoadedDatabase();

  try {
    const out = await ask(db, question, models);
    return shape(out.answer, out.check, out.hits);
  } catch (err) {
    console.error(err);
    // The reason stays in the log. A caller is told only that it failed.
    throw createError({ statusCode: 500, statusMessage: 'Something went wrong on this end.' });
  }
});
