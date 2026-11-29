/**
 * Property tests (fast-check): thousands of random rosters and random event sequences.
 *
 * The A4 invariant, stated exactly. Let `order` be the parties sorted by (VIP first, decidedAt ascending, roster idx ascending)
 * and `usedBefore(p)` the seats given to the SEATED parties that come before p in `order`. Then, for every party p:
 *     p is seated        <=>  usedBefore(p) + p.seats <= capacity            (it fits whole at its turn)
 *     p is waitlisted    <=>  usedBefore(p) + p.seats >  capacity
 * and the waitlist queue is the waitlisted parties in `order`. Consequences that are tested separately:
 *   - seats used never exceed capacity; no party is split; every party is seated or waitlisted exactly once;
 *   - a VIP is waitlisted only if it did not fit beside the VIPs ahead of it (no non-VIP ever costs a VIP a seat);
 *   - a lower-priority party is seated while a higher-priority one is waitlisted only when the higher one was too big for
 *     what was left at its turn (so a later, smaller party may use the gap);
 *   - after the walk, no waitlisted party fits in the seats still free;
 *   - the decision for the first k parties of `order` never depends on the parties after them (prefix stability).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  allocate, computeFinal, computeOutcome, foldGuest, parseFinalEmail, planDue, type Party,
} from "@/lib/engine/api";
import type { GuestEvent, GuestRecord, GuestState, Reading } from "@/lib/types";
import { oracle, replyKind } from "../oracle";
import {
  MIN, T0, eventsFromSpecs, guestsOf, makeRun, readingArb, scenarioArb, type Scenario,
} from "./arbitraries";

/** 2000 random cases per property by default; ENGINE_RUNS=20000 for a longer soak. */
const RUNS = Number(process.env.ENGINE_RUNS ?? 2000);

// ---------------------------------------------------------------- allocate

const partyArb = (n: number): fc.Arbitrary<Party[]> =>
  fc.array(
    fc.record({
      vip: fc.boolean(),
      seats: fc.integer({ min: 1, max: 9 }),
      decidedAt: fc.integer({ min: 0, max: 20 }), // small range: many ties
    }),
    { maxLength: n },
  ).map((xs) => xs.map((x, i) => ({ guestId: `G${i + 1}`, idx: i + 1, ...x })));

function order(parties: Party[]): Party[] {
  return [...parties].sort((a, b) => (a.vip === b.vip ? 0 : a.vip ? -1 : 1) || a.decidedAt - b.decidedAt || a.idx - b.idx);
}

