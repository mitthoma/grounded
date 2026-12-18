// Turning text into the words that carry its meaning, the same way everywhere.

const STOP = new Set(
  'a an and are as at be been but by can could did do does for from had has have how i if in into is it its may might more most must no not of on or our shall should so some such than that the their them then there these they this those to was we were what when where which who whom why will with would you your'.split(' '),
);

/** Cuts the endings that make one word look like two: scans, scanned, scanning. Crude on purpose, and applied to both sides of every comparison. */
export function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('es') && !word.endsWith('ses')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** The meaningful words of a text: lower case, no stop words, endings cut. Repeats are kept. */
export function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+(?:[-'][a-z0-9]+)*/g) ?? [])
    .flatMap((w) => w.split(/[-']/))
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}

/** How much of `wanted` appears in `given`, from 0 to 1. Each wanted word counts once. */
export function coverage(wanted: Iterable<string>, given: Iterable<string>): number {
  const need = new Set(wanted);
  if (need.size === 0) return 0;
  const have = new Set(given);
  let found = 0;
  for (const w of need) if (have.has(w)) found += 1;
  return found / need.size;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
