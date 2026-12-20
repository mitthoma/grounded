import { describe, expect, test } from 'vitest';
import { chunk } from '../engine/chunk';
import { fuse } from '../engine/fuse';
import { sentences } from '../engine/sentences';
import { cosine, coverage, stem, words } from '../engine/words';
import { TRACKER } from './helpers';

describe('chunk', () => {
  test('every passage is an exact slice of the source, under the headings above it', () => {
    const passages = chunk(TRACKER);
    expect(passages).toHaveLength(3);
    for (const p of passages) expect(TRACKER.slice(p.start, p.end)).toBe(p.body);
    expect(passages.map((p) => p.position)).toEqual(passages.map((_, i) => i));
    expect(passages[0]).toMatchObject({ heading: 'The tracker', body: 'The tracker asks a fixed list of public websites one question a day.' });
    // Two short paragraphs under one heading travel together.
    expect(passages[1].heading).toBe('The tracker > How a host is checked');
    expect(passages[1].body).toContain('counted as post-quantum');
    expect(passages[1].body).toContain('counted as classical');
    expect(passages.at(-1)!.heading).toBe('The tracker > What it costs');
  });

  test('a passage never crosses a heading, and headings are not part of any body', () => {
    for (const p of chunk(TRACKER)) expect(p.body).not.toMatch(/^#/m);
    const two = chunk('# A\n\none\n\n# B\n\ntwo');
    expect(two.map((p) => [p.heading, p.body])).toEqual([['A', 'one'], ['B', 'two']]);
  });

  test('a deeper heading replaces the ones at its level and below', () => {
    const out = chunk('# A\n\n## B\n\n### C\n\ndeep\n\n## D\n\nback up');
    expect(out.map((p) => p.heading)).toEqual(['A > B > C', 'A > D']);
  });

  test('short blocks under one heading are joined up to the limit, and a long block is cut at a sentence end', () => {
    const para = 'This sentence is here to take up room in the passage. ';
    const long = `# T\n\n${para.repeat(30).trim()}\n\nshort tail`;
    const out = chunk(long, { maxChars: 300 });
    expect(out.length).toBeGreaterThan(4);
    for (const p of out) {
      expect(p.body.length).toBeLessThanOrEqual(300);
      expect(long.slice(p.start, p.end)).toBe(p.body);
    }
    expect(out.slice(0, -1).every((p) => p.body.endsWith('.'))).toBe(true);
    expect(chunk('# T\n\none\n\ntwo\n\nthree', { maxChars: 300 })).toHaveLength(1);
  });

  test('a fenced code block stays in one piece, and a "#" inside it is not a heading', () => {
    const text = '# Run\n\n```bash\n# not a heading\nnpm test\n\nnpm run build\n```\n\nafter';
    const out = chunk(text);
    expect(out).toHaveLength(1);
    expect(out[0].heading).toBe('Run');
    expect(out[0].body).toContain('# not a heading');
    expect(out[0].body).toContain('npm run build');
  });

  test('text with no words gives no passages', () => {
    expect(chunk('')).toEqual([]);
    expect(chunk('\n\n   \n')).toEqual([]);
    expect(chunk('# Only a heading\n')).toEqual([]);
  });
});

describe('sentences', () => {
  test('each sentence is an exact slice of the passage', () => {
    const body = 'The scanner opens a connection that offers only hybrid groups. If the handshake completes, the host is counted as post-quantum.';
    const out = sentences(body);
    expect(out.map((s) => s.text)).toEqual(['The scanner opens a connection that offers only hybrid groups.', 'If the handshake completes, the host is counted as post-quantum.']);
    for (const s of out) expect(body.slice(s.start, s.end)).toBe(s.text);
  });

  test('an abbreviation, a version number or a decimal does not end a sentence', () => {
    const body = 'It works with TLS 1.3 groups, e.g. the hybrid one, and costs about 0.43 dollars per change. That is the whole method for now.';
    expect(sentences(body).map((s) => s.text)).toEqual(['It works with TLS 1.3 groups, e.g. the hybrid one, and costs about 0.43 dollars per change.', 'That is the whole method for now.']);
  });

  test('list items are sentences without their markers, and tables, code and rules are left out', () => {
    const body = [
      '- **Reads may be kept.** One minute by a browser and five by the CDN in front.',
      '1. The agent job cannot push anything to the repository.',
      '| Job | What it does |',
      '|---|---|',
      '```',
      'This line of code should never be quoted as a sentence.',
      '```',
      '    indented code is also not a sentence to quote here',
      '> A quoted line still counts as a sentence worth citing.',
    ].join('\n');
    const out = sentences(body);
    expect(out.map((s) => s.text)).toEqual([
      'One minute by a browser and five by the CDN in front.',
      'The agent job cannot push anything to the repository.',
      'A quoted line still counts as a sentence worth citing.',
    ]);
    for (const s of out) expect(body.slice(s.start, s.end)).toBe(s.text);
  });

  test('fragments too short to say anything are dropped', () => {
    expect(sentences('Yes. No. https://example.com/a/b/c. 12,345.')).toEqual([]);
  });
});

describe('words', () => {
  test('stop words go, endings are cut, and hyphenated words count as their parts', () => {
    expect(words('How does the tracker decide a host is post-quantum?')).toEqual(['tracker', 'decide', 'host', 'post', 'quantum']);
    expect([stem('scans'), stem('scanned'), stem('scanning'), stem('queries'), stem('class'), stem('bus')]).toEqual(['scan', 'scann', 'scann', 'query', 'class', 'bus']);
  });

  test('coverage is the share of wanted words that were found', () => {
    expect(coverage(['a', 'b', 'c', 'd'], ['b', 'd', 'z'])).toBe(0.5);
    expect(coverage(['a', 'a'], ['a'])).toBe(1);
    expect(coverage([], ['a'])).toBe(0);
  });

  test('cosine is 1 for the same direction, 0 for unrelated, and 0 for an empty vector', () => {
    expect(cosine([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});

describe('fuse', () => {
  test('an item both lists rank well beats an item one list ranks first', () => {
    const out = fuse([['a', 'b', 'c'], ['b', 'd', 'a']]);
    expect(out.map((f) => f.id)).toEqual(['b', 'a', 'd', 'c']);
    expect(out[0].ranks).toEqual([2, 1]);
    expect(out.find((f) => f.id === 'd')!.ranks).toEqual([null, 2]);
    expect(out[0].score).toBeCloseTo(1 / 62 + 1 / 61);
  });

  test('one list alone keeps its order, a repeat counts once, and nothing in gives nothing out', () => {
    expect(fuse([['x', 'y', 'x', 'z'], []]).map((f) => f.id)).toEqual(['x', 'y', 'z']);
    expect(fuse([['x', 'x']])[0].score).toBeCloseTo(1 / 61);
    expect(fuse([[], []])).toEqual([]);
  });
});
