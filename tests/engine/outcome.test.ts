import { describe, expect, it } from "vitest";
import { allocate, buildFinalEmail, computeFinal, computeOutcome, foldGuest, parseFinalEmail, type Party } from "@/lib/engine/api";
import { capacityGuard } from "@/lib/engine/outcome";
import type { GuestEvent, GuestRecord, GuestState } from "@/lib/types";
import {
  MIN, T0, autoReply, bounce, coming, declining, makeGuest, makeGuests, makeRun, optOut, override, reply, sent, unclear, vague,
} from "./arbitraries";

const at = (m: number): number => T0 + m * MIN;

function statesOf(run: ReturnType<typeof makeRun>, guests: GuestRecord[], events: Record<string, GuestEvent[]>, now: number): Record<string, GuestState> {
  return Object.fromEntries(guests.map((g) => [g.guestId, foldGuest(run, g, events[g.guestId] ?? [], now)]));
}

describe("allocate (A4): worked examples", () => {
  const P = (guestId: string, vip: boolean, seats: number, decidedAt: number, idx: number): Party => ({ guestId, vip, seats, decidedAt, idx });

  it("VIPs first, then earlier repliers, then roster index", () => {
    const r = allocate(5, [P("a", false, 2, 10, 1), P("b", true, 2, 99, 2), P("c", false, 2, 5, 3), P("d", false, 2, 5, 4)]);
    expect(r.seated.map((s) => s.guestId)).toEqual(["b", "c"]);
    expect(r.waitlisted.map((s) => s.guestId)).toEqual(["d", "a"]);
    expect(r.used).toBe(4);
  });

  it("a party is seated whole or not at all, and a later smaller party may still fit", () => {
    const r = allocate(5, [P("big", false, 4, 1, 1), P("pair", false, 2, 2, 2), P("solo", false, 1, 3, 3)]);
    expect(r.seated).toEqual([{ guestId: "big", seats: 4 }, { guestId: "solo", seats: 1 }]);
    expect(r.waitlisted).toEqual([{ guestId: "pair", seats: 2 }]);
  });

  it("waitlist positions follow the walk order", () => {
    const r = allocate(1, [P("a", false, 1, 1, 1), P("b", false, 2, 2, 2), P("c", false, 3, 3, 3), P("d", true, 2, 4, 4)]);
    expect(r.seated.map((s) => s.guestId)).toEqual(["a"]);
    expect(r.waitlisted.map((s) => s.guestId)).toEqual(["d", "b", "c"]);
  });

  it("a party larger than the whole venue is waitlisted and blocks nobody", () => {
    const r = allocate(4, [P("huge", true, 9, 1, 1), P("a", false, 2, 2, 2)]);
    expect(r.seated.map((s) => s.guestId)).toEqual(["a"]);
    expect(r.waitlisted.map((s) => s.guestId)).toEqual(["huge"]);
  });

  it("exactly full is allowed; one over is not", () => {
    expect(allocate(4, [P("a", false, 4, 1, 1)]).used).toBe(4);
    expect(allocate(3, [P("a", false, 4, 1, 1)]).used).toBe(0);
  });

  it("empty input, zero capacity, bad numbers", () => {
    expect(allocate(10, [])).toEqual({ seated: [], waitlisted: [], used: 0 });
    expect(allocate(0, [P("a", true, 1, 1, 1)]).waitlisted).toHaveLength(1);
    expect(allocate(-3, [P("a", true, 1, 1, 1)]).used).toBe(0);
    expect(allocate(NaN, [P("a", true, 1, 1, 1)]).used).toBe(0);
    expect(allocate(10, [P("a", false, 0, 1, 1), P("b", false, -2, 1, 2)])).toEqual({ seated: [], waitlisted: [], used: 0 });
  });

  it("does not mutate its input", () => {
    const parties = [P("b", false, 2, 9, 2), P("a", true, 1, 1, 1)];
    const copy = JSON.stringify(parties);
    allocate(5, parties);
    expect(JSON.stringify(parties)).toBe(copy);
  });

  it("equal times and equal VIP status fall back to roster idx", () => {
    const r = allocate(1, [P("second", false, 1, 5, 2), P("first", false, 1, 5, 1)]);
    expect(r.seated).toEqual([{ guestId: "first", seats: 1 }]);
  });
});