describe("allocate: the A4 invariant", () => {
  it("seated <=> it fits whole at its turn; waitlist is in order", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 40 }), partyArb(16), (capacity, parties) => {
        const out = allocate(capacity, parties);
        const seatedSet = new Map(out.seated.map((s) => [s.guestId, s.seats]));
        let usedBefore = 0;
        const expectedWait: string[] = [];
        for (const p of order(parties)) {
          const fits = usedBefore + p.seats <= capacity;
          expect(seatedSet.has(p.guestId)).toBe(fits);
          if (fits) {
            expect(seatedSet.get(p.guestId)).toBe(p.seats); // whole party
            usedBefore += p.seats;
          } else expectedWait.push(p.guestId);
        }
        expect(out.waitlisted.map((w) => w.guestId)).toEqual(expectedWait);
        expect(out.seated.map((s) => s.guestId)).toEqual(order(parties).filter((p) => seatedSet.has(p.guestId)).map((p) => p.guestId));
        expect(out.used).toBe(usedBefore);
      }),
      { numRuns: RUNS },
    );
  });

  it("never exceeds capacity; every party appears exactly once; seats are never split", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 40 }), partyArb(16), (capacity, parties) => {
        const out = allocate(capacity, parties);
        expect(out.used).toBeLessThanOrEqual(capacity);
        expect(out.seated.reduce((n, s) => n + s.seats, 0)).toBe(out.used);
        const ids = [...out.seated, ...out.waitlisted].map((x) => x.guestId).sort();
        expect(ids).toEqual(parties.map((p) => p.guestId).sort());
        for (const x of [...out.seated, ...out.waitlisted]) expect(x.seats).toBe(parties.find((p) => p.guestId === x.guestId)!.seats);
      }),
      { numRuns: RUNS },
    );
  });

  it("a VIP is waitlisted only if it did not fit beside the VIPs ahead of it", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 }), partyArb(14), (capacity, parties) => {
        const out = allocate(capacity, parties);
        const waitIds = new Set(out.waitlisted.map((w) => w.guestId));
        const seatedIds = new Set(out.seated.map((s) => s.guestId));
        const vips = order(parties).filter((p) => p.vip);
        for (const [i, v] of vips.entries()) {
          if (!waitIds.has(v.guestId)) continue;
          const seatedAhead = vips.slice(0, i).filter((p) => seatedIds.has(p.guestId)).reduce((n, p) => n + p.seats, 0);
          expect(seatedAhead + v.seats).toBeGreaterThan(capacity);
        }
        // and the VIPs' fate does not depend on the non-VIPs at all
        const onlyVips = allocate(capacity, parties.filter((p) => p.vip));
        expect(onlyVips.seated.map((s) => s.guestId)).toEqual(out.seated.filter((s) => parties.find((p) => p.guestId === s.guestId)!.vip).map((s) => s.guestId));
      }),
      { numRuns: RUNS },
    );
  });

  it("a higher-priority party is waitlisted while a lower one is seated only when it was too big at its turn", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 }), partyArb(14), (capacity, parties) => {
        const out = allocate(capacity, parties);
        const seatedIds = new Set(out.seated.map((s) => s.guestId));
        const walk = order(parties);
        let used = 0;
        for (const [i, a] of walk.entries()) {
          if (seatedIds.has(a.guestId)) { used += a.seats; continue; }
          // a is waitlisted: it did not fit in what was free at its turn, whoever comes after it
          expect(a.seats).toBeGreaterThan(capacity - used);
          // a lower-priority party seated after a may only use space a could not have used
          for (const b of walk.slice(i + 1)) if (seatedIds.has(b.guestId)) expect(b.seats).toBeLessThanOrEqual(capacity - used);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("after the walk, no waitlisted party fits in the seats still free", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 }), partyArb(14), (capacity, parties) => {
        const out = allocate(capacity, parties);
        const free = capacity - out.used;
        for (const w of out.waitlisted) expect(w.seats).toBeGreaterThan(free);
      }),
      { numRuns: RUNS },
    );
  });

  it("prefix stability: parties further down the order never change an earlier decision", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 }), partyArb(14), fc.nat(14), (capacity, parties, k) => {
        const walk = order(parties);
        const prefix = walk.slice(0, Math.min(k, walk.length));
        const full = allocate(capacity, parties);
        const part = allocate(capacity, prefix);
        const fullSeated = new Set(full.seated.map((s) => s.guestId));
        for (const p of prefix) expect(part.seated.some((s) => s.guestId === p.guestId)).toBe(fullSeated.has(p.guestId));
      }),
      { numRuns: RUNS },
    );
  });

  it("does not depend on the order the parties are passed in", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 30 }), partyArb(14), fc.integer(), (capacity, parties, seed) => {
        const shuffled = [...parties].sort((a, b) => ((a.idx * 7919 + seed) % 13) - ((b.idx * 7919 + seed) % 13));
        expect(allocate(capacity, shuffled)).toEqual(allocate(capacity, parties));
      }),
      { numRuns: RUNS },
    );
  });
});

// ---------------------------------------------------------------- the engine against the oracle

function runFor(s: Scenario) {
  return makeRun({ capacity: s.capacity });
}

function foldAll(s: Scenario, now: number): { guests: GuestRecord[]; events: Record<string, GuestEvent[]>; states: Record<string, GuestState> } {
  const run = runFor(s);
  const guests = guestsOf(s);
  const events: Record<string, GuestEvent[]> = {};
  const states: Record<string, GuestState> = {};
  guests.forEach((g, i) => {
    events[g.guestId] = eventsFromSpecs(s.events[i]);
    states[g.guestId] = foldGuest(run, g, events[g.guestId], now);
  });
  return { guests, events, states };
}

