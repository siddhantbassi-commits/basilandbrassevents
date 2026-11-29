/**
 * The seating rule (A4), on its own. Also used by the browser what-if, so this file imports nothing but types.
 *
 * Priority: VIPs first, then by decidedAt ascending, then roster idx ascending.
 * Walk the priority list once. A party is seated only if it fits WHOLE in the capacity left at its turn; otherwise
 * it is waitlisted and the walk goes on (a later, smaller party may still fit). A party is never split.
 */

export interface Party { guestId: string; vip: boolean; seats: number; decidedAt: number; idx: number }

export interface Allocation {
  /** In walk (priority) order. */
  seated: { guestId: string; seats: number }[];
  /** In walk (priority) order, which is the waitlist queue order. */
  waitlisted: { guestId: string; seats: number }[];
  used: number;
}

function timeKey(t: number): number {
  return Number.isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
}

/** The comparator behind the walk order. Exported so tests can state the invariant against the same definition. */
export function comparePriority(a: Party, b: Party): number {
  if (a.vip !== b.vip) return a.vip ? -1 : 1;
  const ta = timeKey(a.decidedAt);
  const tb = timeKey(b.decidedAt);
  if (ta !== tb) return ta < tb ? -1 : 1;
  return a.idx - b.idx;
}

export function allocate(capacity: number, parties: Party[]): Allocation {
  const cap = Number.isFinite(capacity) ? Math.max(0, Math.floor(capacity)) : 0;
  const walk = parties
    .map((p) => ({ ...p, seats: Math.floor(p.seats) }))
    .filter((p) => Number.isFinite(p.seats) && p.seats >= 1)
    .sort(comparePriority);
  const seated: { guestId: string; seats: number }[] = [];
  const waitlisted: { guestId: string; seats: number }[] = [];
  let used = 0;
  for (const p of walk) {
    if (used + p.seats <= cap) {
      seated.push({ guestId: p.guestId, seats: p.seats });
      used += p.seats;
    } else {
      waitlisted.push({ guestId: p.guestId, seats: p.seats });
    }
  }
  return { seated, waitlisted, used };
}