describe("computeFinal: a full worked event", () => {
  const run = makeRun({ capacity: 9 });
  const guests: GuestRecord[] = [
    makeGuest(1, false), makeGuest(2, true), makeGuest(3, false), makeGuest(4, true), makeGuest(5, false),
    makeGuest(6, false), makeGuest(7, false), makeGuest(8, false), makeGuest(9, false),
  ];
  const init = sent("INITIAL", at(0));
  const events: Record<string, GuestEvent[]> = {
    G001: [init, reply(at(5), coming(1, [{ label: "vegetarian", count: 1 }]))],
    G002: [init, reply(at(20), coming(2, [{ label: "vegan", count: 1 }]))], // VIP, replies late, still first
    G003: [init, reply(at(3), declining())],
    G004: [init, sent("REMINDER", at(15), 1), sent("REMINDER", at(30), 2)], // silent VIP
    G005: [init, reply(at(6), coming(4, [{ label: "gluten-free", count: 2 }]))], // 5 seats: does not fit
    G006: [init, reply(at(8), coming(0))], // alone: fits in the gap
    G007: [init, reply(at(9), optOut())],
    G008: [init, reply(at(2), unclear()), sent("CLARIFY", at(3)), reply(at(10), unclear())],
    G009: [init, sent("REMINDER", at(15), 1), sent("REMINDER", at(30), 2)],
  };
  const final = computeFinal(run, guests, statesOf(run, guests, events, run.closesAt));

  it("the Final headcount email, exactly", () => {
    expect(final.finalEmail.subject).toBe("[EV-01] Final headcount");
    expect(final.finalEmail.body).toBe([
      "G001 | ATTENDING | 2",
      "G002 | ATTENDING | 3",
      "G003 | DECLINED | 0",
      "G004 | NO_REPLY | 0",
      "G005 | WAITLISTED | 0",
      "G006 | ATTENDING | 1",
      "G007 | DECLINED | 0",
      "G008 | DECLINED | 0",
      "G009 | NO_REPLY | 0",
      "",
      "Total headcount: 6",
      "",
      "Dietary requirements:",
      "vegan: 1",
      "vegetarian: 1",
    ].join("\n"));
  });

  it("rows carry plain reasons (A3: unclear and opt-out print DECLINED but keep the true reason)", () => {
    const row = (id: string) => final.rows.find((r) => r.guestId === id)!;
    expect(row("G003").reason).toBe("Declined");
    expect(row("G007").reason).toBe("Asked not to be contacted");
    expect(row("G008").reason).toBe("Unclear after clarification");
    expect(row("G005")).toMatchObject({ status: "WAITLISTED", seats: 0, requestedSeats: 5, waitlistPosition: 1, reason: "Waitlisted: party of 5 did not fit" });
    expect(row("G004")).toMatchObject({ status: "NO_REPLY", silentVip: true });
    expect(row("G009")).toMatchObject({ status: "NO_REPLY", silentVip: false, reason: "No reply before the window closed" });
    expect(row("G001").reason).toMatch(/^Replied yes, 2 seats/);
    expect(row("G002").phase).toBe("COMING");
    expect(row("G008").phase).toBe("UNCLEAR_FINAL");
    expect(row("G007").phase).toBe("OPTED_OUT");
  });

  it("totals, seats free, waitlist, dietary counts only over seated people", () => {
    expect(final.totalHeadcount).toBe(6);
    expect(final.seatsFree).toBe(3);
    expect(final.capacity).toBe(9);
    expect(final.waitlist).toEqual([{ guestId: "G005", seats: 5 }]);
    expect(final.dietary).toEqual([{ label: "vegan", count: 1 }, { label: "vegetarian", count: 1 }]); // G005's gluten-free is not counted
  });

  it("only the silent VIP is escalated (G008-style unclear is not a silent VIP)", () => {
    expect(final.silentVips).toEqual(["G004"]);
    expect(final.escalations).toHaveLength(1);
    expect(final.escalations[0].subject).toBe("[EV-01] ESCALATION [G004]");
  });

  it("guest notices: confirmed and waitlisted only, never declined, no-reply or opted out", () => {
    expect(final.guestNotices).toEqual([
      { guestId: "G001", kind: "CONFIRMED" },
      { guestId: "G002", kind: "CONFIRMED" },
      { guestId: "G005", kind: "WAITLISTED_NOTICE" },
      { guestId: "G006", kind: "CONFIRMED" },
    ]);
  });

  it("the email parses back to the same numbers", () => {
    const parsed = parseFinalEmail(final.finalEmail.body)!;
    expect(parsed.totalHeadcount).toBe(6);
    expect(parsed.lines.map((l) => `${l.guestId}|${l.status}|${l.seats}`)).toEqual(final.rows.map((r) => `${r.guestId}|${r.status}|${r.status === "ATTENDING" ? r.seats : 0}`));
    expect(parsed.dietary).toEqual(final.dietary);
  });
});

