// A small per-address limit on questions. It lives in memory, so it is per
// copy of the function and resets when one restarts. That is enough to stop
// one browser tab in a loop. It is not a defence against anyone determined:
// that belongs in the host's firewall.

export interface Limiter {
  /** True if this caller may go ahead now. */
  allow(key: string, now?: number): boolean;
}

export function limiter(max: number, windowMs: number, maxKeys = 5000): Limiter {
  const seen = new Map<string, number[]>();
  return {
    allow(key, now = Date.now()) {
      const recent = (seen.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= max) {
        seen.set(key, recent);
        return false;
      }
      recent.push(now);
      seen.delete(key);
      seen.set(key, recent);
      // Oldest callers are forgotten first, so the map cannot grow without end.
      if (seen.size > maxKeys) seen.delete(seen.keys().next().value!);
      return true;
    },
  };
}
