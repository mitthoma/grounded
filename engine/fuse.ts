// Reciprocal rank fusion: a way to merge two ranked lists that do not share a
// scale. Word matching scores in one unit and meaning in another, so only the
// positions are used. Each list gives an item 1 / (K + its position), and the
// sums are compared. K damps the head of each list so one first place cannot
// outvote two good second places.

export const K = 60;

export interface Fused<Id> {
  id: Id;
  score: number;
  /** Position in each list, from 1. Null where the list did not include it. */
  ranks: Array<number | null>;
}

export function fuse<Id>(lists: Id[][], k: number = K): Fused<Id>[] {
  const byId = new Map<Id, Fused<Id>>();
  lists.forEach((list, which) => {
    list.forEach((id, i) => {
      const item = byId.get(id) ?? { id, score: 0, ranks: lists.map(() => null) };
      // An id listed twice in one list counts where it first appears.
      if (item.ranks[which] === null) {
        item.ranks[which] = i + 1;
        item.score += 1 / (k + i + 1);
      }
      byId.set(id, item);
    });
  });
  return [...byId.values()].sort((a, b) => b.score - a.score || firstSeen(a) - firstSeen(b));
}

const firstSeen = (f: Fused<unknown>) => Math.min(...f.ranks.map((r) => r ?? Infinity));
