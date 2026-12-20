import { afterEach, describe, expect, test, vi } from 'vitest';
import { limiter } from '../server/utils/limiter';

describe('limiter', () => {
  test('allows up to the limit inside the window, then refuses until the window moves on', () => {
    const l = limiter(3, 1000);
    expect([l.allow('a', 0), l.allow('a', 10), l.allow('a', 20), l.allow('a', 30)]).toEqual([true, true, true, false]);
    expect(l.allow('a', 999)).toBe(false);
    expect(l.allow('a', 1001)).toBe(true); // the first one has aged out
    expect(l.allow('a', 1002)).toBe(false);
  });

  test('each caller is counted alone', () => {
    const l = limiter(1, 1000);
    expect(l.allow('a', 0)).toBe(true);
    expect(l.allow('b', 0)).toBe(true);
    expect(l.allow('a', 1)).toBe(false);
  });

  test('a refused call does not extend the wait', () => {
    const l = limiter(1, 1000);
    l.allow('a', 0);
    for (let t = 100; t < 1000; t += 100) expect(l.allow('a', t)).toBe(false);
    expect(l.allow('a', 1000)).toBe(true);
  });

  test('the oldest callers are forgotten once there are too many to remember', () => {
    const l = limiter(1, 1000, 2);
    l.allow('a', 0);
    l.allow('b', 1);
    l.allow('c', 2); // pushes "a" out
    expect(l.allow('a', 3)).toBe(true);
    expect(l.allow('c', 4)).toBe(false);
  });
});

describe('limiter, on the clock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('with no time given, it uses the current time', () => {
    vi.useFakeTimers({ now: 0 });
    const l = limiter(1, 1000);
    expect(l.allow('a')).toBe(true);
    expect(l.allow('a')).toBe(false);
    vi.setSystemTime(1000);
    expect(l.allow('a')).toBe(true);
  });

  test('a caller who comes back is remembered as recent, so is not the first forgotten', () => {
    const l = limiter(2, 1000, 2);
    l.allow('a', 0);
    l.allow('b', 1);
    l.allow('a', 2); // "a" is now the most recent
    l.allow('c', 3); // so "b" is forgotten, not "a"
    expect(l.allow('a', 4)).toBe(false);
    expect(l.allow('b', 5)).toBe(true);
  });

  test('a limit of zero refuses everyone', () => {
    expect(limiter(0, 1000).allow('a', 0)).toBe(false);
  });
});
