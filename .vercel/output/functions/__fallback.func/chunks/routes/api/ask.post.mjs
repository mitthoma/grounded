import { d as defineEventHandler, s as setResponseHeader, g as getRequestIP, c as createError, r as readBody } from '../../nitro/nitro.mjs';
import { t as toVector, r as reorder, u as useDatabase, m as models, N as NO_DATABASE } from '../../_/engine.mjs';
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

const ABBREVIATION = /(?:\b(?:e\.g|i\.e|etc|vs|no|fig|sec|approx|st|dr|mr|mrs|ms|inc|ltd|u\.s|a\.m|p\.m)|\b[A-Za-z])\.$/i;
function sentences(body) {
  const out = [];
  let fenced = false;
  let at = 0;
  for (const line of body.split("\n")) {
    const lineStart = at;
    at += line.length + 1;
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || /^\s*\|/.test(line) || /^\s*([-=*_]\s*){3,}$/.test(line) || /^( {4}|\t)/.test(line)) continue;
    const lead = /^\s*(?:[-*+]\s+|\d+[.)]\s+|>\s*)*/.exec(line)[0].length;
    const text = line.slice(lead);
    const base = lineStart + lead;
    const stop = /[.!?]["')\]*_]*(?=\s+\S|\s*$)/g;
    let from = 0;
    let m;
    while (m = stop.exec(text)) {
      const upTo = m.index + m[0].length;
      const next = text.slice(upTo).trimStart()[0];
      if (ABBREVIATION.test(text.slice(from, m.index + 1)) || next && /[a-z]/.test(next)) continue;
      push(out, base + from, text.slice(from, upTo));
      from = upTo + (text.length - upTo - text.slice(upTo).trimStart().length);
    }
    if (from < text.length) push(out, base + from, text.slice(from));
  }
  return out;
}
function push(out, start, raw) {
  var _a;
  const text = raw.trimEnd();
  const prose = text.replace(/https?:\/\/\S+/g, "").replace(/`[^`]*`/g, "");
  if (text.length < 25 || ((_a = prose.match(/[A-Za-z]{2,}/g)) != null ? _a : []).length < 4) return;
  out.push({ start, end: start + text.length, text });
}

const STOP = new Set(
  "a an and are as at be been but by can could did do does for from had has have how i if in into is it its may might more most must no not of on or our shall should so some such than that the their them then there these they this those to was we were what when where which who whom why will with would you your".split(" ")
);
function stem(word) {
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("es") && !word.endsWith("ses")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}
function words(text) {
  var _a;
  return ((_a = text.toLowerCase().match(/[a-z0-9]+(?:[-'][a-z0-9]+)*/g)) != null ? _a : []).flatMap((w) => w.split(/[-']/)).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
}
function coverage(wanted, given) {
  const need = new Set(wanted);
  if (need.size === 0) return 0;
  const have = new Set(given);
  let found = 0;
  for (const w of need) if (have.has(w)) found += 1;
  return found / need.size;
}
function cosine(a, b) {
  var _a, _b;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = (_a = a[i]) != null ? _a : 0;
    const y = (_b = b[i]) != null ? _b : 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const LIMITS = {
  /** Decline if more than this share of the question's meaningful words appear nowhere in the sources. */
  maxUnfamiliar: 0.2,
  /** With meaning available: decline unless the closest passage is at least this similar to the question. */
  minSimilarity: 0.62,
  /** Words only: decline unless some passage contains this share of the question's meaningful words. */
  minCoverage: 0.4,
  /** A sentence is kept if it scores at least this share of the best sentence's score. */
  keepWithin: 0.8,
  maxSentences: 3,
  /** Sentences are taken from this many of the top passages. */
  passages: 3
};
const REFUSED = (question, retrieval, why, missing = []) => ({ question, refused: true, segments: [], citations: [], retrieval, declined: { why, missing } });
async function answer(question, hits, { embedder = null, questionEmbedding = null, unfamiliar = null, limits = {} } = {}) {
  var _a;
  const L = { ...LIMITS, ...limits };
  const asked = words(question);
  const withMeaning = Boolean(embedder && questionEmbedding);
  const retrieval = withMeaning ? "words-and-meaning" : "words-only";
  if (hits.length === 0 || asked.length === 0) return REFUSED(question, retrieval, "nothing-close");
  if (unfamiliar && unfamiliar.total > 0 && unfamiliar.missing.length / unfamiliar.total > L.maxUnfamiliar) return REFUSED(question, retrieval, "unfamiliar-words", ((_a = unfamiliar.asWritten) == null ? void 0 : _a.length) ? unfamiliar.asWritten : unfamiliar.missing);
  const close = withMeaning ? Math.max(...hits.map((h) => {
    var _a2;
    return (_a2 = h.similarity) != null ? _a2 : -1;
  })) >= L.minSimilarity : Math.max(...hits.map((h) => coverage(asked, words(`${h.heading} ${h.body}`)))) >= L.minCoverage;
  if (!close) return REFUSED(question, retrieval, "nothing-close");
  const candidates = hits.slice(0, L.passages).flatMap((hit, rank) => sentences(hit.body).map((s) => ({ hit, rank, s, said: words(s.text) })));
  if (candidates.length === 0) return REFUSED(question, retrieval, "nothing-to-quote");
  const vectors = withMeaning ? await embedder.embed(candidates.map((c) => c.s.text), "passage") : null;
  const scored = candidates.map((c, i) => {
    const lexical = coverage(asked, [...c.said, ...words(c.hit.heading)]);
    const meaning = vectors ? Math.max(0, cosine(questionEmbedding, vectors[i])) : null;
    const match = meaning === null ? lexical : 0.6 * meaning + 0.4 * lexical;
    return { ...c, score: match / (1 + 0.25 * c.rank) };
  });
  const best = Math.max(...scored.map((c) => c.score));
  if (!(best > 0)) return REFUSED(question, retrieval, "nothing-to-quote");
  const picked = [];
  for (const c of [...scored].sort((a, b) => b.score - a.score)) {
    if (picked.length >= L.maxSentences || c.score < best * L.keepWithin) break;
    if (picked.some((p) => coverage(c.said, p.said) > 0.8)) continue;
    picked.push(c);
  }
  picked.sort((a, b) => a.rank - b.rank || a.s.start - b.s.start);
  const citations = picked.map((c, i) => ({
    n: i + 1,
    passageId: c.hit.passageId,
    sourceId: c.hit.sourceId,
    title: c.hit.title,
    publisher: c.hit.publisher,
    url: c.hit.url,
    heading: c.hit.heading,
    start: c.hit.start + c.s.start,
    end: c.hit.start + c.s.end,
    quote: c.s.text
  }));
  return { question, refused: false, segments: citations.map((c) => ({ text: c.quote, citation: c.n })), citations, retrieval };
}

const MIN_SUPPORT = 0.85;
const flat = (text) => text.replace(/\s+/g, " ").trim();
function checkGrounded(answer, bodyOf) {
  if (answer.refused) return { verdicts: [], rate: null, grounded: answer.segments.length === 0 };
  const verdicts = answer.segments.map((segment, i) => {
    const cited = answer.citations.find((c) => c.n === segment.citation);
    const body = cited ? bodyOf(cited.passageId) : void 0;
    if (!cited || body === void 0) return { segment: i, verdict: "uncited", support: 0 };
    if (flat(body).includes(flat(segment.text))) return { segment: i, verdict: "quoted", support: 1 };
    const support = coverage(words(segment.text), words(body));
    return { segment: i, verdict: support >= MIN_SUPPORT ? "supported" : "unsupported", support };
  });
  const ok = verdicts.filter((v) => v.verdict === "quoted" || v.verdict === "supported").length;
  const rate = verdicts.length ? ok / verdicts.length : 0;
  return { verdicts, rate, grounded: verdicts.length > 0 && ok === verdicts.length };
}

const K = 60;
function fuse(lists, k = K) {
  const byId = /* @__PURE__ */ new Map();
  lists.forEach((list, which) => {
    list.forEach((id, i) => {
      var _a;
      const item = (_a = byId.get(id)) != null ? _a : { id, score: 0, ranks: lists.map(() => null) };
      if (item.ranks[which] === null) {
        item.ranks[which] = i + 1;
        item.score += 1 / (k + i + 1);
      }
      byId.set(id, item);
    });
  });
  return [...byId.values()].sort((a, b) => b.score - a.score || firstSeen(a) - firstSeen(b));
}
const firstSeen = (f) => Math.min(...f.ranks.map((r) => r != null ? r : Infinity));

async function search(db, question, { embedding = null, limit = 8, perList = 30 } = {}) {
  const byWords = await db.query(
    `with q as (select nullif(replace(plainto_tsquery('english', $1)::text, ' & ', ' | '), '')::tsquery as tsq)
     select p.id from passages p, q where q.tsq is not null and p.words @@ q.tsq
     order by ts_rank(p.words, q.tsq, 1) desc, p.id limit $2`,
    [question, perList]
  );
  const byMeaning = embedding ? await db.query(
    `select id, 1 - (embedding <=> $1::vector) as similarity from passages where embedding is not null order by embedding <=> $1::vector, id limit $2`,
    [toVector(embedding), perList]
  ) : { rows: [] };
  const fused = fuse([byWords.rows.map((r) => Number(r.id)), byMeaning.rows.map((r) => Number(r.id))]).slice(0, limit);
  if (fused.length === 0) return [];
  const similarity = new Map(byMeaning.rows.map((r) => [Number(r.id), Number(r.similarity)]));
  const rows = await db.query(
    `select p.id, p.source_id, p.heading, p.position, p.start_at, p.end_at, p.body, s.title, s.publisher, s.url, s.license
     from passages p join sources s on s.id = p.source_id where p.id = any($1::bigint[])`,
    [fused.map((f) => f.id)]
  );
  const byId = new Map(rows.rows.map((r) => [Number(r.id), r]));
  return fused.flatMap((f) => {
    var _a, _b, _c;
    const r = byId.get(f.id);
    if (!r) return [];
    return [{
      passageId: f.id,
      sourceId: String(r.source_id),
      title: String(r.title),
      publisher: String(r.publisher),
      url: String(r.url),
      license: String(r.license),
      heading: String(r.heading),
      position: Number(r.position),
      start: Number(r.start_at),
      end: Number(r.end_at),
      body: String(r.body),
      score: f.score,
      wordRank: (_a = f.ranks[0]) != null ? _a : null,
      meaningRank: embedding ? (_b = f.ranks[1]) != null ? _b : null : null,
      similarity: (_c = similarity.get(f.id)) != null ? _c : null
    }];
  });
}
async function unfamiliarWords(db, question) {
  var _a;
  const out = await db.query(
    `select q.word, exists (select 1 from passages p where p.words @@ quote_literal(q.word)::tsquery) as known
     from unnest(tsvector_to_array(to_tsvector('english', $1))) as q(word) order by q.word`,
    [question]
  );
  const missing = out.rows.filter((r) => !r.known).map((r) => r.word);
  if (missing.length === 0) return { missing, total: out.rows.length, asWritten: [] };
  const typed = [...new Set((_a = question.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu)) != null ? _a : [])];
  const forms = await db.query(
    `select t.word, tsvector_to_array(to_tsvector('english', t.word)) as lexemes from unnest($1::text[]) as t(word)`,
    [typed]
  );
  const gone = new Set(missing);
  const asWritten = forms.rows.filter((r) => r.lexemes.length > 0 && r.lexemes.every((l) => gone.has(l))).map((r) => r.word);
  return { missing, total: out.rows.length, asWritten };
}

const MAX_QUESTION = 400;
const CANDIDATES = 10;
const KEPT = 8;
async function ask(db, question, { embedder = null, reranker = null } = {}, limits) {
  const text = question.trim().slice(0, MAX_QUESTION);
  const embedding = embedder && text ? await embedder.embed([text], "query").then((v) => v[0]).catch(() => null) : null;
  let hits = text ? await search(db, text, { embedding, limit: CANDIDATES }) : [];
  let reranked = false;
  if (reranker && hits.length > 1) {
    const scores = await reranker.score(text, hits.map((h) => `${h.heading}
${h.body}`)).catch(() => null);
    if (scores) {
      hits = reorder(hits, scores);
      reranked = true;
    }
  }
  hits = hits.slice(0, KEPT);
  const unfamiliar = text ? await unfamiliarWords(db, text) : null;
  const built = await answer(text, hits, { embedder: embedding ? embedder : null, questionEmbedding: embedding, unfamiliar, limits });
  const bodies = new Map(hits.map((h) => [h.passageId, h.body]));
  return { hits, answer: built, check: checkGrounded(built, (id) => bodies.get(id)), stages: { meaning: Boolean(embedding), reranked } };
}

const sse = (event, data) => `event: ${event}
data: ${JSON.stringify(data)}

`;
function* answerEvents(answer, check, hits) {
  var _a, _b, _c;
  yield sse("search", {
    retrieval: answer.retrieval,
    passages: hits.map((h) => ({ sourceId: h.sourceId, title: h.title, heading: h.heading, wordRank: h.wordRank, meaningRank: h.meaningRank, similarity: h.similarity === null ? null : Math.round(h.similarity * 1e3) / 1e3 }))
  });
  if (answer.refused) {
    yield sse("declined", (_a = answer.declined) != null ? _a : { why: "nothing-close", missing: [] });
  } else {
    for (const [i, segment] of answer.segments.entries()) {
      const citation = answer.citations.find((c) => c.n === segment.citation);
      yield sse("sentence", { text: segment.text, citation, context: around(citation, hits), verdict: (_c = (_b = check.verdicts[i]) == null ? void 0 : _b.verdict) != null ? _c : "uncited" });
    }
  }
  yield sse("done", { refused: answer.refused, grounded: check.grounded, rate: check.rate, sentences: answer.segments.length });
}
const CONTEXT = 280;
function around(citation, hits) {
  const hit = hits.find((h) => h.passageId === citation.passageId);
  if (!hit) return { before: "", after: "" };
  const before = hit.body.slice(0, Math.max(0, citation.start - hit.start));
  const after = hit.body.slice(Math.max(0, citation.end - hit.start));
  return {
    before: before.length > CONTEXT ? `\u2026${before.slice(-CONTEXT).replace(/^\S*\s/, "")}` : before,
    after: after.length > CONTEXT ? `${after.slice(0, CONTEXT).replace(/\s\S*$/, "")}\u2026` : after
  };
}

function limiter(max, windowMs, maxKeys = 5e3) {
  const seen = /* @__PURE__ */ new Map();
  return {
    allow(key, now = Date.now()) {
      var _a;
      const recent = ((_a = seen.get(key)) != null ? _a : []).filter((t) => now - t < windowMs);
      if (recent.length >= max) {
        seen.set(key, recent);
        return false;
      }
      recent.push(now);
      seen.delete(key);
      seen.set(key, recent);
      if (seen.size > maxKeys) seen.delete(seen.keys().next().value);
      return true;
    }
  };
}

const questions = limiter(20, 6e4);
const ask_post = defineEventHandler(async (event) => {
  var _a;
  setResponseHeader(event, "cache-control", "no-store");
  setResponseHeader(event, "x-content-type-options", "nosniff");
  const who = (_a = getRequestIP(event, { xForwardedFor: true })) != null ? _a : "unknown";
  if (!questions.allow(who)) throw createError({ statusCode: 429, statusMessage: "Too many questions. Wait a minute." });
  const body = await readBody(event).catch(() => null);
  const question = typeof (body == null ? void 0 : body.question) === "string" ? body.question.trim() : "";
  if (!question) throw createError({ statusCode: 400, statusMessage: "Send a question." });
  if (question.length > MAX_QUESTION) throw createError({ statusCode: 400, statusMessage: `A question may be at most ${MAX_QUESTION} characters.` });
  const db = await useDatabase();
  if (!db) throw createError({ statusCode: 503, statusMessage: NO_DATABASE });
  setResponseHeader(event, "content-type", "text/event-stream; charset=utf-8");
  const encoder = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      try {
        const out = await ask(db, question, models);
        for (const frame of answerEvents(out.answer, out.check, out.hits)) controller.enqueue(encoder.encode(frame));
      } catch (err) {
        console.error(err);
        controller.enqueue(encoder.encode(sse("failed", { message: "Something went wrong on this end." })));
      } finally {
        controller.close();
      }
    }
  });
});

export { ask_post as default };
//# sourceMappingURL=ask.post.mjs.map