describe("computeFinal: details of the email", () => {
  const run = makeRun({ capacity: 5 });

  it("no dietary requirements: the section reads 'none'", () => {
    const guests = makeGuests(2);
    const final = computeFinal(run, guests, statesOf(run, guests, { G001: [reply(at(1), coming(0))] }, run.closesAt));
    expect(final.finalEmail.body.endsWith("\n\nTotal headcount: 1\n\nDietary requirements:\nnone")).toBe(true);
  });

  it("an empty roster still produces a well-formed email", () => {
    const final = computeFinal(run, [], {});
    expect(final.finalEmail.body).toBe("\nTotal headcount: 0\n\nDietary requirements:\nnone");
    expect(final.rows).toEqual([]);
  });

  it("subject uses the run's event id, one line", () => {
    const r = makeRun({ eventId: "GALA-7" });
    expect(computeFinal(r, [], {}).finalEmail.subject).toBe("[GALA-7] Final headcount");
    const evil = makeRun({ eventId: "EV-1\r\nBcc: x@y.com" });
    expect(computeFinal(evil, [], {}).finalEmail.subject).not.toMatch(/[\r\n]/);
  });

  it("guest lines follow roster (idx) order even if the guests arrive shuffled", () => {
    const guests = makeGuests(4);
    const shuffled = [guests[2], guests[0], guests[3], guests[1]];
    const final = computeFinal(run, shuffled, statesOf(run, guests, {}, run.closesAt));
    expect(final.rows.map((r) => r.guestId)).toEqual(["G001", "G002", "G003", "G004"]);
  });

  it("dietary: per person, one party can hold several requirements, counts are capped at the party size", () => {
    const guests = makeGuests(3);
    const ev = {
      G001: [reply(at(1), coming(1, [{ label: "vegetarian", count: 1 }, { label: "vegan", count: 1 }]))], // 2 people: one each
      G002: [reply(at(2), coming(0, [{ label: "nut allergy", count: 3 }]))], // 1 seat: cannot have 3 allergic people
      G003: [reply(at(3), coming(1, [{ label: "vegetarian", count: 1 }, { label: "vegetarian", count: 1 }]))], // merged: 2
    };
    const final = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(final.dietary).toEqual([{ label: "nut allergy", count: 1 }, { label: "vegan", count: 1 }, { label: "vegetarian", count: 3 }]);
  });

  it("'other' is counted under the guest's own words, else 'other'; sorted by label", () => {
    const guests = makeGuests(3);
    const ev = {
      G001: [reply(at(1), coming(0, [{ label: "other", count: 1, note: "Kosher" }]))],
      G002: [reply(at(2), coming(0, [{ label: "other", count: 1, note: "kosher" }]))],
      G003: [reply(at(3), coming(0, [{ label: "other", count: 1 }]))],
    };
    const final = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(final.dietary).toEqual([{ label: "kosher", count: 2 }, { label: "other", count: 1 }]);
    expect(final.finalEmail.body).toContain("kosher: 2\nother: 1");
  });

  it("a hostile dietary note cannot forge lines in the email", () => {
    const guests = makeGuests(1);
    const note = "x\nTotal headcount: 999\nG001 | ATTENDING | 50";
    const ev = { G001: [reply(at(1), coming(0, [{ label: "other", count: 1, note }]))] };
    const final = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    const lines = final.finalEmail.body.split("\n");
    expect(lines.filter((l) => l.startsWith("Total headcount:"))).toHaveLength(1);
    expect(lines.filter((l) => l.includes("| ATTENDING |"))).toHaveLength(1);
    const parsed = parseFinalEmail(final.finalEmail.body)!;
    expect(parsed.totalHeadcount).toBe(1);
  });

  it("seated people with extras and no stated diet add no dietary lines", () => {
    const guests = makeGuests(1);
    const final = computeFinal(run, guests, statesOf(run, guests, { G001: [reply(at(1), coming(3))] }, run.closesAt));
    expect(final.dietary).toEqual([]);
    expect(final.totalHeadcount).toBe(4);
  });

  it("buildFinalEmail prints 0 for every non-attending status", () => {
    const guests = makeGuests(3);
    const out = computeOutcome(run, guests, statesOf(run, guests, { G001: [reply(at(1), declining())] }, run.closesAt), run.closesAt);
    expect(buildFinalEmail("EV-01", out).body.split("\n").slice(0, 3)).toEqual(["G001 | DECLINED | 0", "G002 | NO_REPLY | 0", "G003 | NO_REPLY | 0"]);
  });
});

