// GET /api/answer?question=...
//
// The same answer as POST /api/ask, as one JSON object instead of a stream,
// for scripts and agents: what the search found, why it declined or each
// sentence with the passage it was copied from, then the result of the check.

import { ask } from '../../engine/ask';
import { shape } from '../../engine/stream';
import { FAILED, models, startAnswer, takeQuestion, useLoadedDatabase } from '../utils/engine';

export default defineEventHandler(async (event) => {
  const who = startAnswer(event);
  const question = takeQuestion(who, getQuery(event).question);
  const db = await useLoadedDatabase();

  try {
    const out = await ask(db, question, models);
    return shape(out.answer, out.check, out.hits);
  } catch (err) {
    console.error(err);
    throw createError({ statusCode: 500, statusMessage: FAILED });
  }
});
