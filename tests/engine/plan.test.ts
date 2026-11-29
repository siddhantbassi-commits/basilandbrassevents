import { describe, expect, it } from "vitest";
import { foldGuest, planDue } from "@/lib/engine/api";
import type { GuestEvent, GuestRecord, GuestState } from "@/lib/types";
import {
  MIN, T0, autoReply, bounce, coming, declining, makeGuests, makeRun, optOut, reply, sent, unclear, vague,
} from "./arbitraries";

const run = makeRun(); // gap 15, window 45
const at = (m: number): number => T0 + m * MIN;

function plan(guests: GuestRecord[], eventsBy: Record<string, GuestEvent[]>, nowMs: number, r = run) {
  const states: Record<string, GuestState> = {};
  for (const g of guests) states[g.guestId] = foldGuest(r, g, eventsBy[g.guestId] ?? [], nowMs);
  return planDue(r, guests, states, nowMs);
}

describe("planDue: the first email", () => {
  it("sends INITIAL (seq 1) to every guest not yet contacted, in roster order", () => {
    const guests = makeGuests(3);
    const p = plan(guests, {}, at(0));
    expect(p.sends).toEqual([
      { guestId: "G001", kind: "INITIAL", seq: 1 },
      { guestId: "G002", kind: "INITIAL", seq: 1 },
      { guestId: "G003", kind: "INITIAL", seq: 1 },
    ]);
    expect(p.shouldClose).toBe(false);
  });

  it("does not send it again once recorded, and not to a guest who has already written", () => {
    const guests = makeGuests(3);
    const p = plan(guests, { G001: [sent("INITIAL", at(0))], G003: [reply(at(0), coming(0))] }, at(1));
    expect(p.sends).toEqual([{ guestId: "G002", kind: "INITIAL", seq: 1 }]);
  });

  it("sends nothing at all once the window has closed, not even the initial email", () => {
    const p = plan(makeGuests(2), {}, run.closesAt);
    expect(p.sends).toEqual([]);
    expect(p.shouldClose).toBe(true);
  });

  it("a guest with no entry in `states` is treated as not contacted", () => {
    const guests = makeGuests(1);
    expect(planDue(run, guests, {}, at(0)).sends).toEqual([{ guestId: "G001", kind: "INITIAL", seq: 1 }]);
  });
});

