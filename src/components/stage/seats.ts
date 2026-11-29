/**
 * Which chair does each guest sit in? Pure and stable: a guest keeps their chair from one view to the next, so the room
 * never reshuffles under the host's eyes. New parties take the lowest free block (nearest the stage), kept together.
 */
import { TABLE_SIZE } from "./geometry";

export interface PartyInput {
  guestId: string;
  seats: number;
  vip: boolean;
  decidedAt: number | null;
  /** Roster position: the last tie-break, as in the engine. */
  idx: number;
}
/** guestId to the chair indexes the party holds. Slot 0 is the guest, 1.. are their plus-ones. */
export type Placement = Map<string, number[]>;

export function comparePlacementOrder(a: PartyInput, b: PartyInput): number {
  if (a.vip !== b.vip) return a.vip ? -1 : 1;
  const da = a.decidedAt ?? Number.POSITIVE_INFINITY;
  const db = b.decidedAt ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da < db ? -1 : 1;
  return a.idx - b.idx;
}

function findBlock(free: boolean[], n: number, size: number): number[] {
  const cap = free.length;
  // 1) a run of n chairs inside one table
  for (let t = 0; t * size < cap; t++) {
    const lo = t * size;
    const hi = Math.min(cap, lo + size);
    for (let s = lo; s + n <= hi; s++) {
      let ok = true;
      for (let k = 0; k < n && ok; k++) ok = free[s + k];
      if (ok) return Array.from({ length: n }, (_, k) => s + k);
    }
  }
  // 2) any contiguous run
  for (let s = 0; s + n <= cap; s++) {
    let ok = true;
    for (let k = 0; k < n && ok; k++) ok = free[s + k];
    if (ok) return Array.from({ length: n }, (_, k) => s + k);
  }
  // 3) the first n free chairs wherever they are
  const out: number[] = [];
  for (let i = 0; i < cap && out.length < n; i++) if (free[i]) out.push(i);
  return out;
}

export function assignSeats(prev: Placement | null, parties: PartyInput[], capacity: number, tableSize = TABLE_SIZE): Placement {
  const cap = Math.max(0, Math.floor(capacity));
  const free = new Array<boolean>(cap).fill(true);
  const out: Placement = new Map();
  const todo: PartyInput[] = [];
  for (const p of parties) {
    const keep = prev?.get(p.guestId);
    if (keep && keep.length === p.seats && keep.every((i) => i >= 0 && i < cap && free[i])) {
      for (const i of keep) free[i] = false;
      out.set(p.guestId, keep);
    } else todo.push(p);
  }
  todo.sort(comparePlacementOrder);
  for (const p of todo) {
    const chairs = findBlock(free, Math.max(0, p.seats), tableSize);
    for (const i of chairs) free[i] = false;
    if (chairs.length) out.set(p.guestId, chairs);
  }
  return out;
}

export interface Owner {
  guestId: string;
  /** 0 = the guest themself, 1.. = their plus-ones. */
  slot: number;
}

export function ownersOf(placement: Placement): Map<number, Owner> {
  const m = new Map<number, Owner>();
  for (const [guestId, chairs] of placement) chairs.forEach((c, slot) => m.set(c, { guestId, slot }));
  return m;
}

/** The lowest free chairs, up to `count`: where a silent VIP's seat is being held. */
export function heldChairs(owners: Map<number, Owner>, capacity: number, count: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < capacity && out.length < count; i++) if (!owners.has(i)) out.push(i);
  return out;
}

/** "Only seated" view: occupied chairs packed together in chair order. Returns chair index to packed position. */
export function packedPositions(owners: Map<number, Owner>): Map<number, number> {
  const idx = Array.from(owners.keys()).sort((a, b) => a - b);
  return new Map(idx.map((chair, pos) => [chair, pos]));
}