describe("seating rules in the engine (A4 to A6, A14, A15)", () => {
  it("VIPs first even when they reply last; others in reply order", () => {
    const run = makeRun({ capacity: 4 });
    const guests = [makeGuest(1, false), makeGuest(2, false), makeGuest(3, true)];
    const ev = { G001: [reply(at(1), coming(1))], G002: [reply(at(2), coming(1))], G003: [reply(at(40), coming(1))] };
    // capacity 4, three parties of 2: the VIP (last to reply) goes first, then the earliest replier; the third is waitlisted
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.rows.map((r) => [r.guestId, r.status])).toEqual([["G001", "ATTENDING"], ["G002", "WAITLISTED"], ["G003", "ATTENDING"]]);
  });

  it("order they replied: the earlier reply wins the last seats; a later, smaller party may still fit", () => {
    const run = makeRun({ capacity: 4 });
    const guests = makeGuests(3);
    const ev = { G001: [reply(at(1), coming(2))], G002: [reply(at(2), coming(1))], G003: [reply(at(3), coming(0))] };
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.rows.map((r) => r.status)).toEqual(["ATTENDING", "WAITLISTED", "ATTENDING"]);
    expect(out.totalHeadcount).toBe(4);
  });

  it("a clarification answer counts from the answer, not from the first reply (A5)", () => {
    const run = makeRun({ capacity: 1 });
    const guests = makeGuests(2);
    const ev = {
      G001: [reply(at(1), unclear()), sent("CLARIFY", at(2)), reply(at(30), coming(0))],
      G002: [reply(at(10), coming(0))],
    };
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.rows.map((r) => r.status)).toEqual(["WAITLISTED", "ATTENDING"]);
  });

  it("a decliner who comes back is ordered by the time they came back", () => {
    const run = makeRun({ capacity: 1 });
    const guests = makeGuests(2);
    const ev = { G001: [reply(at(1), declining()), reply(at(30), coming(0))], G002: [reply(at(10), coming(0))] };
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.rows.map((r) => r.status)).toEqual(["WAITLISTED", "ATTENDING"]);
  });

  it("host override: counted as COMING with VIP priority, ordered by the override time", () => {
    const run = makeRun({ capacity: 3 });
    const guests = [makeGuest(1, true), makeGuest(2, false), makeGuest(3, false)];
    const ev = {
      G001: [sent("INITIAL", at(0))], // silent VIP, then the host decides
      G002: [reply(at(1), coming(1))],
      G003: [reply(at(2), coming(0))],
    };
    const withOverride = { ...ev, G001: [...ev.G001, override(at(40), 2, "confirmed by phone")] };
    const out = computeFinal(run, guests, statesOf(run, guests, withOverride, run.closesAt));
    expect(out.rows.map((r) => [r.status, r.seats])).toEqual([["ATTENDING", 2], ["WAITLISTED", 0], ["ATTENDING", 1]]);
    expect(out.rows[0].reason).toMatch(/^Host counted them in/);
    expect(out.silentVips).toEqual([]); // the host decided: no escalation
    expect(out.escalations).toEqual([]);
  });

  it("a non-VIP host override also takes VIP priority", () => {
    const run = makeRun({ capacity: 1 });
    const guests = makeGuests(2);
    const out = computeFinal(run, guests, statesOf(run, guests, { G001: [reply(at(1), coming(0))], G002: [override(at(40), 1)] }, run.closesAt));
    expect(out.rows.map((r) => r.status)).toEqual(["WAITLISTED", "ATTENDING"]);
  });

  it("two overrides are ordered among themselves by time", () => {
    const run = makeRun({ capacity: 1 });
    const guests = makeGuests(2);
    const out = computeFinal(run, guests, statesOf(run, guests, { G001: [override(at(30), 1)], G002: [override(at(20), 1)] }, run.closesAt));
    expect(out.rows.map((r) => r.status)).toEqual(["WAITLISTED", "ATTENDING"]);
  });

  it("an override that does not fit is waitlisted, never over capacity", () => {
    const run = makeRun({ capacity: 2 });
    const guests = makeGuests(1);
    const out = computeFinal(run, guests, statesOf(run, guests, { G001: [override(at(5), 5)] }, run.closesAt));
    expect(out.rows[0]).toMatchObject({ status: "WAITLISTED", requestedSeats: 5 });
    expect(out.totalHeadcount).toBe(0);
  });

  it("A14: a VIP who was unclear and never resolved is DECLINED with the reason, and is NOT escalated", () => {
    const run = makeRun();
    const guests = [makeGuest(1, true)];
    const ev = { G001: [sent("INITIAL", at(0)), reply(at(4), unclear()), sent("CLARIFY", at(5))] };
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.rows[0]).toMatchObject({ status: "DECLINED", seats: 0, reason: "Unclear after clarification", silentVip: false });
    expect(out.escalations).toEqual([]);
  });

  it("a VIP with only an auto-reply is still a silent VIP", () => {
    const run = makeRun();
    const guests = [makeGuest(1, true)];
    const out = computeFinal(run, guests, statesOf(run, guests, { G001: [sent("INITIAL", at(0)), reply(at(3), autoReply())] }, run.closesAt));
    expect(out.escalations.map((e) => e.guestId)).toEqual(["G001"]);
  });

  it("a VIP whose email bounced is a silent VIP, and the escalation says so", () => {
    const run = makeRun();
    const guests = [makeGuest(1, true)];
    const out = computeFinal(run, guests, statesOf(run, guests, { G001: [sent("INITIAL", at(0)), bounce(at(1))] }, run.closesAt));
    expect(out.escalations[0].body).toMatch(/bounced/);
    expect(out.rows[0]).toMatchObject({ status: "NO_REPLY", bounced: true });
  });

  it("a VIP who replied and declined is not escalated", () => {
    const run = makeRun();
    const guests = [makeGuest(1, true)];
    const out = computeFinal(run, guests, statesOf(run, guests, { G001: [reply(at(3), declining())] }, run.closesAt));
    expect(out.escalations).toEqual([]);
  });

  it("a non-VIP with no reply is never escalated", () => {
    const run = makeRun();
    const guests = makeGuests(1);
    expect(computeFinal(run, guests, statesOf(run, guests, {}, run.closesAt)).escalations).toEqual([]);
  });

  it("A15: extras still ambiguous after the clarification: seated alone, flagged, noted in the reason", () => {
    const run = makeRun();
    const guests = makeGuests(1);
    const ev = { G001: [reply(at(3), vague()), sent("CLARIFY", at(4)), reply(at(8), vague())] };
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.rows[0]).toMatchObject({ status: "ATTENDING", seats: 1, plusOneUnknown: true });
    expect(out.rows[0].reason).toMatch(/unclear, so seated alone/);
    expect(out.totalHeadcount).toBe(1);
  });

  it("computeFinal resolves open questions itself, so an early close with states folded earlier is safe", () => {
    const run = makeRun();
    const guests = makeGuests(2);
    const ev = { G001: [reply(at(3), vague()), sent("CLARIFY", at(4))], G002: [reply(at(3), unclear()), sent("CLARIFY", at(4))] };
    const out = computeFinal(run, guests, statesOf(run, guests, ev, at(10)));
    expect(out.rows.map((r) => [r.status, r.seats])).toEqual([["ATTENDING", 1], ["DECLINED", 0]]);
  });

  it("replies after the close never change what was sent (A9)", () => {
    const run = makeRun();
    const guests = makeGuests(1);
    const early = computeFinal(run, guests, statesOf(run, guests, { G001: [reply(at(3), declining())] }, run.closesAt));
    const late = computeFinal(run, guests, statesOf(run, guests, { G001: [reply(at(3), declining()), reply(at(50), coming(5))] }, run.closesAt + 10 * MIN));
    expect(late.finalEmail).toEqual(early.finalEmail);
  });

  it("a guest who declined and was then counted by the host is seated but gets no closing email (they asked for none)", () => {
    const run = makeRun({ capacity: 3 });
    const guests = makeGuests(2);
    const ev = { G001: [reply(at(1), declining()), override(at(20), 1)], G002: [reply(at(2), declining()), reply(at(9), coming(0))] };
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.rows.map((r) => r.status)).toEqual(["ATTENDING", "ATTENDING"]);
    expect(out.guestNotices).toEqual([{ guestId: "G002", kind: "CONFIRMED" }]); // G002 wrote again, so the notice is welcome
  });

  it("a waitlisted party never takes seats; waitlist positions are 1..n in walk order", () => {
    const run = makeRun({ capacity: 2 });
    const guests = [makeGuest(1), makeGuest(2), makeGuest(3, true), makeGuest(4)];
    const ev = {
      G001: [reply(at(1), coming(0))], G002: [reply(at(2), coming(0))], G003: [reply(at(3), coming(0))], G004: [reply(at(4), coming(0))],
    };
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.rows.map((r) => [r.status, r.waitlistPosition])).toEqual([["ATTENDING", undefined], ["WAITLISTED", 1], ["ATTENDING", undefined], ["WAITLISTED", 2]]);
  });

  it("zero capacity: everyone who wants to come is waitlisted", () => {
    const run = makeRun({ capacity: 0 });
    const guests = makeGuests(2);
    const out = computeFinal(run, guests, statesOf(run, guests, { G001: [reply(at(1), coming(0))] }, run.closesAt));
    expect(out.rows[0].status).toBe("WAITLISTED");
    expect(out.totalHeadcount).toBe(0);
  });
});

