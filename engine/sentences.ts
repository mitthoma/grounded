// Finds the sentences in a passage, with where each one starts and ends.
//
// An answer is built from these, so only prose counts: a table row, a line of
// code or a bare link is not something to quote as a sentence.

export interface Sentence {
  start: number;
  end: number;
  text: string;
}

const ABBREVIATION = /(?:\b(?:e\.g|i\.e|etc|vs|no|fig|sec|approx|st|dr|mr|mrs|ms|inc|ltd|u\.s|a\.m|p\.m)|\b[A-Za-z])\.$/i;

export function sentences(body: string): Sentence[] {
  const out: Sentence[] = [];
  let fenced = false;
  let at = 0;
  for (const line of body.split('\n')) {
    const lineStart = at;
    at += line.length + 1;
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || /^\s*\|/.test(line) || /^\s*([-=*_]\s*){3,}$/.test(line) || /^( {4}|\t)/.test(line)) continue;
    // A list marker or a quote mark is not part of the sentence.
    const lead = /^\s*(?:[-*+]\s+|\d+[.)]\s+|>\s*)*/.exec(line)![0].length;
    const text = line.slice(lead);
    const base = lineStart + lead;
    const stop = /[.!?]["')\]*_]*(?=\s+\S|\s*$)/g;
    let from = 0;
    let m: RegExpExecArray | null;
    while ((m = stop.exec(text))) {
      const upTo = m.index + m[0].length;
      // "e.g." and "v1.2" are not the end of anything. Nor is a stop followed by a lower-case word.
      const next = text.slice(upTo).trimStart()[0];
      if (ABBREVIATION.test(text.slice(from, m.index + 1)) || (next && /[a-z]/.test(next))) continue;
      push(out, base + from, text.slice(from, upTo));
      from = upTo + (text.length - upTo - text.slice(upTo).trimStart().length);
    }
    if (from < text.length) push(out, base + from, text.slice(from));
  }
  return out;
}

function push(out: Sentence[], start: number, raw: string) {
  const text = raw.trimEnd();
  // Too short to say anything, or with no letters to speak of: a number, a link, a path.
  const prose = text.replace(/https?:\/\/\S+/g, '').replace(/`[^`]*`/g, '');
  if (text.length < 25 || (prose.match(/[A-Za-z]{2,}/g) ?? []).length < 4) return;
  out.push({ start, end: start + text.length, text });
}
