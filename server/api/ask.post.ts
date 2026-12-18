// POST /api/ask  { "question": "..." }
//
// Answers as a stream of events: what the search found, each sentence with
// the passage it was copied from, then the result of the check.

import { ask, MAX_QUESTION } from '../../engine/ask';
import { answerEvents, sse } from '../../engine/stream';
import { limiter } from '../utils/limiter';

const questions = limiter(20, 60_000);

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  setResponseHeader(event, 'x-content-type-options', 'nosniff');

  const who = getRequestIP(event, { xForwardedFor: true }) ?? 'unknown';
  if (!questions.allow(who)) throw createError({ statusCode: 429, statusMessage: 'Too many questions. Wait a minute.' });

  const body = await readBody<{ question?: unknown }>(event).catch(() => null);
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question) throw createError({ statusCode: 400, statusMessage: 'Send a question.' });
  if (question.length > MAX_QUESTION) throw createError({ statusCode: 400, statusMessage: `A question may be at most ${MAX_QUESTION} characters.` });

  const db = await useDatabase();
  if (!db) throw createError({ statusCode: 503, statusMessage: NO_DATABASE });

  setResponseHeader(event, 'content-type', 'text/event-stream; charset=utf-8');
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const out = await ask(db, question, models);
        for (const frame of answerEvents(out.answer, out.check, out.hits)) controller.enqueue(encoder.encode(frame));
      } catch (err) {
        console.error(err);
        // The reason stays in the log. A caller is told only that it failed.
        controller.enqueue(encoder.encode(sse('failed', { message: 'Something went wrong on this end.' })));
      } finally {
        controller.close();
      }
    },
  });
});