describe("planDue: reminders (A7)", () => {
  const guests = makeGuests(1);
  const initial = [sent("INITIAL", at(0))];

  it("none before startedAt + gap, one at exactly that moment", () => {
    expect(plan(guests, { G001: initial }, at(15) - 1).sends).toEqual([]);
    expect(plan(guests, { G001: initial }, at(15)).sends).toEqual([{ guestId: "G001", kind: "REMINDER", seq: 1 }]);
  });

  it("the second at startedAt + 2 * gap, not before", () => {
    const ev = [...initial, sent("REMINDER", at(15), 1)];
    expect(plan(guests, { G001: ev }, at(30) - 1).sends).toEqual([]);
    expect(plan(guests, { G001: ev }, at(30)).sends).toEqual([{ guestId: "G001", kind: "REMINDER", seq: 2 }]);
  });

  it("never a third", () => {
    const ev = [...initial, sent("REMINDER", at(15), 1), sent("REMINDER", at(30), 2)];
    expect(plan(guests, { G001: ev }, at(44)).sends).toEqual([]);
  });

  it("never at or after the close, even if one is overdue", () => {
    expect(plan(guests, { G001: initial }, run.closesAt - 1).sends).toEqual([{ guestId: "G001", kind: "REMINDER", seq: 2 }]);
    expect(plan(guests, { G001: initial }, run.closesAt).sends).toEqual([]);
  });

  it("a late tick that finds both overdue sends ONE reminder, numbered 2, and nothing more afterwards", () => {
    const first = plan(guests, { G001: initial }, at(40));
    expect(first.sends).toEqual([{ guestId: "G001", kind: "REMINDER", seq: 2 }]);
    const after = [...initial, sent("REMINDER", at(40), 2)];
    expect(plan(guests, { G001: after }, at(40)).sends).toEqual([]);
    expect(plan(guests, { G001: after }, at(44)).sends).toEqual([]);
  });

  it("only to guests with no reply of any kind", () => {
    const g3 = makeGuests(5);
    const ev: Record<string, GuestEvent[]> = {
      G001: [sent("INITIAL", at(0))],
      G002: [sent("INITIAL", at(0)), reply(at(5), coming(0))],
      G003: [sent("INITIAL", at(0)), reply(at(5), declining())],
      G004: [sent("INITIAL", at(0)), reply(at(5), unclear()), sent("CLARIFY", at(6))],
      G005: [sent("INITIAL", at(0)), reply(at(5), autoReply())],
    };
    const p = plan(g3, ev, at(15));
    expect(p.sends.map((s) => s.guestId)).toEqual(["G001", "G005"]); // an auto-reply is not a reply
  });

  it("not to a guest who bounced", () => {
    expect(plan(guests, { G001: [...initial, bounce(at(1))] }, at(15)).sends).toEqual([]);
  });

  it("not to a guest awaiting an answer to the clarifying email (A7)", () => {
    const ev = [...initial, reply(at(5), unclear()), sent("CLARIFY", at(6))];
    expect(plan(guests, { G001: ev }, at(20)).sends).toEqual([]);
  });

  it("a late reply stops the reminders", () => {
    const ev = [...initial, sent("REMINDER", at(15), 1), reply(at(20), coming(1))];
    expect(plan(guests, { G001: ev }, at(30)).sends).toEqual([]);
  });

  it("no reminders at all when the gap is not shorter than the window", () => {
    const r = makeRun({ reminderGapMs: 45 * MIN });
    expect(plan(guests, { G001: initial }, at(44), r).sends).toEqual([]);
    const r2 = makeRun({ reminderGapMs: 60 * MIN });
    expect(plan(guests, { G001: initial }, at(44), r2).sends).toEqual([]);
  });

  it("when only the first reminder fits in the window, only one is ever sent", () => {
    const r = makeRun({ reminderGapMs: 30 * MIN });
    expect(plan(guests, { G001: initial }, at(31), r).sends).toEqual([{ guestId: "G001", kind: "REMINDER", seq: 1 }]);
    const ev = [...initial, sent("REMINDER", at(31), 1)];
    expect(plan(guests, { G001: ev }, at(44), r).sends).toEqual([]); // 2 * 30 = 60 is after the close
  });

  it("is due from startedAt, not from when the first email was actually sent", () => {
    // first email delayed by 10 minutes: the reminder is still due at startedAt + gap
    const ev = [sent("INITIAL", at(10))];
    expect(plan(guests, { G001: ev }, at(15)).sends).toEqual([{ guestId: "G001", kind: "REMINDER", seq: 1 }]);
  });
});

describe("planDue: the one clarifying email", () => {
  const guests = makeGuests(1);
  it("an unclear reply gets CLARIFY (seq 1)", () => {
    const ev = [sent("INITIAL", at(0)), reply(at(4), unclear())];
    expect(plan(guests, { G001: ev }, at(5)).sends).toEqual([{ guestId: "G001", kind: "CLARIFY", seq: 1 }]);
  });

  it("vague extras get CLARIFY too", () => {
    const ev = [sent("INITIAL", at(0)), reply(at(4), vague())];
    expect(plan(guests, { G001: ev }, at(5)).sends).toEqual([{ guestId: "G001", kind: "CLARIFY", seq: 1 }]);
  });

  it("only once: after it is recorded, never again, whatever the guest says", () => {
    const ev = [sent("INITIAL", at(0)), reply(at(4), unclear()), sent("CLARIFY", at(5))];
    expect(plan(guests, { G001: ev }, at(10)).sends).toEqual([]);
    expect(plan(guests, { G001: [...ev, reply(at(9), unclear())] }, at(10)).sends).toEqual([]);
  });

  it("not once the answer is clear", () => {
    const ev = [sent("INITIAL", at(0)), reply(at(4), unclear()), sent("CLARIFY", at(5)), reply(at(8), coming(0))];
    expect(plan(guests, { G001: ev }, at(10)).sends).toEqual([]);
    const ev2 = [sent("INITIAL", at(0)), reply(at(4), coming(1))];
    expect(plan(guests, { G001: ev2 }, at(5)).sends).toEqual([]);
  });

  it("never after the close", () => {
    const ev = [sent("INITIAL", at(0)), reply(at(44), unclear())];
    expect(plan(guests, { G001: ev }, at(44)).sends).toEqual([{ guestId: "G001", kind: "CLARIFY", seq: 1 }]);
    expect(plan(guests, { G001: ev }, run.closesAt).sends).toEqual([]);
  });

  it("an unclear reply after a yes does not trigger a question (the yes stands)", () => {
    const ev = [sent("INITIAL", at(0)), reply(at(4), coming(0)), reply(at(6), unclear())];
    expect(plan(guests, { G001: ev }, at(7)).sends).toEqual([]);
  });
});

