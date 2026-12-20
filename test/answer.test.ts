import { describe, expect, test } from 'vitest';
import { answer, LIMITS, type Answer } from '../engine/answer';
import { wordHashing } from '../engine/embed';
import { judge, mistake, summarize, table, type Gold, type Row } from '../engine/eval';
import { checkGrounded, MIN_SUPPORT } from '../engine/ground';
import { answerEvents, around, shape, sse } from '../engine/stream';
import type { Hit } from '../engine/store';

const hit = (passageId: number, body: string, extra: Partial<Hit> = {}): Hit => ({
  passageId, sourceId: 'tracker/README.md', title: 'The tracker', publisher: 'mitthoma', url: 'https://example.test/tracker', license: 'MIT',
  heading: 'How a host is checked', position: passageId, start: 100 * passageId, end: 100 * passageId + body.length, body,
  score: 1 / (60 + passageId), wordRank: passageId, meaningRank: null, similarity: null, ...extra,
});

const CHECKED = 'The scanner opens a TLS 1.3 connection that offers only a hybrid post-quantum key exchange group. If the handshake completes, the host is counted as post-quantum.';
const COST = 'Nothing is charged for the daily scan. The scan runs on a free scheduled job once a day.';

describe('answer', () => {
  test('every sentence is a word-for-word quote, tied to where it sits in the source', async () => {
    const hits = [hit(1, CHECKED), hit(2, COST, { heading: 'What it costs' })];
    const out = await answer('How is a host counted as post-quantum?', hits);
    expect(out.refused).toBe(false);
    expect(out.retrieval).toBe('words-only');
    expect(out.segments.length).toBeGreaterThan(0);
    for (const segment of out.segments) {
      const cited = out.citations.find((c) => c.n === segment.citation)!;
      const from = hits.find((h) => h.passageId === cited.passageId)!;
      expect(segment.text).toBe(cited.quote);
      expect(from.body.slice(cited.start - from.start, cited.end - from.start)).toBe(segment.text);
    }
    expect(out.segments.map((s) => s.text)).toContain('If the handshake completes, the host is counted as post-quantum.');
    expect(out.segments.map((s) => s.text).join(' ')).not.toContain('free scheduled job');
  });

  test('declines when no passage shares enough of the question, and says that was why', async () => {
    const out = await answer('What is the capital of France and who governs it today?', [hit(1, CHECKED), hit(2, COST)]);
    expect(out).toMatchObject({ refused: true, segments: [], citations: [], declined: { why: 'nothing-close', missing: [] } });
  });

  test('declines when the question uses words the sources never use, however close a passage looks', async () => {
    const hits = [hit(1, CHECKED, { similarity: 0.95 })];
    const embedder = wordHashing();
    const [e] = await embedder.embed(['x'], 'query');
    const asked = 'How many employees count a host as post-quantum?';
    const out = await answer(asked, hits, { embedder, questionEmbedding: e, unfamiliar: { missing: ['employe'], total: 4 } });
    expect(out).toMatchObject({ refused: true, declined: { why: 'unfamiliar-words', missing: ['employe'] } });
    // One unfamiliar word in five is within the limit. One in four is not.
    expect((await answer(asked, hits, { embedder, questionEmbedding: e, unfamiliar: { missing: ['employe'], total: 5 } })).refused).toBe(false);
    expect((await answer(asked, hits, { embedder, questionEmbedding: e, unfamiliar: { missing: [], total: 0 } })).refused).toBe(false);
  });

  test('declines with nothing to search, and for a question with no meaningful words', async () => {
    expect((await answer('How is a host checked?', [])).refused).toBe(true);
    expect((await answer('what is it?', [hit(1, CHECKED)])).refused).toBe(true);
  });

  test('declines when the passages hold nothing quotable, such as a table', async () => {
    const out = await answer('host checked post-quantum', [hit(1, '| host | checked | post-quantum |\n|---|---|---|\n| a.example | yes | yes |')]);
    expect(out).toMatchObject({ refused: true, declined: { why: 'nothing-to-quote' } });
  });

  test('keeps at most the limit, drops a sentence that repeats another, and reads top to bottom', async () => {
    const repeated = 'The host is counted as post-quantum when the handshake completes. When the handshake completes the host is counted as post-quantum. A host that refuses every hybrid group is counted as classical, not post-quantum. A host is counted once per day in the post-quantum totals.';
    const out = await answer('When is a host counted as post-quantum?', [hit(1, repeated)], { limits: { keepWithin: 0.1 } });
    expect(out.segments.length).toBeLessThanOrEqual(LIMITS.maxSentences);
    expect(out.segments.filter((s) => /handshake completes/.test(s.text))).toHaveLength(1);
    const starts = out.citations.map((c) => c.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(out.citations.map((c) => c.n)).toEqual(out.citations.map((_, i) => i + 1));
  });

  test('with an embedder, meaning can carry a question that shares few words, and the answer says which search ran', async () => {
    const embedder = wordHashing();
    const [question] = await embedder.embed(['handshake completes hybrid group'], 'query');
    const out = await answer('handshake completes hybrid group', [hit(1, CHECKED, { similarity: 0.9, meaningRank: 1 })], { embedder, questionEmbedding: question });
    expect(out.refused).toBe(false);
    expect(out.retrieval).toBe('words-and-meaning');
    // Too far in meaning and too few shared words: declined, even with an embedder.
    const far = await answer('pasta recipes for a weeknight dinner', [hit(1, CHECKED, { similarity: 0.1 })], { embedder, questionEmbedding: question });
    expect(far.refused).toBe(true);
  });
});

describe('checkGrounded', () => {
  const base = (segments: Answer['segments'], citations: Partial<Answer['citations'][number]>[]): Answer => ({
    question: 'q', refused: false, retrieval: 'words-only', segments,
    citations: citations.map((c, i) => ({ n: i + 1, passageId: 1, sourceId: 's', title: 't', publisher: 'p', url: 'u', heading: 'h', start: 0, end: 1, quote: '', ...c })),
  });
  const bodies = (id: number) => (id === 1 ? CHECKED : undefined);

  test('a quote is quoted, even when the line breaks differ', () => {
    const out = checkGrounded(base([{ text: 'If the handshake completes,\n  the host is counted as post-quantum.', citation: 1 }], [{}]), bodies);
    expect(out).toEqual({ verdicts: [{ segment: 0, verdict: 'quoted', support: 1 }], rate: 1, grounded: true });
  });

  test('a reworded sentence is supported only if nearly all its words are in the passage', () => {
    const close = checkGrounded(base([{ text: 'The host is counted as post-quantum if the handshake completes.', citation: 1 }], [{}]), bodies);
    expect(close.verdicts[0].verdict).toBe('supported');
    expect(close.verdicts[0].support).toBeGreaterThanOrEqual(MIN_SUPPORT);
    const invented = checkGrounded(base([{ text: 'The host is counted as post-quantum and receives a gold certificate from the regulator.', citation: 1 }], [{}]), bodies);
    expect(invented.verdicts[0].verdict).toBe('unsupported');
    expect(invented.grounded).toBe(false);
  });

  test('a sentence with no citation, or one pointing at a passage that was not retrieved, is uncited', () => {
    expect(checkGrounded(base([{ text: 'Anything at all.', citation: 9 }], [{}]), bodies).verdicts[0].verdict).toBe('uncited');
    expect(checkGrounded(base([{ text: CHECKED, citation: 1 }], [{ passageId: 77 }]), bodies).verdicts[0].verdict).toBe('uncited');
  });

  test('one bad sentence makes the answer ungrounded, and the rate says how many held', () => {
    const out = checkGrounded(base([{ text: 'If the handshake completes, the host is counted as post-quantum.', citation: 1 }, { text: 'It also emails the site owner a warning.', citation: 2 }], [{}, {}]), bodies);
    expect(out.rate).toBe(0.5);
    expect(out.grounded).toBe(false);
  });

  test('an answer that declined claims nothing, so it has no rate', () => {
    expect(checkGrounded({ question: 'q', refused: true, retrieval: 'words-only', segments: [], citations: [] }, bodies)).toEqual({ verdicts: [], rate: null, grounded: true });
  });
});

describe('stream', () => {
  test('events come in a fixed order and each is one parseable frame', async () => {
    const hits = [hit(1, CHECKED, { similarity: 0.87654 })];
    const built = await answer('How is a host counted as post-quantum?', hits);
    const frames = [...answerEvents(built, checkGrounded(built, () => CHECKED), hits)];
    const names = frames.map((f) => /^event: (\w+)\n/.exec(f)![1]);
    expect(names[0]).toBe('search');
    expect(names.at(-1)).toBe('done');
    expect(names.slice(1, -1).every((n) => n === 'sentence')).toBe(true);
    for (const f of frames) {
      expect(f.endsWith('\n\n')).toBe(true);
      expect(() => JSON.parse(f.split('\ndata: ')[1])).not.toThrow();
    }
    const sentence = JSON.parse(frames[1].split('\ndata: ')[1]);
    expect(sentence).toMatchObject({ verdict: 'quoted', citation: { n: 1, sourceId: 'tracker/README.md' } });
    expect(JSON.parse(frames[0].split('\ndata: ')[1]).passages[0].similarity).toBe(0.877);
    expect(JSON.parse(frames.at(-1)!.split('\ndata: ')[1])).toEqual({ refused: false, grounded: true, rate: 1, sentences: built.segments.length });
  });

  test('each sentence comes with the text around it, cut at a word when the passage is long', async () => {
    const hits = [hit(1, CHECKED)];
    const built = await answer('How is a host counted as post-quantum?', hits);
    const frame = [...answerEvents(built, checkGrounded(built, () => CHECKED), hits)].find((f) => f.includes('If the handshake completes'))!;
    const { text, context } = JSON.parse(frame.split('\ndata: ')[1]);
    expect(`${context.before}${text}${context.after}`).toBe(CHECKED);

    const long = `${'Earlier words fill the passage up. '.repeat(20)}The quote sits here.${' Later words follow the quote on.'.repeat(20)}`;
    const at = long.indexOf('The quote sits here.');
    const cut = around({ passageId: 1, start: 100 + at, end: 100 + at + 20 }, [hit(1, long)]);
    expect(cut.before.startsWith('…')).toBe(true);
    expect(cut.after.endsWith('…')).toBe(true);
    expect(cut.before.length).toBeLessThanOrEqual(281);
    expect(long).toContain(`${cut.before.slice(1)}The quote sits here.${cut.after.slice(0, -1)}`);
    expect(around({ passageId: 99, start: 0, end: 1 }, [hit(1, long)])).toEqual({ before: '', after: '' });
  });

  test('a declined answer streams search, declined, done', async () => {
    const built = await answer('pasta recipes for dinner tonight', [hit(1, CHECKED)]);
    const frames = [...answerEvents(built, checkGrounded(built, () => CHECKED), [])];
    expect(frames.map((f) => /^event: (\w+)\n/.exec(f)![1])).toEqual(['search', 'declined', 'done']);
    expect(JSON.parse(frames[1].split('\ndata: ')[1])).toEqual({ why: 'nothing-close', missing: [] });
  });

  test('a line break inside the data cannot start a new frame', () => {
    expect(sse('sentence', { text: 'one\n\nevent: done' })).toBe('event: sentence\ndata: {"text":"one\\n\\nevent: done"}\n\n');
  });
});

describe('one answer as one object', () => {
  const data = (frame: string) => JSON.parse(frame.split('\ndata: ')[1]);

  test('an answered question carries its sentences with their quotes, the passages searched, and the check', async () => {
    const hits = [hit(1, CHECKED, { similarity: 0.87654 }), hit(2, COST)];
    const built = await answer('How is a host counted as post-quantum?', hits);
    const out = shape(built, checkGrounded(built, (id) => hits.find((h) => h.passageId === id)?.body), hits);
    expect(out.declined).toBeNull();
    expect(out.search.passages.map((p) => p.similarity)).toEqual([0.877, null]);
    expect(out.sentences.length).toBeGreaterThan(0);
    for (const sentence of out.sentences) {
      expect(sentence.verdict).toBe('quoted');
      expect(sentence.citation.quote).toBe(sentence.text);
      expect(hits.find((h) => h.passageId === sentence.citation.passageId)!.body).toContain(sentence.text);
    }
    expect(out.check).toEqual({ refused: false, grounded: true, rate: 1, sentences: out.sentences.length });
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  test('a declined question says why, with no sentences', async () => {
    const built = await answer('pasta recipes for dinner tonight', [hit(1, CHECKED)]);
    const out = shape(built, checkGrounded(built, () => CHECKED), []);
    expect(out.declined).toEqual({ why: 'nothing-close', missing: [] });
    expect(out.sentences).toEqual([]);
    expect(out.check).toEqual({ refused: true, grounded: true, rate: null, sentences: 0 });
  });

  test('the stream sends the same parts, in order, so both routes give the same answer', async () => {
    for (const [question, hits] of [['How is a host counted as post-quantum?', [hit(1, CHECKED)]], ['pasta recipes for dinner tonight', [hit(1, CHECKED)]]] as const) {
      const built = await answer(question, [...hits]);
      const check = checkGrounded(built, () => CHECKED);
      const out = shape(built, check, [...hits]);
      const frames = [...answerEvents(built, check, [...hits])].map(data);
      expect(frames[0]).toEqual(out.search);
      expect(frames.at(-1)).toEqual(out.check);
      expect(frames.slice(1, -1)).toEqual(out.declined ? [out.declined] : out.sentences);
    }
  });
});

describe('eval', () => {
  const gold: Gold = { id: 'q1', question: 'How is a host checked?', answerable: true, expect: [{ source: 'tracker/README.md', heading: 'how a host is checked' }] };
  const right = { sourceId: 'tracker/README.md', heading: 'The tracker > How a host is checked' };
  const wrong = { sourceId: 'platform/README.md', heading: 'The API' };

  test('a question is judged by where the right passage came, and by what was cited', () => {
    expect(judge(gold, { hits: [wrong, right], refused: false, citations: [right, wrong], groundedRate: 1 })).toEqual({ id: 'q1', answerable: true, firstRelevant: 2, refused: false, citations: 2, relevantCitations: 1, groundedRate: 1 });
    expect(judge(gold, { hits: [wrong], refused: true, citations: [], groundedRate: null }).firstRelevant).toBeNull();
    // The right file but the wrong section is not the right passage.
    expect(judge(gold, { hits: [{ sourceId: 'tracker/README.md', heading: 'The tracker > What it costs' }], refused: true, citations: [], groundedRate: null }).firstRelevant).toBeNull();
    // With no section named, the file is enough.
    expect(judge({ ...gold, expect: [{ source: 'tracker/README.md' }] }, { hits: [{ sourceId: 'tracker/README.md', heading: 'anything' }], refused: true, citations: [], groundedRate: null }).firstRelevant).toBe(1);
  });

  test('the summary keeps answerable and unanswerable questions apart', () => {
    const rows = [
      judge(gold, { hits: [right], refused: false, citations: [right, right], groundedRate: 1 }),
      judge({ ...gold, id: 'q2' }, { hits: [wrong, wrong, right], refused: false, citations: [wrong], groundedRate: 0 }),
      judge({ ...gold, id: 'q3' }, { hits: [wrong], refused: true, citations: [], groundedRate: null }),
      judge({ id: 'n1', question: 'Capital of France?', answerable: false }, { hits: [wrong], refused: true, citations: [], groundedRate: null }),
      judge({ id: 'n2', question: 'Best pasta?', answerable: false }, { hits: [wrong], refused: false, citations: [wrong], groundedRate: 1 }),
    ];
    const s = summarize(rows);
    expect(s).toMatchObject({ questions: 5, answerable: 3, unanswerable: 2, answered: 2 / 3, declinedWhenItShould: 0.5 });
    expect(s.recallAt1).toBeCloseTo(1 / 3);
    expect(s.recallAt5).toBeCloseTo(2 / 3);
    expect(s.meanReciprocalRank).toBeCloseTo((1 + 1 / 3 + 0) / 3);
    expect(s.citationPrecision).toBeCloseTo(2 / 3);
    // Four sentences in all: two grounded, one not, and one grounded in an answer that should not have been given.
    expect(s.grounded).toBeCloseTo(3 / 4);
    expect(table(s)).toContain('Declined, when it should         50%');
  });

  test('each way a question can go wrong is named, and a right one is not', () => {
    const row: Row = { id: 'q1', answerable: true, firstRelevant: 1, refused: false, citations: 1, relevantCitations: 1, groundedRate: 1 };
    expect(mistake(row)).toBeNull();
    expect(mistake({ ...row, refused: true, firstRelevant: null })).toBe('declined a question it could answer');
    expect(mistake({ ...row, firstRelevant: null })).toBe('right passage not in the top five');
    expect(mistake({ ...row, firstRelevant: 6 })).toBe('right passage not in the top five');
    expect(mistake({ ...row, firstRelevant: 5 })).toBeNull();
    expect(mistake({ ...row, relevantCitations: 0 })).toBe('answered from the wrong place');
    const unanswerable: Row = { ...row, answerable: false, firstRelevant: null, relevantCitations: 0 };
    expect(mistake({ ...unanswerable, refused: true, citations: 0 })).toBeNull();
    expect(mistake(unanswerable)).toBe('answered a question it should have declined');
  });

  test('with nothing to count, a figure is missing, not zero', () => {
    const s = summarize([]);
    expect(s).toMatchObject({ questions: 0, recallAt1: null, meanReciprocalRank: null, citationPrecision: null, grounded: null, declinedWhenItShould: null });
    expect(table(s)).toContain('n/a');
  });
});

describe('answer, at the edges', () => {
  test('the words the asker typed are given back when known, and the stems otherwise', async () => {
    const hits = [hit(1, CHECKED)];
    expect((await answer('How many employees?', hits, { unfamiliar: { missing: ['mani', 'employe'], total: 2, asWritten: ['many', 'employees'] } })).declined).toEqual({ why: 'unfamiliar-words', missing: ['many', 'employees'] });
    expect((await answer('How many employees?', hits, { unfamiliar: { missing: ['mani', 'employe'], total: 2, asWritten: [] } })).declined).toEqual({ why: 'unfamiliar-words', missing: ['mani', 'employe'] });
  });

  test('every limit can be set per call', async () => {
    const two = `${CHECKED} A host that is counted as post-quantum stays counted until the next scan.`;
    const one = await answer('When is a host counted as post-quantum?', [hit(1, two)], { limits: { maxSentences: 1, keepWithin: 0 } });
    expect(one.segments).toHaveLength(1);
    // A stricter bar for words: nothing in the passage covers every word asked.
    expect((await answer('How is a host counted as post-quantum by the regulator?', [hit(1, CHECKED)], { limits: { minCoverage: 1 } })).declined?.why).toBe('nothing-close');
    // Sentences are only taken from the first passage when told so, and that one is about something else.
    const hits = [hit(1, COST, { heading: 'What it costs' }), hit(2, CHECKED)];
    expect((await answer('How is a host counted as post-quantum?', hits, { limits: { passages: 1 } })).declined?.why).toBe('nothing-to-quote');
    expect((await answer('How is a host counted as post-quantum?', hits)).citations.map((c) => c.passageId)).toEqual([2]);
  });

  test('with meaning available, the closest passage must be close enough, whatever the words say', async () => {
    const embedder = wordHashing();
    const [q] = await embedder.embed(['How is a host counted as post-quantum?'], 'query');
    const hits = [hit(1, CHECKED, { similarity: LIMITS.minSimilarity - 0.01 })];
    expect((await answer('How is a host counted as post-quantum?', hits, { embedder, questionEmbedding: q })).declined?.why).toBe('nothing-close');
    expect((await answer('How is a host counted as post-quantum?', [hit(1, CHECKED, { similarity: LIMITS.minSimilarity })], { embedder, questionEmbedding: q })).refused).toBe(false);
    // A passage with no similarity at all counts as far away.
    expect((await answer('How is a host counted as post-quantum?', [hit(1, CHECKED)], { embedder, questionEmbedding: q })).refused).toBe(true);
  });

  test('when no sentence shares a word or a meaning with the question, there is nothing to quote', async () => {
    // Opposite in meaning to every sentence, and sharing no words with any: the score is zero.
    const opposite = { name: 'opposite', embed: async (texts: string[]) => texts.map(() => new Float32Array([-1, 0])) };
    const out = await answer('zebra giraffe', [hit(1, CHECKED, { similarity: 0.99, heading: '' })], { embedder: opposite, questionEmbedding: [1, 0] });
    expect(out).toMatchObject({ refused: true, retrieval: 'words-and-meaning', declined: { why: 'nothing-to-quote', missing: [] } });
  });

  test('an embedder without a question embedding, or the reverse, searches by words', async () => {
    const embedder = wordHashing();
    expect((await answer('How is a host counted as post-quantum?', [hit(1, CHECKED)], { embedder })).retrieval).toBe('words-only');
    expect((await answer('How is a host counted as post-quantum?', [hit(1, CHECKED)], { questionEmbedding: [1, 0] })).retrieval).toBe('words-only');
  });

  test('a citation carries everything a reader needs to find the quote', async () => {
    const out = await answer('How is a host counted as post-quantum?', [hit(3, CHECKED)]);
    const quoted = 'If the handshake completes, the host is counted as post-quantum.';
    expect(out.citations).toContainEqual({ n: expect.any(Number), passageId: 3, sourceId: 'tracker/README.md', title: 'The tracker', publisher: 'mitthoma', url: 'https://example.test/tracker', heading: 'How a host is checked', start: 300 + CHECKED.indexOf(quoted), end: 300 + CHECKED.indexOf(quoted) + quoted.length, quote: quoted });
    expect(out.question).toBe('How is a host counted as post-quantum?');
  });
});

describe('checkGrounded, at the edges', () => {
  test('a declined answer that still carries sentences is not grounded', () => {
    const odd: Answer = { question: 'q', refused: true, retrieval: 'words-only', segments: [{ text: 'x', citation: 1 }], citations: [] };
    expect(checkGrounded(odd, () => CHECKED)).toEqual({ verdicts: [], rate: null, grounded: false });
  });

  test('an answer with no sentences claims nothing and so is not grounded', () => {
    expect(checkGrounded({ question: 'q', refused: false, retrieval: 'words-only', segments: [], citations: [] }, () => CHECKED)).toEqual({ verdicts: [], rate: 0, grounded: false });
  });

  test('the support figure is the share of the sentence\'s words found in the passage', () => {
    const answerOf = (text: string): Answer => ({ question: 'q', refused: false, retrieval: 'words-only', segments: [{ text, citation: 1 }], citations: [{ n: 1, passageId: 1, sourceId: 's', title: 't', publisher: 'p', url: 'u', heading: 'h', start: 0, end: 1, quote: text }] });
    const out = checkGrounded(answerOf('handshake completes zebra giraffe'), () => CHECKED);
    expect(out.verdicts[0]).toEqual({ segment: 0, verdict: 'unsupported', support: 0.5 });
  });
});

describe('shape, at the edges', () => {
  test('a declined answer with no reason given is reported as nothing close', () => {
    const declined: Answer = { question: 'q', refused: true, retrieval: 'words-only', segments: [], citations: [] };
    expect(shape(declined, checkGrounded(declined, () => undefined), []).declined).toEqual({ why: 'nothing-close', missing: [] });
  });

  test('a sentence the check has no verdict for is reported as uncited, and its place in the passage is still given', async () => {
    const hits = [hit(1, CHECKED)];
    const built = await answer('How is a host counted as post-quantum?', hits);
    const out = shape(built, { verdicts: [], rate: 0, grounded: false }, hits);
    expect(out.sentences.every((s) => s.verdict === 'uncited')).toBe(true);
    expect(out.sentences[0].context.before.length + out.sentences[0].text.length + out.sentences[0].context.after.length).toBe(CHECKED.length);
  });

  test('similarity is rounded to three places, and a passage with none stays null', () => {
    const built: Answer = { question: 'q', refused: true, retrieval: 'words-and-meaning', segments: [], citations: [] };
    const out = shape(built, checkGrounded(built, () => undefined), [hit(1, CHECKED, { similarity: 0.12345, meaningRank: 1 }), hit(2, COST, { similarity: -0.5 }), hit(3, COST)]);
    expect(out.search).toEqual({
      retrieval: 'words-and-meaning',
      passages: [
        { sourceId: 'tracker/README.md', title: 'The tracker', heading: 'How a host is checked', wordRank: 1, meaningRank: 1, similarity: 0.123 },
        { sourceId: 'tracker/README.md', title: 'The tracker', heading: 'How a host is checked', wordRank: 2, meaningRank: null, similarity: -0.5 },
        { sourceId: 'tracker/README.md', title: 'The tracker', heading: 'How a host is checked', wordRank: 3, meaningRank: null, similarity: null },
      ],
    });
  });

  test('around: a short passage is given whole either side, with no marks', () => {
    expect(around({ passageId: 1, start: 100, end: 110 }, [hit(1, 'abcdefghijKLMNOP')])).toEqual({ before: '', after: 'KLMNOP' });
    expect(around({ passageId: 1, start: 105, end: 116 }, [hit(1, 'abcdefghijKLMNOP')])).toEqual({ before: 'abcde', after: '' });
  });
});

describe('eval, at the edges', () => {
  test('an unanswerable question never has a relevant passage or citation, whatever was found', () => {
    const row = judge({ id: 'n', question: 'q', answerable: false, expect: [{ source: 'tracker/README.md' }] }, { hits: [{ sourceId: 'tracker/README.md', heading: 'x' }], refused: false, citations: [{ sourceId: 'tracker/README.md', heading: 'x' }], groundedRate: 1 });
    expect(row).toMatchObject({ firstRelevant: null, relevantCitations: 0, citations: 1 });
  });

  test('an answerable question with no expected place never finds one', () => {
    expect(judge({ id: 'a', question: 'q', answerable: true }, { hits: [{ sourceId: 's', heading: 'h' }], refused: false, citations: [], groundedRate: 1 }).firstRelevant).toBeNull();
  });

  test('any one of several expected places counts', () => {
    const gold: Gold = { id: 'g', question: 'q', answerable: true, expect: [{ source: 'a.md' }, { source: 'b.md', heading: 'API' }] };
    expect(judge(gold, { hits: [{ sourceId: 'c.md', heading: '' }, { sourceId: 'b.md', heading: 'The api' }], refused: false, citations: [], groundedRate: null }).firstRelevant).toBe(2);
  });

  test('the table prints every figure, the rank to two places', () => {
    const s = summarize([judge({ id: 'a', question: 'q', answerable: true, expect: [{ source: 's' }] }, { hits: [{ sourceId: 'x', heading: '' }, { sourceId: 's', heading: '' }], refused: false, citations: [{ sourceId: 's', heading: '' }], groundedRate: 1 })]);
    expect(table(s).split('\n')).toEqual([
      'Questions                        1 (1 answerable, 0 not)',
      'Right passage first              0%',
      'Right passage in top five        100%',
      'Mean reciprocal rank             0.50',
      'Answered, when it could          100%',
      'Citations pointing at the answer 100%',
      'Sentences that passed the check  100%',
      'Declined, when it should         n/a',
    ]);
  });

  test('an answer with no sentences does not count toward how many passed the check', () => {
    const rows = [
      judge({ id: 'a', question: 'q', answerable: true }, { hits: [], refused: false, citations: [], groundedRate: 0 }),
      judge({ id: 'b', question: 'q', answerable: true }, { hits: [], refused: false, citations: [{ sourceId: 's', heading: '' }], groundedRate: 1 }),
    ];
    expect(summarize(rows).grounded).toBe(1);
  });
});