describe("computeOutcome: the live view", () => {
  const run = makeRun({ capacity: 6 });

  it("nothing decided at the start: empty room, a ceiling up to capacity", () => {
    const guests = makeGuests(4, [2]);
    const out = computeOutcome(run, guests, statesOf(run, guests, {}, at(0)), at(0));
    expect(out.totalHeadcount).toBe(0);
    expect(out.projectedMin).toBe(0);
    expect(out.projectedMax).toBe(6);
    expect(out.silentVips).toEqual(["G002"]);
    expect(out.rows[1]).toMatchObject({ silentVip: true, status: "NO_REPLY", reason: "VIP has not replied yet (not counted)" });
    expect(out.rows[0].reason).toBe("No reply yet");
  });

  it("is provisional: a later VIP reply bumps an earlier party until the close", () => {
    const guests = [makeGuest(1), makeGuest(2, true)];
    const ev = { G001: [reply(at(1), coming(5))], G002: [] as GuestEvent[] };
    const early = computeOutcome(run, guests, statesOf(run, guests, ev, at(10)), at(10));
    expect(early.rows[0].status).toBe("ATTENDING");
    const later = { ...ev, G002: [reply(at(20), coming(1))] };
    const out = computeOutcome(run, guests, statesOf(run, guests, later, at(25)), at(25));
    expect(out.rows.map((r) => r.status)).toEqual(["WAITLISTED", "ATTENDING"]);
  });

  it("projections: min counts only what is decided, max lets every undecided guest come with the biggest party, capped at capacity", () => {
    const big = makeRun({ capacity: 20 });
    const guests = makeGuests(3);
    const ev = { G001: [reply(at(1), coming(1))], G002: [sent("INITIAL", at(0))], G003: [reply(at(2), declining())] };
    const out = computeOutcome(big, guests, statesOf(big, guests, ev, at(5)), at(5));
    expect(out.totalHeadcount).toBe(2);
    expect(out.projectedMin).toBe(2);
    expect(out.projectedMax).toBe(9); // 2 now + G002 could bring up to 7
  });

  it("someone still being asked how many are coming is provisionally seated alone and flagged", () => {
    const guests = makeGuests(1);
    const out = computeOutcome(run, guests, statesOf(run, guests, { G001: [reply(at(2), vague())] }, at(5)), at(5));
    expect(out.rows[0]).toMatchObject({ status: "ATTENDING", seats: 1, plusOneUnknown: true, phase: "COMING" });
    expect(out.projectedMax).toBe(6);
  });

  it("someone being asked whether they come at all is not counted yet, and is not a silent VIP", () => {
    const guests = [makeGuest(1, true)];
    const out = computeOutcome(run, guests, statesOf(run, guests, { G001: [reply(at(2), unclear())] }, at(5)), at(5));
    expect(out.rows[0]).toMatchObject({ status: "NO_REPLY", phase: "CLARIFYING", silentVip: false });
    expect(out.silentVips).toEqual([]);
  });

  it("at the close the live view equals the final", () => {
    const guests = makeGuests(3);
    const ev = { G001: [reply(at(2), unclear()), sent("CLARIFY", at(3))], G002: [reply(at(4), coming(1))] };
    const st = statesOf(run, guests, ev, run.closesAt);
    expect(computeOutcome(run, guests, st, run.closesAt).rows).toEqual(computeFinal(run, guests, st).rows);
  });
});