describe("engine versus the independent oracle", () => {
  it("agrees on every guest's status, seats, waitlist position, the total, the dietary counts and the exact email", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const run = runFor(s);
        const { guests, events, states } = foldAll(s, run.closesAt);
        const final = computeFinal(run, guests, states);
        const o = oracle({ capacity: s.capacity, closesAt: run.closesAt, guests: guests.map((g) => ({ guestId: g.guestId, idx: g.idx, vip: g.vip })), events });

        expect(final.rows.map((r) => [r.guestId, r.status, r.seats])).toEqual(o.rows.map((r) => [r.guestId, r.status, r.seats]));
        expect(final.rows.map((r) => r.requestedSeats)).toEqual(o.rows.map((r) => r.requested));
        expect(final.rows.map((r) => r.waitlistPosition)).toEqual(o.rows.map((r) => r.waitlistPosition));
        expect(final.rows.map((r) => r.plusOneUnknown)).toEqual(o.rows.map((r) => r.plusOneUnknown));
        expect(final.totalHeadcount).toBe(o.total);
        expect(final.waitlist.map((w) => w.guestId)).toEqual(o.waitlist);
        expect(final.dietary.map((d) => [d.label, d.count])).toEqual(o.dietary);
        expect(final.silentVips).toEqual(o.silentVips);
        expect(final.finalEmail.body).toBe(o.body);
      }),
      { numRuns: RUNS * 2 },
    );
  });

  it("computeOutcome at the closing time equals computeFinal's rows", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const run = runFor(s);
        const { guests, states } = foldAll(s, run.closesAt);
        const live = computeOutcome(run, guests, states, run.closesAt);
        const final = computeFinal(run, guests, states);
        expect(live.rows).toEqual(final.rows);
        expect(live.totalHeadcount).toBe(final.totalHeadcount);
        expect(live.projectedMin).toBe(live.totalHeadcount);
        expect(live.projectedMax).toBe(live.totalHeadcount);
      }),
      { numRuns: RUNS },
    );
  });

  it("also agrees when the state was folded early and the host closed the run then (computeFinal resolves open questions)", () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer({ min: 0, max: 44 }), (s, minute) => {
        const run = runFor(s);
        const closeNow = T0 + minute * MIN; // "close now" before closesAt
        const { guests, events, states } = foldAll(s, closeNow);
        const final = computeFinal(run, guests, states);
        // Events after the early close are ignored: the oracle sees the same truncated history.
        const cut: Record<string, GuestEvent[]> = {};
        for (const g of guests) cut[g.guestId] = events[g.guestId].filter((e) => e.type === "SENT" || e.at <= closeNow);
        const o = oracle({ capacity: s.capacity, closesAt: closeNow, guests: guests.map((g) => ({ guestId: g.guestId, idx: g.idx, vip: g.vip })), events: cut });
        expect(final.finalEmail.body).toBe(o.body);
      }),
      { numRuns: RUNS },
    );
  });
});

// ---------------------------------------------------------------- invariants on the outcome, live and final

