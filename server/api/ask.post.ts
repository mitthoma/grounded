// POST /api/ask  { "question": "..." }
//
// Answers as a stream of events: what the search found, each sentence with
// the passage it was copied from, then the result of the check.

import { ask } from '../../engine/ask';
import { answerEvents, sse } from '../../engine/stream';
import { FAILED, models, startAnswer, takeQuestion, useLoadedDatabase } from '../utils/engine';

export default defineEventHandler(async (event) => {
  const who = startAnswer(event);
  const body = await readBody<{ question?: unknown }>(event).catch(() => null);
  const question = takeQuestion(who, body?.question);
  const db = await useLoadedDatabase();

  setResponseHeader(event, 'content-type', 'text/event-stream; charset=utf-8');
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const out = await ask(db, question, models);
        for (const frame of answerEvents(out.answer, out.check, out.hits)) controller.enqueue(encoder.encode(frame));
      } catch (err) {
        console.error(err);
        controller.enqueue(encoder.encode(sse('failed', { message: FAILED })));
      } finally {
        controller.close();
      }
    },
  });
});
