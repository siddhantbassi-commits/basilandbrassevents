/** Shared builders and fast-check arbitraries for the engine tests. Not a test file. */
import fc from "fast-check";
import type { DietaryItem, GuestEvent, GuestRecord, Intent, Reading, RunConfig } from "@/lib/types";
import { DIETARY_LABELS } from "@/lib/dietary";

export const MIN = 60_000;
export const T0 = 1_800_000_000_000;

export function makeRun(over: Partial<RunConfig> = {}): RunConfig {
  const windowMs = over.windowMs ?? 45 * MIN;
  const startedAt = over.startedAt ?? T0;
  return {
    runId: "run-1",
    shortCode: "abc123",
    eventId: "EV-01",
    eventName: "Annual Client Dinner",
    capacity: 10,
    hostEmail: "host@example.com",
    reminderGapMs: 15 * MIN,
    windowMs,
    startedAt,
    closesAt: startedAt + windowMs,
    mailMode: "sandbox",
    clockSpeed: 1,
    ...over,
  };
}

export function makeGuest(idx: number, vip = false, over: Partial<GuestRecord> = {}): GuestRecord {
  const id = `G${String(idx).padStart(3, "0")}`;
  return { idx, guestId: id, name: `Guest ${idx}`, email: `guest${idx}@example.com`, vip, ...over };
}

export function makeGuests(n: number, vips: number[] = []): GuestRecord[] {
  return Array.from({ length: n }, (_, i) => makeGuest(i + 1, vips.includes(i + 1)));
}

export function reading(over: Partial<Reading> = {}): Reading {
  return {
    intent: "COMING", extraSeats: 0, extraSeatsAmbiguous: false, dietary: [], confidence: 0.95,
    source: "api", rationale: "test", ...over,
  };
}

export const coming = (extra = 0, dietary: DietaryItem[] = []): Reading => reading({ intent: "COMING", extraSeats: extra, dietary });
export const declining = (): Reading => reading({ intent: "DECLINING", extraSeats: null });
export const optOut = (): Reading => reading({ intent: "OPT_OUT", extraSeats: null });
export const unclear = (): Reading => reading({ intent: "UNCLEAR", extraSeats: null, confidence: 0.4 });
export const vague = (dietary: DietaryItem[] = []): Reading =>
  reading({ intent: "COMING", extraSeats: null, extraSeatsAmbiguous: true, dietary });
export const autoReply = (): Reading => reading({ intent: "AUTO_REPLY", extraSeats: null });

let msgCounter = 0;
export const reply = (at: number, r: Reading): GuestEvent => ({ type: "REPLY", at, messageId: `m${++msgCounter}`, reading: r });
export const sent = (kind: "INITIAL" | "REMINDER" | "CLARIFY", at: number, seq = 1): GuestEvent => ({ type: "SENT", kind, seq, at });
export const bounce = (at: number): GuestEvent => ({ type: "BOUNCE", at });
export const override = (at: number, seats: number, reason = "host decision"): GuestEvent => ({ type: "HOST_OVERRIDE", at, seats, reason });

// ---------------------------------------------------------------- fast-check

const offset = fc.integer({ min: 0, max: 62 }).map((m) => m * MIN); // minutes after t0; the window is 45, so some are late

const dietaryItem: fc.Arbitrary<DietaryItem> = fc.oneof(
  fc.record({ label: fc.constantFrom(...DIETARY_LABELS.filter((l) => l !== "other")), count: fc.integer({ min: 1, max: 4 }) }),
  fc.record({
    label: fc.constant("other"),
    count: fc.integer({ min: 1, max: 3 }),
    note: fc.constantFrom("kosher", "no onion", "low salt", "soft food"),
  }),
);

// Most COMING readings are clean; some are vague, out of range, or low confidence; the rest decline, opt out, are unclear or automatic.
export const readingArb: fc.Arbitrary<Reading> = fc.oneof(
  { weight: 5, arbitrary: fc.tuple(fc.integer({ min: 0, max: 6 }), fc.array(dietaryItem, { maxLength: 3 }), fc.constantFrom(0.6, 0.8, 1)).map(([n, d, c]) => reading({ intent: "COMING", extraSeats: n, dietary: d, confidence: c })) },
  { weight: 2, arbitrary: fc.array(dietaryItem, { maxLength: 2 }).map((d) => vague(d)) },
  { weight: 1, arbitrary: fc.integer({ min: 7, max: 12 }).map((n) => reading({ intent: "COMING", extraSeats: n })) },
  { weight: 1, arbitrary: fc.constant(reading({ intent: "COMING", extraSeats: null })) },
  { weight: 1, arbitrary: fc.constantFrom(0.1, 0.59).map((c) => reading({ intent: "COMING", extraSeats: 1, confidence: c })) },
  { weight: 3, arbitrary: fc.constant(declining()) },
  { weight: 2, arbitrary: fc.constant(optOut()) },
  { weight: 3, arbitrary: fc.constant(unclear()) },
  { weight: 1, arbitrary: fc.constant(autoReply()) },
);

export type EventSpec =
  | { t: "REPLY"; off: number; r: Reading }
  | { t: "SENT"; off: number; kind: "INITIAL" | "REMINDER" | "CLARIFY"; seq: number }
  | { t: "BOUNCE"; off: number }
  | { t: "OVERRIDE"; off: number; seats: number };

export const eventSpecArb: fc.Arbitrary<EventSpec> = fc.oneof(
  { weight: 6, arbitrary: fc.tuple(offset, readingArb).map(([off, r]): EventSpec => ({ t: "REPLY", off, r })) },
  { weight: 3, arbitrary: fc.tuple(offset, fc.constantFrom<"INITIAL" | "REMINDER" | "CLARIFY">("INITIAL", "REMINDER", "CLARIFY"), fc.integer({ min: 1, max: 2 })).map(([off, kind, seq]): EventSpec => ({ t: "SENT", off, kind, seq })) },
  { weight: 1, arbitrary: offset.map((off): EventSpec => ({ t: "BOUNCE", off })) },
  { weight: 1, arbitrary: fc.tuple(offset, fc.integer({ min: 0, max: 8 })).map(([off, seats]): EventSpec => ({ t: "OVERRIDE", off, seats })) },
);

export function eventsFromSpecs(specs: EventSpec[], startedAt = T0): GuestEvent[] {
  const list: GuestEvent[] = specs.map((s, i) => {
    const at = startedAt + s.off;
    switch (s.t) {
      case "REPLY": return { type: "REPLY", at, messageId: `m${i}`, reading: s.r };
      case "SENT": return { type: "SENT", kind: s.kind, seq: s.seq, at };
      case "BOUNCE": return { type: "BOUNCE", at };
      case "OVERRIDE": return { type: "HOST_OVERRIDE", at, seats: s.seats, reason: "host" };
    }
  });
  return list.sort((a, b) => a.at - b.at); // stable: ties keep generated order
}

export interface Scenario {
  capacity: number;
  vips: boolean[];
  events: EventSpec[][];
}

export const scenarioArb: fc.Arbitrary<Scenario> = fc
  .integer({ min: 1, max: 14 })
  .chain((n) =>
    fc.record({
      capacity: fc.oneof(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 30 })),
      vips: fc.array(fc.boolean(), { minLength: n, maxLength: n }),
      events: fc.array(fc.array(eventSpecArb, { maxLength: 6 }), { minLength: n, maxLength: n }),
    }),
  );

export function guestsOf(s: Scenario): GuestRecord[] {
  return s.vips.map((vip, i) => makeGuest(i + 1, vip));
}