describe("outcome invariants (any time, any history)", () => {
  it("seats never exceed capacity, rows are consistent, projections bracket the headcount", () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer({ min: 0, max: 60 }), (s, minute) => {
        const run = runFor(s);
        const now = T0 + minute * MIN;
        const { guests, states } = foldAll(s, now);
        const out = computeOutcome(run, guests, states, now);
        expect(out.totalHeadcount).toBeLessThanOrEqual(out.capacity);
        expect(out.seatsFree).toBe(out.capacity - out.totalHeadcount);
        expect(out.rows).toHaveLength(guests.length);
        expect(out.rows.map((r) => r.guestId)).toEqual(guests.map((g) => g.guestId));
        const attending = out.rows.filter((r) => r.status === "ATTENDING");
        expect(attending.reduce((n, r) => n + r.seats, 0)).toBe(out.totalHeadcount);
        for (const r of out.rows) {
          if (r.status === "ATTENDING") expect(r.seats).toBe(r.requestedSeats);
          else expect(r.seats).toBe(0);
          if (r.status === "WAITLISTED") expect(r.waitlistPosition).toBeGreaterThanOrEqual(1);
          else expect(r.waitlistPosition).toBeUndefined();
        }
        expect(out.waitlist.map((w) => w.guestId)).toEqual(
          out.rows.filter((r) => r.status === "WAITLISTED").sort((a, b) => a.waitlistPosition! - b.waitlistPosition!).map((r) => r.guestId),
        );
        expect(out.projectedMin).toBeLessThanOrEqual(out.totalHeadcount);
        expect(out.projectedMax).toBeGreaterThanOrEqual(out.totalHeadcount);
        expect(out.projectedMax).toBeLessThanOrEqual(out.capacity);
        // dietary counts cover seated people only
        const diet = out.dietary.reduce((n, d) => n + d.count, 0);
        const maxPossible = attending.reduce((n, r) => n + r.dietary.reduce((m, d) => m + Math.min(d.count, r.seats), 0), 0);
        expect(diet).toBeLessThanOrEqual(maxPossible);
        for (const d of out.dietary) expect(d.count).toBeGreaterThan(0);
        expect(out.dietary.map((d) => d.label)).toEqual([...out.dietary.map((d) => d.label)].sort());
      }),
      { numRuns: RUNS },
    );
  });

  it("the A4 invariant holds on the engine's own rows (VIPs and host overrides first, then decidedAt, then idx)", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const run = runFor(s);
        const { guests, states } = foldAll(s, run.closesAt);
        const out = computeFinal(run, guests, states);
        const parties = out.rows
          .filter((r) => r.status === "ATTENDING" || r.status === "WAITLISTED")
          .map((r, _i) => ({
            guestId: r.guestId,
            vip: r.vip || states[r.guestId].hostOverride !== null,
            seats: r.requestedSeats,
            decidedAt: r.decidedAt ?? 0,
            idx: guests.find((g) => g.guestId === r.guestId)!.idx,
          }));
        let used = 0;
        for (const p of order(parties)) {
          const row = out.rows.find((r) => r.guestId === p.guestId)!;
          const fits = used + p.seats <= s.capacity;
          expect(row.status).toBe(fits ? "ATTENDING" : "WAITLISTED");
          if (fits) used += p.seats;
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("DECLINED, WAITLISTED and NO_REPLY always print 0; ATTENDING prints the seats; the email parses back to the same numbers", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const run = runFor(s);
        const { guests, states } = foldAll(s, run.closesAt);
        const f = computeFinal(run, guests, states);
        expect(f.finalEmail.subject).toBe("[EV-01] Final headcount");
        const parsed = parseFinalEmail(f.finalEmail.body)!;
        expect(parsed).not.toBeNull();
        expect(parsed.lines).toEqual(f.rows.map((r) => ({ guestId: r.guestId, status: r.status, seats: r.status === "ATTENDING" ? r.seats : 0 })));
        expect(parsed.totalHeadcount).toBe(f.totalHeadcount);
        expect(parsed.dietary).toEqual(f.dietary);
        expect(parsed.lines.reduce((n, l) => n + l.seats, 0)).toBe(f.totalHeadcount);
      }),
      { numRuns: RUNS },
    );
  });

  it("the same inputs give the same final email, whatever the order guests and states were supplied in", () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer(), (s, seed) => {
        const run = runFor(s);
        const { guests, states } = foldAll(s, run.closesAt);
        const a = computeFinal(run, guests, states);
        const b = computeFinal(run, guests, states);
        expect(b).toEqual(a);
        const shuffledGuests = [...guests].sort((x, y) => ((x.idx * 31 + seed) % 7) - ((y.idx * 31 + seed) % 7));
        const reversedStates: Record<string, GuestState> = {};
        for (const k of Object.keys(states).reverse()) reversedStates[k] = states[k];
        const c = computeFinal(run, shuffledGuests, reversedStates);
        expect(c.finalEmail).toEqual(a.finalEmail);
        expect(c.rows).toEqual(a.rows);
        expect(c.escalations).toEqual(a.escalations);
        expect(c.guestNotices).toEqual(a.guestNotices);
      }),
      { numRuns: RUNS },
    );
  });

  it("escalations are exactly the VIPs with no reply and no host decision; notices go only to seated, waitlisted and emailable guests", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const run = runFor(s);
        const { guests, states } = foldAll(s, run.closesAt);
        const f = computeFinal(run, guests, states);
        const expected = guests.filter((g) => g.vip && !states[g.guestId].everReplied && states[g.guestId].hostOverride === null).map((g) => g.guestId);
        expect(f.escalations.map((e) => e.guestId)).toEqual(expected);
        expect(f.silentVips).toEqual(expected);
        for (const e of f.escalations) {
          expect(e.subject).toBe(`[EV-01] ESCALATION [${e.guestId}]`);
          const row = f.rows.find((r) => r.guestId === e.guestId)!;
          expect(row.status).toBe("NO_REPLY");
          expect(row.seats).toBe(0);
        }
        for (const n of f.guestNotices) {
          const row = f.rows.find((r) => r.guestId === n.guestId)!;
          expect(states[n.guestId].doNotContact).toBe(false);
          expect(n.kind).toBe(row.status === "ATTENDING" ? "CONFIRMED" : "WAITLISTED_NOTICE");
        }
        const noticeIds = new Set(f.guestNotices.map((n) => n.guestId));
        for (const r of f.rows) {
          if (r.status === "DECLINED" || r.status === "NO_REPLY") expect(noticeIds.has(r.guestId)).toBe(false);
          if ((r.status === "ATTENDING" || r.status === "WAITLISTED") && !states[r.guestId].doNotContact) expect(noticeIds.has(r.guestId)).toBe(true);
        }
      }),
      { numRuns: RUNS },
    );
  });
});