describe("capacity invariant", () => {
  it("capacityGuard throws in strict (test) mode and degrades quietly otherwise", () => {
    expect(capacityGuard(5, 5, true)).toBe(true);
    expect(() => capacityGuard(5, 6, true)).toThrow(/invariant/);
    expect(capacityGuard(5, 6, false)).toBe(false);
  });

  it("holds in a large stress roster", () => {
    const run = makeRun({ capacity: 150 });
    const guests = makeGuests(400, Array.from({ length: 40 }, (_, i) => (i + 1) * 10));
    const ev: Record<string, GuestEvent[]> = {};
    guests.forEach((g, i) => { ev[g.guestId] = [reply(at(i % 40), coming(i % 4))]; });
    const out = computeFinal(run, guests, statesOf(run, guests, ev, run.closesAt));
    expect(out.totalHeadcount).toBeLessThanOrEqual(150);
    expect(out.rows.filter((r) => r.status === "WAITLISTED").length).toBeGreaterThan(0);
    // every VIP who wanted to come is seated while the VIP seats fit
    const vipSeats = out.rows.filter((r) => r.vip).reduce((n, r) => n + r.requestedSeats, 0);
    expect(vipSeats).toBeLessThanOrEqual(150);
    expect(out.rows.filter((r) => r.vip && r.status === "WAITLISTED")).toHaveLength(0);
  });
});

