/** Pure helpers for the caterer brief: the table plan and the place cards. No React, no I/O. */
import type { DietaryItem, GuestRow } from "@/lib/types";

export interface Party {
  guestId: string;
  name: string;
  seats: number;
  vip: boolean;
  dietary: DietaryItem[];
}

export interface PlanTable {
  number: number;
  capacity: number;
  used: number;
  parties: Party[];
}

/** Seated parties only (ATTENDING with seats). */
export function seatedParties(rows: GuestRow[]): Party[] {
  return rows
    .filter((r) => r.status === "ATTENDING" && r.seats > 0)
    .map((r) => ({ guestId: r.guestId, name: r.name, seats: r.seats, vip: r.vip, dietary: r.dietary }));
}

/**
 * A simple, honest table plan.
 *  - A party is never split: a guest and their plus-ones always share a table.
 *  - VIP parties are placed first, so they take the lowest-numbered tables (table 1 is the one nearest the stage).
 *  - Within VIPs, and within everyone else, bigger parties go first (first-fit decreasing) so tables fill well.
 *  - A party larger than the table size gets a table of its own, sized to fit.
 */
export function planTables(parties: Party[], tableSize = 8): PlanTable[] {
  const size = Math.max(2, Math.floor(tableSize));
  const order = [...parties].sort((a, b) => Number(b.vip) - Number(a.vip) || b.seats - a.seats || a.name.localeCompare(b.name) || a.guestId.localeCompare(b.guestId));
  const tables: PlanTable[] = [];
  for (const p of order) {
    let t = tables.find((x) => x.capacity === size && x.used + p.seats <= x.capacity);
    if (!t) {
      t = { number: tables.length + 1, capacity: Math.max(size, p.seats), used: 0, parties: [] };
      tables.push(t);
    }
    t.parties.push(p);
    t.used += p.seats;
  }
  return tables;
}

export interface PlaceCard {
  key: string;
  name: string;
  /** "Guest of Neha Joshi" for a plus-one, else null. */
  guestOf: string | null;
  table: number;
  vip: boolean;
  diet: string;
}

export const dietaryWords = (items: DietaryItem[]): string =>
  items.map((d) => `${d.label === "other" && d.note ? d.note : d.label}${d.count > 1 ? ` x${d.count}` : ""}`).join(", ");

/** One card per seat: the guest's card carries the party's dietary needs; plus-one cards say whose guest they are. */
export function placeCards(tables: PlanTable[]): PlaceCard[] {
  const cards: PlaceCard[] = [];
  for (const t of tables) {
    for (const p of t.parties) {
      cards.push({ key: `${p.guestId}-0`, name: p.name, guestOf: null, table: t.number, vip: p.vip, diet: dietaryWords(p.dietary) });
      for (let i = 1; i < p.seats; i++) {
        cards.push({ key: `${p.guestId}-${i}`, name: p.seats === 2 ? "Plus one" : `Plus one (${i} of ${p.seats - 1})`, guestOf: p.name, table: t.number, vip: false, diet: "" });
      }
    }
  }
  return cards;
}