describe("foldGuest properties", () => {
  it("events after min(now, closesAt) never change the answer; sorting is stable", () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer({ min: 0, max: 60 }), (s, minute) => {
        const run = runFor(s);
        const now = T0 + minute * MIN;
        const guests = guestsOf(s);
        guests.forEach((g, i) => {
          const events = eventsFromSpecs(s.events[i]);
          const cutoff = Math.min(now, run.closesAt);
          const trimmed = events.filter((e) => e.type === "SENT" || e.at <= cutoff);
          const a = foldGuest(run, g, events, now);
          const b = foldGuest(run, g, trimmed, now);
          expect({ ...a, bounced: undefined }).toEqual({ ...b, bounced: undefined });
        });
      }),
      { numRuns: RUNS },
    );
  });

  it("an auto-reply is never a reply: removing them changes nothing", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const run = runFor(s);
        guestsOf(s).forEach((g, i) => {
          const events = eventsFromSpecs(s.events[i]);
          const without = events.filter((e) => !(e.type === "REPLY" && e.reading.intent === "AUTO_REPLY"));
          expect(foldGuest(run, g, events, run.closesAt)).toEqual(foldGuest(run, g, without, run.closesAt));
        });
      }),
      { numRuns: RUNS },
    );
  });

  it("counters never exceed what was recorded, and doNotContact tracks the last hard reply", () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const run = runFor(s);
        guestsOf(s).forEach((g, i) => {
          const events = eventsFromSpecs(s.events[i]);
          const st = foldGuest(run, g, events, run.closesAt);
          const rem = new Set(events.filter((e) => e.type === "SENT" && e.kind === "REMINDER").map((e) => (e as { seq: number }).seq));
          const cla = new Set(events.filter((e) => e.type === "SENT" && e.kind === "CLARIFY").map((e) => (e as { seq: number }).seq));
          expect(st.remindersSent).toBe(rem.size === 0 ? 0 : Math.min(2, Math.max(1, ...rem)));
          expect(st.clarificationsSent).toBe(cla.size);
          // independent reading of doNotContact: the last of no/stop/yes/vague among counted replies
          const counted = events.filter((e): e is Extract<GuestEvent, { type: "REPLY" }> => e.type === "REPLY" && e.at <= run.closesAt);
          let dnc = false;
          let override = false;
          for (const e of events) {
            if (e.type === "HOST_OVERRIDE" && e.at <= run.closesAt && Math.floor(e.seats) >= 1) override = true;
            if (e.type !== "REPLY" || !counted.includes(e)) continue;
            const k = replyKind(e.reading);
            if (k === "no" || k === "stop") { dnc = true; override = false; }
            else if (k === "yes") { dnc = false; override = false; }
            else if (k === "vague" && !override) dnc = false;
          }
          expect(st.doNotContact).toBe(dnc);
          expect(st.seats === 0 ? true : st.phase === "COMING" || st.phase === "CLARIFYING").toBe(true);
          if (st.phase === "COMING") expect(st.seats).toBeGreaterThanOrEqual(1);
          else if (st.phase !== "CLARIFYING") expect(st.seats).toBe(0);
        });
      }),
      { numRuns: RUNS },
    );
  });
});