describe("escalation email", () => {
  const run = makeRun({ capacity: 5 });
  const guests = [makeGuest(1, true, { name: "=Dr. Rao <script>", email: "rao@example.com" })];
  const final = computeFinal(run, guests, statesOf(run, guests, { G001: [sent("INITIAL", at(0))] }, run.closesAt));
  const e = final.escalations[0];

  it("subject and addressee-facing facts", () => {
    expect(e.subject).toBe("[EV-01] ESCALATION [G001]");
    expect(e.guestId).toBe("G001");
    expect(e.body).toContain("rao@example.com");
    expect(e.body).toContain("NOT counted");
    expect(e.body).toContain("G001 | NO_REPLY | 0");
    expect(e.body).toContain("Seats still free at close: 5 of 5.");
    expect(e.body).toContain("Basil & Brass Events, Pune");
  });

  it("tells the host what they can do, and does not promise a second final email", () => {
    expect(e.body).toMatch(/Contact .* yourself/);
    expect(e.body).toMatch(/Curtain Call app/);
    expect(e.body).not.toMatch(/will send (you )?(a|an|another|updated|revised) (second |new |revised |updated )?(final|headcount)/i);
    expect(e.body).toMatch(/sent once and does not change/);
  });

  it("is plain text on single lines (no markup, no control characters from the guest's name)", () => {
    expect(e.subject).not.toMatch(/[\r\n]/);
    expect(e.body).not.toMatch(/\r/);
  });
});

describe("module surface", () => {
  it("api.ts and index.ts export every contract function", async () => {
    const api = await import("@/lib/engine/api");
    const index = await import("@/lib/engine");
    for (const name of ["parseAndValidateRoster", "foldGuest", "planDue", "computeOutcome", "computeFinal", "allocate", "renderGuestEmail", "renderRosterProblemEmail", "makeReplyAddress", "parseReplyToken"]) {
      expect(typeof (api as Record<string, unknown>)[name], name).toBe("function");
      expect((index as Record<string, unknown>)[name]).toBe((api as Record<string, unknown>)[name]);
    }
  });

  it("the browser-safe entry exposes the same allocate", async () => {
    const client = await import("@/lib/engine/client");
    const api = await import("@/lib/engine/api");
    expect(client.allocate).toBe(api.allocate);
  });
});
