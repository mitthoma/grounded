// Cuts a document into passages.
//
// A passage is what gets searched and what gets quoted, so two rules hold:
// it never crosses a heading, and its body is an exact slice of the source
// text. The second rule is what lets a citation point at characters, not at
// "somewhere in this file".

export interface Passage {
  position: number;
  /** The headings above the passage, outermost first, joined with " > ". */
  heading: string;
  start: number;
  end: number;
  body: string;
}

export interface ChunkOptions {
  /** A passage stops growing once the next block would take it past this many characters. */
  maxChars?: number;
}

interface Block {
  start: number;
  end: number;
  heading: string;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

/** Blocks are runs of non-blank lines. A fenced code block is one block whatever is inside it. */
function blocks(text: string): Block[] {
  const out: Block[] = [];
  const trail: string[] = [];
  let open: { start: number } | null = null;
  let fenced = false;
  let at = 0;
  const close = (end: number) => {
    if (open) out.push({ start: open.start, end, heading: trail.filter(Boolean).join(' > ') });
    open = null;
  };
  for (const line of text.split('\n')) {
    const lineEnd = at + line.length;
    const heading = !fenced && HEADING.exec(line);
    if (heading) {
      close(at - 1);
      const [, hashes = '#', title = ''] = heading;
      trail.length = hashes.length;
      trail[hashes.length - 1] = title.replace(/[*_`]/g, '').trim();
    } else if (FENCE.test(line)) {
      if (!open) open = { start: at };
      fenced = !fenced;
    } else if (line.trim() === '' && !fenced) {
      close(at - 1);
    } else if (!open) {
      open = { start: at };
    }
    at = lineEnd + 1;
  }
  close(text.length);
  return out.filter((b) => text.slice(b.start, b.end).trim() !== '').map((b) => ({ ...b, end: b.start + text.slice(b.start, b.end).trimEnd().length }));
}

/** Splits one over-long block at sentence ends, falling back to a hard cut when a "sentence" is itself too long. */
function splitLong(text: string, block: Block, maxChars: number): Block[] {
  const out: Block[] = [];
  let start = block.start;
  while (block.end - start > maxChars) {
    const window = text.slice(start, start + maxChars);
    const stops = [...window.matchAll(/[.!?]["')\]]*\s+/g)];
    const last = stops.at(-1) ?? null;
    const cut = last && last.index! > maxChars * 0.4 ? last.index! + last[0].length : (window.lastIndexOf(' ') > maxChars * 0.4 ? window.lastIndexOf(' ') + 1 : maxChars);
    out.push({ start, end: start + window.slice(0, cut).trimEnd().length, heading: block.heading });
    start += cut;
  }
  if (text.slice(start, block.end).trim()) out.push({ start, end: block.end, heading: block.heading });
  return out;
}

export function chunk(text: string, { maxChars = 900 }: ChunkOptions = {}): Passage[] {
  const pieces = blocks(text).flatMap((b) => (b.end - b.start > maxChars ? splitLong(text, b, maxChars) : [b]));
  const passages: Passage[] = [];
  let current: Block | null = null;
  const flush = () => {
    if (current) passages.push({ position: passages.length, heading: current.heading, start: current.start, end: current.end, body: text.slice(current.start, current.end) });
    current = null;
  };
  for (const piece of pieces) {
    if (current && current.heading === piece.heading && piece.end - current.start <= maxChars) {
      current.end = piece.end;
    } else {
      flush();
      current = { ...piece };
    }
  }
  flush();
  return passages;
}
