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

describe('chunk, at the edges', () => {
  test('a heading keeps only its words: closing hashes and emphasis marks go', () => {
    expect(chunk('## The **API** `v2` ##\n\nbody text').map((p) => p.heading)).toEqual(['The API v2']);
  });

  test('text before any heading has no heading', () => {
    expect(chunk('just a paragraph\n\n# Later\n\nmore')).toMatchObject([{ heading: '', body: 'just a paragraph' }, { heading: 'Later', body: 'more' }]);
  });

  test('a tilde fence holds together like a backtick fence', () => {
    const out = chunk('# T\n\n~~~\n# inside\n\nstill inside\n~~~');
    expect(out).toHaveLength(1);
    expect(out[0].body).toBe('~~~\n# inside\n\nstill inside\n~~~');
  });

  test('a fence that is never closed runs to the end of the text', () => {
    const text = '# T\n\n```\ncode\n\n# not a heading';
    expect(chunk(text)).toEqual([{ position: 0, heading: 'T', start: 5, end: text.length, body: '```\ncode\n\n# not a heading' }]);
  });

  test('a block with no sentence ends is cut at a space, and one with no spaces is cut where it must be', () => {
    const spaced = `# T\n\n${'word '.repeat(100).trim()}`;
    const byWords = chunk(spaced, { maxChars: 100 });
    for (const p of byWords) {
      expect(p.body.length).toBeLessThanOrEqual(100);
      expect(spaced.slice(p.start, p.end)).toBe(p.body);
      expect(p.body.startsWith('word')).toBe(true);
    }
    const solid = `# T\n\n${'x'.repeat(250)}`;
    const hard = chunk(solid, { maxChars: 100 });
    expect(hard.map((p) => p.body.length)).toEqual([100, 100, 50]);
    expect(hard.map((p) => p.body).join('')).toBe('x'.repeat(250));
  });

  test('blocks under different headings are never joined, however short', () => {
    expect(chunk('# A\n\none\n\n## B\n\ntwo\n\n# A\n\nthree')).toHaveLength(3);
  });

  test('a block that would take a passage over the limit starts a new one', () => {
    const out = chunk(`# T\n\n${'a'.repeat(60)}\n\n${'b'.repeat(60)}`, { maxChars: 100 });
    expect(out.map((p) => p.body)).toEqual(['a'.repeat(60), 'b'.repeat(60)]);
  });

  test('trailing spaces are not part of a passage', () => {
    const [p] = chunk('# T\n\nends with spaces   \n\n');
    expect(p.body).toBe('ends with spaces');
  });
});

describe('sentences, at the edges', () => {
  test('a horizontal rule, of any of its kinds, is not a sentence', () => {
    for (const rule of ['---', '***', '___', '- - -', '===']) expect(sentences(`${rule}\nThis line after the rule is a proper sentence.`).map((s) => s.text)).toEqual(['This line after the rule is a proper sentence.']);
  });

  test('a stop followed by a lower-case word does not end the sentence', () => {
    expect(sentences('The file is called main.ts and it holds the whole engine. Then it ends here, today, for good.').map((s) => s.text)).toEqual([
      'The file is called main.ts and it holds the whole engine.',
      'Then it ends here, today, for good.',
    ]);
  });

  test('a closing quote or bracket after the stop stays with the sentence', () => {
    const out = sentences('He wrote "the scan runs once a day." Then the scan ran again (at night!) And it was done once more.');
    expect(out.map((s) => s.text)).toEqual(['He wrote "the scan runs once a day."', 'Then the scan ran again (at night!)', 'And it was done once more.']);
  });

  test('a line with no stop at the end is still a sentence if it says enough', () => {
    expect(sentences('A line that never ends with a full stop but says enough').map((s) => s.text)).toEqual(['A line that never ends with a full stop but says enough']);
  });

  test('links and inline code do not count toward saying enough', () => {
    expect(sentences('See https://example.test/a/very/long/path/here and `npm run build --prod` ok.')).toEqual([]);
  });

  test('numbered items with a bracket, and quotes holding a list, lose their markers', () => {
    const body = '2) The second step runs after the first one has finished.\n> - A quoted list item is still a sentence to cite.';
    const out = sentences(body);
    expect(out.map((s) => s.text)).toEqual(['The second step runs after the first one has finished.', 'A quoted list item is still a sentence to cite.']);
    for (const s of out) expect(body.slice(s.start, s.end)).toBe(s.text);
  });

  test('tab-indented lines are code', () => {
    expect(sentences('\tthis indented line is code and not a sentence to quote')).toEqual([]);
  });

  test('an empty body has no sentences', () => {
    expect(sentences('')).toEqual([]);
  });
});

describe('words, at the edges', () => {
  test('each ending rule, and the lengths under which a word is left alone', () => {
    expect(stem('running')).toBe('runn');
    expect(stem('thing')).toBe('thing');
    expect(stem('bodies')).toBe('body');
    expect(stem('ties')).toBe('ti');
    expect(stem('saved')).toBe('sav');
    expect(stem('used')).toBe('used');
    expect(stem('boxes')).toBe('box');
    expect(stem('classes')).toBe('classe');
    expect(stem('is')).toBe('is');
    expect(stem('gas')).toBe('gas');
  });

  test('apostrophes split a word, one-letter pieces and numbers of one digit go, and upper case is folded', () => {
    expect(words("The SCANNER doesn't run on TLS 1.3 at 10am")).toEqual(['scanner', 'doesn', 'run', 'tls', '10am']);
    expect(words('')).toEqual([]);
    expect(words('the of and a')).toEqual([]);
  });

  test('repeats are kept', () => {
    expect(words('scan scans scanning')).toEqual(['scan', 'scan', 'scann']);
  });

  test('coverage takes any iterable, and cosine copes with vectors of different lengths', () => {
    expect(coverage(new Set(['a', 'b']), new Set(['b']))).toBe(0.5);
    expect(cosine([1, 1, 1], [1, 1])).toBeCloseTo(2 / Math.sqrt(6));
    expect(cosine([], [])).toBe(0);
    expect(cosine([1, 0], [-1, 0])).toBe(-1);
  });
});

describe('fuse, at the edges', () => {
  test('a smaller k gives the head of each list more weight', () => {
    expect(fuse([['a', 'b']], 0).map((f) => f.score)).toEqual([1, 1 / 2]);
  });

  test('equal scores keep the order the items were first seen in', () => {
    expect(fuse([['a', 'b'], ['b', 'a']]).map((f) => f.id)).toEqual(['a', 'b']);
    expect(fuse([['x'], ['y']]).map((f) => f.id)).toEqual(['x', 'y']);
  });

  test('any number of lists can be merged, and each reports a rank for every list', () => {
    const out = fuse([['a'], ['a'], ['b']]);
    expect(out[0]).toEqual({ id: 'a', score: 2 / 61, ranks: [1, 1, null] });
    expect(out[1]).toEqual({ id: 'b', score: 1 / 61, ranks: [null, null, 1] });
    expect(fuse([])).toEqual([]);
  });
});