describe("planDue: nobody who declined or opted out is ever contacted again", () => {
  it.each([["declined", declining()], ["opted out", optOut()]])("a guest who %s gets nothing, at any time", (_n, r) => {
    const guests = makeGuests(1);
    for (const ev of [[], [sent("INITIAL", at(0))], [sent("INITIAL", at(0)), sent("REMINDER", at(15), 1)]] as GuestEvent[][]) {
      const events = [...ev, reply(at(2), r)];
      for (const m of [2, 3, 15, 16, 30, 31, 44]) expect(plan(guests, { G001: events }, at(m)).sends).toEqual([]);
    }
  });

  it("the guard uses the state: a hand-built doNotContact state plans nothing", () => {
    const guests = makeGuests(1);
    const st = { ...foldGuest(run, guests[0], [sent("INITIAL", at(0))], at(20)), doNotContact: true };
    expect(planDue(run, guests, { G001: st }, at(20)).sends).toEqual([]);
  });

  it("a decliner who changes their mind and says coming is not chased either", () => {
    const ev = [sent("INITIAL", at(0)), reply(at(2), declining()), reply(at(3), coming(0))];
    expect(plan(makeGuests(1), { G001: ev }, at(30)).sends).toEqual([]);
  });
});

describe("planDue: idempotence and purity", () => {
  it("planning twice gives the same plan; recording the plan and planning again gives nothing new", () => {
    const guests = makeGuests(4);
    const ev: Record<string, GuestEvent[]> = { G001: [sent("INITIAL", at(0))], G002: [sent("INITIAL", at(0)), reply(at(1), unclear())], G003: [sent("INITIAL", at(0))], G004: [sent("INITIAL", at(0))] };
    const a = plan(guests, ev, at(15));
    expect(a.sends.length).toBeGreaterThan(0);
    const b = plan(guests, ev, at(15));
    expect(b).toEqual(a);
    for (const s of a.sends) (ev[s.guestId] ??= []).push(sent(s.kind, at(15), s.seq));
    for (const list of Object.values(ev)) list.sort((x, y) => x.at - y.at);
    expect(plan(guests, ev, at(15)).sends).toEqual([]);
  });

  it("does not mutate its inputs", () => {
    const guests = makeGuests(2);
    const states: Record<string, GuestState> = {};
    for (const g of guests) states[g.guestId] = foldGuest(run, g, [], at(0));
    const before = JSON.stringify({ guests, states });
    planDue(run, guests, states, at(0));
    expect(JSON.stringify({ guests, states })).toBe(before);
  });

  it("shouldClose flips exactly at closesAt", () => {
    const guests = makeGuests(1);
    expect(plan(guests, {}, run.closesAt - 1).shouldClose).toBe(false);
    expect(plan(guests, {}, run.closesAt).shouldClose).toBe(true);
    expect(plan(guests, {}, run.closesAt + 1).shouldClose).toBe(true);
  });
});