// ---------------------------------------------------------------- simulated runs: planning

interface Send { t: number; guestId: string; kind: string; seq: number }
interface Scripted { guest: number; at: number; reading: Reading }

const scriptArb = fc.record({
  n: fc.integer({ min: 1, max: 8 }),
  vips: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
  capacity: fc.integer({ min: 1, max: 14 }),
  gapMin: fc.integer({ min: 1, max: 30 }),
  windowMin: fc.integer({ min: 2, max: 90 }),
  replies: fc.array(fc.record({ guest: fc.integer({ min: 0, max: 7 }), at: fc.integer({ min: 0, max: 100 }), reading: readingArb }), { maxLength: 14 }),
  bounces: fc.array(fc.record({ guest: fc.integer({ min: 0, max: 7 }), at: fc.integer({ min: 0, max: 100 }) }), { maxLength: 3 }),
  ticks: fc.array(fc.integer({ min: 0, max: 110 }), { minLength: 1, maxLength: 40 }),
});

describe("planDue over simulated runs", () => {
  it("never more than 2 reminders or 1 clarification, never after close, never to a decliner, timing and idempotence hold", () => {
    fc.assert(
      fc.property(scriptArb, (cfg) => {
        const run = makeRun({ capacity: cfg.capacity, reminderGapMs: cfg.gapMin * MIN, windowMs: cfg.windowMin * MIN });
        const guests: GuestRecord[] = cfg.vips.slice(0, cfg.n).map((vip, i) => ({ idx: i + 1, guestId: `G${i + 1}`, name: `G${i + 1}`, email: `g${i + 1}@example.com`, vip }));
        const events: Record<string, GuestEvent[]> = Object.fromEntries(guests.map((g) => [g.guestId, []]));
        const replies: Scripted[] = cfg.replies
          .filter((r) => r.guest < cfg.n)
          .map((r) => ({ guest: r.guest, at: T0 + r.at * MIN, reading: r.reading }))
          .sort((a, b) => a.at - b.at);
        const bounces = cfg.bounces.filter((b) => b.guest < cfg.n).map((b) => ({ guest: b.guest, at: T0 + b.at * MIN })).sort((a, b) => a.at - b.at);
        const ticks = [...new Set(cfg.ticks.map((m) => T0 + m * MIN))].sort((a, b) => a - b);
        if (ticks[0] !== T0) ticks.unshift(T0); // the run starts with the first tick
        const sends: Send[] = [];
        let rIdx = 0;
        let bIdx = 0;
        let closedAt: number | null = null;

        const fold = (now: number): Record<string, GuestState> =>
          Object.fromEntries(guests.map((g) => [g.guestId, foldGuest(run, g, events[g.guestId], now)]));

        for (const t of ticks) {
          while (rIdx < replies.length && replies[rIdx].at <= t) {
            const r = replies[rIdx++];
            events[guests[r.guest].guestId].push({ type: "REPLY", at: r.at, messageId: `m${rIdx}`, reading: r.reading });
          }
          while (bIdx < bounces.length && bounces[bIdx].at <= t) {
            const b = bounces[bIdx++];
            events[guests[b.guest].guestId].push({ type: "BOUNCE", at: b.at });
          }
          for (const g of guests) events[g.guestId].sort((a, b) => a.at - b.at);
          const states = fold(t);
          const plan = planDue(run, guests, states, t);
          expect(planDue(run, guests, states, t)).toEqual(plan); // planning twice is identical
          expect(plan.shouldClose).toBe(t >= run.closesAt);
          if (plan.shouldClose) { closedAt = t; expect(plan.sends).toEqual([]); break; }
          const seen = new Set<string>();
          for (const send of plan.sends) {
            expect(seen.has(send.guestId)).toBe(false); // at most one send per guest per plan
            seen.add(send.guestId);
            sends.push({ t, guestId: send.guestId, kind: send.kind, seq: send.seq });
            events[send.guestId].push({ type: "SENT", kind: send.kind, seq: send.seq, at: t });
          }
          // after recording what was planned, planning again at the same moment plans nothing
          expect(planDue(run, guests, fold(t), t).sends).toEqual([]);
        }
        void closedAt;

        // ---- judge the whole history with independent reasoning
        for (const g of guests) {
          const mine = sends.filter((x) => x.guestId === g.guestId);
          const count = (k: string): number => mine.filter((x) => x.kind === k).length;
          expect(count("INITIAL")).toBeLessThanOrEqual(1);
          expect(count("REMINDER")).toBeLessThanOrEqual(2);
          expect(count("CLARIFY")).toBeLessThanOrEqual(1);
          expect(mine.length).toBeLessThanOrEqual(4);
          const reminders = mine.filter((x) => x.kind === "REMINDER");
          for (let i = 1; i < reminders.length; i++) expect(reminders[i].seq).toBeGreaterThan(reminders[i - 1].seq);
          for (const x of mine) {
            expect(x.t).toBeLessThan(run.closesAt);
            const repliesBefore = replies.filter((r) => guests[r.guest].guestId === g.guestId && r.at <= x.t);
            const real = repliesBefore.filter((r) => replyKind(r.reading) !== "auto");
            // never to someone whose last decisive reply was a decline or an opt-out
            let declined = false;
            for (const r of real) {
              const k = replyKind(r.reading);
              if (k === "no" || k === "stop") declined = true;
              else if (k === "yes" || k === "vague") declined = false;
            }
            expect(declined).toBe(false);
            if (x.kind === "INITIAL") expect(real).toHaveLength(0);
            if (x.kind === "REMINDER") {
              expect(x.t).toBeGreaterThanOrEqual(run.startedAt + x.seq * run.reminderGapMs);
              // numbered by the latest slot that is due, so a late tick never sends two back to back
              expect(x.seq).toBe(Math.min(2, Math.floor((x.t - run.startedAt) / run.reminderGapMs)));
              expect(real).toHaveLength(0); // only guests with no reply of any kind
              expect(bounces.some((b) => guests[b.guest].guestId === g.guestId && b.at <= x.t)).toBe(false);
              expect(mine.some((y) => y.kind === "INITIAL" && y.t <= x.t)).toBe(true);
            }
            if (x.kind === "CLARIFY") {
              expect(real.length).toBeGreaterThan(0);
              const last = replyKind(real[real.length - 1].reading);
              expect(last === "unclear" || last === "vague").toBe(true);
            }
          }
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("a guest who is silent for the whole window gets the initial email and at most two reminders, on schedule", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 30 }), fc.integer({ min: 2, max: 120 }), fc.array(fc.integer({ min: 0, max: 130 }), { minLength: 1, maxLength: 60 }), (gap, win, tickMins) => {
        const run = makeRun({ reminderGapMs: gap * MIN, windowMs: win * MIN });
        const g = [{ idx: 1, guestId: "G1", name: "A", email: "a@example.com", vip: false }];
        const events: GuestEvent[] = [];
        const ticks = [0, ...tickMins].sort((a, b) => a - b);
        const log: { kind: string; seq: number; min: number }[] = [];
        for (const m of ticks) {
          const t = T0 + m * MIN;
          const plan = planDue(run, g, { G1: foldGuest(run, g[0], events, t) }, t);
          for (const s of plan.sends) { events.push({ type: "SENT", kind: s.kind, seq: s.seq, at: t }); log.push({ kind: s.kind, seq: s.seq, min: m }); }
        }
        // the same schedule, worked out by hand: one initial at the first tick, then a reminder whenever a later slot is due
        const expected: { kind: string; seq: number; min: number }[] = [{ kind: "INITIAL", seq: 1, min: 0 }];
        let top = 0;
        for (const m of ticks.slice(1)) {
          if (m >= win) break;
          const slot = Math.min(2, Math.floor(m / gap));
          if (slot > top) { expected.push({ kind: "REMINDER", seq: slot, min: m }); top = slot; }
        }
        if (win <= 0) expected.length = 0;
        expect(log).toEqual(expected);
        expect(log.filter((l) => l.kind === "REMINDER").length).toBeLessThanOrEqual(2);
      }),
      { numRuns: RUNS },
    );
  });

  it("after a simulated run, the final headcount agrees with the oracle on the recorded history", () => {
    fc.assert(
      fc.property(scriptArb, (cfg) => {
        const run = makeRun({ capacity: cfg.capacity, reminderGapMs: cfg.gapMin * MIN, windowMs: cfg.windowMin * MIN });
        const guests: GuestRecord[] = cfg.vips.slice(0, cfg.n).map((vip, i) => ({ idx: i + 1, guestId: `G${i + 1}`, name: `G${i + 1}`, email: `g${i + 1}@example.com`, vip }));
        const events: Record<string, GuestEvent[]> = Object.fromEntries(guests.map((g) => [g.guestId, [{ type: "SENT", kind: "INITIAL", seq: 1, at: T0 } as GuestEvent]]));
        for (const [i, r] of cfg.replies.entries()) {
          if (r.guest >= cfg.n) continue;
          events[guests[r.guest].guestId].push({ type: "REPLY", at: T0 + r.at * MIN, messageId: `m${i}`, reading: r.reading });
        }
        // a clarifying email goes out one minute after the first unclear reply, if any (the service's behaviour)
        for (const g of guests) {
          const evs = events[g.guestId].sort((a, b) => a.at - b.at);
          const firstUnclear = evs.find((e) => e.type === "REPLY" && ["unclear", "vague"].includes(replyKind(e.reading)));
          if (firstUnclear) evs.push({ type: "SENT", kind: "CLARIFY", seq: 1, at: firstUnclear.at + MIN });
          evs.sort((a, b) => a.at - b.at);
        }
        const states = Object.fromEntries(guests.map((g) => [g.guestId, foldGuest(run, g, events[g.guestId], run.closesAt)]));
        const final = computeFinal(run, guests, states);
        const o = oracle({ capacity: cfg.capacity, closesAt: run.closesAt, guests: guests.map((g) => ({ guestId: g.guestId, idx: g.idx, vip: g.vip })), events });
        expect(final.finalEmail.body).toBe(o.body);
      }),
      { numRuns: RUNS },
    );
  });
});

// ---------------------------------------------------------------- the generators actually reach the interesting cases

describe("generator coverage (guards against vacuous properties)", () => {
  it("random scenarios exercise waitlists, silent VIPs, overrides, flagged plus-ones, unclear-final, opt-outs, comebacks and ties", () => {
    const samples = fc.sample(scenarioArb, { numRuns: 3000, seed: 42 });
    const seen = { waitlist: 0, silentVip: 0, override: 0, flagged: 0, unclearFinal: 0, optedOut: 0, comeback: 0, vipWaitlisted: 0, dietary: 0, full: 0, bounced: 0, lateIgnored: 0 };
    for (const s of samples) {
      const run = runFor(s);
      const { guests, events, states } = foldAll(s, run.closesAt);
      const f = computeFinal(run, guests, states);
      if (f.waitlist.length > 0) seen.waitlist++;
      if (f.silentVips.length > 0) seen.silentVip++;
      if (f.rows.some((r) => r.status === "ATTENDING" && states[r.guestId].hostOverride)) seen.override++;
      if (f.rows.some((r) => r.plusOneUnknown)) seen.flagged++;
      if (f.rows.some((r) => r.phase === "UNCLEAR_FINAL")) seen.unclearFinal++;
      if (f.rows.some((r) => r.phase === "OPTED_OUT")) seen.optedOut++;
      if (f.rows.some((r) => r.vip && r.status === "WAITLISTED")) seen.vipWaitlisted++;
      if (f.dietary.length > 0) seen.dietary++;
      if (f.totalHeadcount === f.capacity) seen.full++;
      if (guests.some((g) => states[g.guestId].bounced)) seen.bounced++;
      for (const g of guests) {
        const kinds = events[g.guestId].filter((e) => e.type === "REPLY").map((e) => (e.type === "REPLY" ? replyKind(e.reading) : ""));
        const first = kinds.findIndex((k) => k === "no" || k === "stop");
        if (first >= 0 && kinds.slice(first + 1).some((k) => k === "yes") && states[g.guestId].phase === "COMING") { seen.comeback++; break; }
      }
      if (guests.some((g) => events[g.guestId].some((e) => e.type === "REPLY" && e.at > run.closesAt))) seen.lateIgnored++;
    }
    const n = samples.length;
    for (const [k, v] of Object.entries(seen)) expect(v, `${k} appeared in ${v} of ${n} samples`).toBeGreaterThan(n * 0.01);
  });
});
