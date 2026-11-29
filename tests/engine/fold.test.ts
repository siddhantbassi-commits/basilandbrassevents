import { describe, expect, it } from "vitest";
import { clarifyAboutOf, foldGuest } from "@/lib/engine/api";
import type { GuestEvent } from "@/lib/types";
import {
  MIN, T0, autoReply, bounce, coming, declining, makeGuest, makeRun, optOut, override, reading, reply, sent, unclear, vague,
} from "./arbitraries";

const run = makeRun(); // gap 15, window 45: closes at T0 + 45 min
const g = makeGuest(1);
const at = (m: number): number => T0 + m * MIN;
const fold = (events: GuestEvent[], nowMin = 30) => foldGuest(run, g, events, at(nowMin));

describe("foldGuest: basics", () => {
  it("no events: not contacted", () => {
    expect(fold([])).toEqual({
      guestId: "G001", phase: "NOT_CONTACTED", initialSent: false, remindersSent: 0, clarificationsSent: 0, seats: 0,
      plusOneUnknown: false, decidedAt: null, dietary: [], lastReplyAt: null, everReplied: false, bounced: false,
      doNotContact: false, hostOverride: null,
    });
  });

  it("initial sent: awaiting", () => {
    const s = fold([sent("INITIAL", at(0))]);
    expect(s.phase).toBe("AWAITING");
    expect(s.initialSent).toBe(true);
  });

  it("counts reminders by the highest number sent and clarifications by distinct sends", () => {
    const s = fold([sent("INITIAL", at(0)), sent("REMINDER", at(15), 1), sent("REMINDER", at(30), 2)], 31);
    expect(s.remindersSent).toBe(2);
    expect(fold([sent("REMINDER", at(15), 1), sent("REMINDER", at(16), 1)]).remindersSent).toBe(1);
    expect(fold([sent("REMINDER", at(30), 2)]).remindersSent).toBe(2); // a catch-up reminder uses both slots
    expect(fold([sent("CLARIFY", at(5), 1)]).clarificationsSent).toBe(1);
  });

  it("does not mutate its input and sorts out-of-order events", () => {
    const events = [reply(at(10), declining()), sent("INITIAL", at(0))];
    const copy = JSON.stringify(events);
    const s = fold(events);
    expect(JSON.stringify(events)).toBe(copy);
    expect(s.phase).toBe("DECLINED");
    expect(s.initialSent).toBe(true);
  });
});

describe("foldGuest: readings to phases", () => {
  it("COMING with no extras: one seat; decidedAt is the reply's time", () => {
    const s = fold([sent("INITIAL", at(0)), reply(at(7), coming(0))]);
    expect(s).toMatchObject({ phase: "COMING", seats: 1, decidedAt: at(7), lastReplyAt: at(7), everReplied: true, plusOneUnknown: false, doNotContact: false });
  });

  it.each([[1, 2], [2, 3], [6, 7]])("COMING with %i extra gives %i seats", (extra, seats) => {
    expect(fold([reply(at(5), coming(extra))]).seats).toBe(seats);
  });

  it("DECLINING: declined, nobody to contact, no seats", () => {
    const s = fold([sent("INITIAL", at(0)), reply(at(3), declining())]);
    expect(s).toMatchObject({ phase: "DECLINED", seats: 0, doNotContact: true, decidedAt: at(3) });
  });

  it("OPT_OUT: opted out and do-not-contact", () => {
    const s = fold([reply(at(3), optOut())]);
    expect(s).toMatchObject({ phase: "OPTED_OUT", doNotContact: true, seats: 0 });
  });

  it("an opt-out is honoured even when the model is unsure", () => {
    const s = fold([reply(at(3), reading({ intent: "OPT_OUT", confidence: 0.2 }))]);
    expect(s.phase).toBe("OPTED_OUT");
  });

  it("UNCLEAR: asks once (clarifying, nothing decided yet)", () => {
    const s = fold([sent("INITIAL", at(0)), reply(at(4), unclear())]);
    expect(s).toMatchObject({ phase: "CLARIFYING", decidedAt: null, seats: 0, plusOneUnknown: false, everReplied: true });
    expect(clarifyAboutOf(s)).toBe("ATTENDANCE");
  });

  it.each([[0.59], [0.3], [0]])("COMING below the confidence threshold (%d) is treated as unclear", (c) => {
    expect(fold([reply(at(4), reading({ intent: "COMING", extraSeats: 0, confidence: c }))]).phase).toBe("CLARIFYING");
  });

  it("confidence exactly 0.6 is enough", () => {
    expect(fold([reply(at(4), reading({ intent: "COMING", extraSeats: 0, confidence: 0.6 }))]).phase).toBe("COMING");
  });

  it("a low-confidence DECLINING is unclear, not a decline", () => {
    expect(fold([reply(at(4), reading({ intent: "DECLINING", extraSeats: null, confidence: 0.4 }))]).phase).toBe("CLARIFYING");
  });

  it.each([
    ["ambiguous flag", reading({ extraSeats: 2, extraSeatsAmbiguous: true })],
    ["unknown", reading({ extraSeats: null })],
    ["above the maximum", reading({ extraSeats: 7 })],
    ["negative", reading({ extraSeats: -1 })],
    ["fractional", reading({ extraSeats: 1.5 })],
  ])("COMING with extras %s: one question about plus-ones", (_n, r) => {
    const s = fold([reply(at(4), r)]);
    expect(s).toMatchObject({ phase: "CLARIFYING", plusOneUnknown: true, seats: 1, decidedAt: null });
    expect(clarifyAboutOf(s)).toBe("PLUS_ONES");
  });

  it("AUTO_REPLY is not a reply: still awaiting, no reply recorded", () => {
    const s = fold([sent("INITIAL", at(0)), reply(at(2), autoReply())]);
    expect(s).toMatchObject({ phase: "AWAITING", everReplied: false, lastReplyAt: null });
  });

  it("a bounce marks the guest but leaves the status alone (A11)", () => {
    const s = fold([sent("INITIAL", at(0)), bounce(at(1))]);
    expect(s).toMatchObject({ phase: "AWAITING", bounced: true, everReplied: false });
  });
});

describe("foldGuest: the one clarification", () => {
  it("unclear, clarify sent, unclear again: UNCLEAR_FINAL (not attending)", () => {
    const s = fold([sent("INITIAL", at(0)), reply(at(4), unclear()), sent("CLARIFY", at(5)), reply(at(9), unclear())]);
    expect(s).toMatchObject({ phase: "UNCLEAR_FINAL", seats: 0, decidedAt: at(9), clarificationsSent: 1, doNotContact: false });
  });

  it("two unclear replies before the clarification goes out still need that one clarification", () => {
    const s = fold([reply(at(4), unclear()), reply(at(5), unclear())]);
    expect(s.phase).toBe("CLARIFYING");
  });

  it("unclear, clarify, then a clear yes: COMING; decidedAt counts from the clarification answer (A5)", () => {
    const s = fold([reply(at(4), unclear()), sent("CLARIFY", at(5)), reply(at(12), coming(1))]);
    expect(s).toMatchObject({ phase: "COMING", seats: 2, decidedAt: at(12) });
  });

  it("unclear, clarify, then a decline: DECLINED", () => {
    expect(fold([reply(at(4), unclear()), sent("CLARIFY", at(5)), reply(at(12), declining())]).phase).toBe("DECLINED");
  });

  it("unclear, clarify, nothing more by the close: not attending", () => {
    const s = foldGuest(run, g, [reply(at(4), unclear()), sent("CLARIFY", at(5))], run.closesAt);
    expect(s.phase).toBe("UNCLEAR_FINAL");
  });

  it("unclear and no clarification ever sent, window closes: still not attending", () => {
    expect(foldGuest(run, g, [reply(at(4), unclear())], run.closesAt).phase).toBe("UNCLEAR_FINAL");
  });

  it("vague extras, clarify, clear number: COMING with that many, decidedAt from the answer", () => {
    const s = fold([reply(at(4), vague()), sent("CLARIFY", at(5)), reply(at(10), coming(2))]);
    expect(s).toMatchObject({ phase: "COMING", seats: 3, plusOneUnknown: false, decidedAt: at(10) });
  });

  it("vague extras, clarify, vague again: seated alone and flagged (A15)", () => {
    const s = fold([reply(at(4), vague()), sent("CLARIFY", at(5)), reply(at(10), vague())]);
    expect(s).toMatchObject({ phase: "COMING", seats: 1, plusOneUnknown: true, decidedAt: at(10) });
  });

  it("vague extras, clarify, an unclear answer: still seated alone and flagged", () => {
    const s = fold([reply(at(4), vague()), sent("CLARIFY", at(5)), reply(at(10), unclear())]);
    expect(s).toMatchObject({ phase: "COMING", seats: 1, plusOneUnknown: true, decidedAt: at(10) });
  });

  it("vague extras, no answer by the close: seated alone, flagged, ordered by the time of their first reply", () => {
    const s = foldGuest(run, g, [reply(at(4), vague()), sent("CLARIFY", at(5))], run.closesAt);
    expect(s).toMatchObject({ phase: "COMING", seats: 1, plusOneUnknown: true, decidedAt: at(4) });
  });

  it("vague extras before any clarification went out: still waiting, no state change from a later unclear one", () => {
    const s = fold([reply(at(4), vague()), reply(at(5), unclear())]);
    expect(s.phase).toBe("CLARIFYING");
    expect(s.plusOneUnknown).toBe(true);
  });

  it("an attendance clarification answered 'yes, bringing the family' leaves extras vague: seated alone, flagged", () => {
    const s = fold([reply(at(4), unclear()), sent("CLARIFY", at(5)), reply(at(10), vague())]);
    expect(s).toMatchObject({ phase: "COMING", seats: 1, plusOneUnknown: true });
  });
});

describe("foldGuest: later replies and overrides (A10)", () => {
  it("a newer resolving reply overrides an older one", () => {
    expect(fold([reply(at(3), coming(1)), reply(at(8), declining())]).phase).toBe("DECLINED");
    const s = fold([reply(at(3), coming(1)), reply(at(8), coming(3))]);
    expect(s).toMatchObject({ seats: 4, decidedAt: at(8) });
  });

  it("a decliner who writes again inside the window is counted, and is emailable only for the closing notice", () => {
    const s = fold([reply(at(3), declining()), reply(at(8), coming(0))]);
    expect(s).toMatchObject({ phase: "COMING", seats: 1, doNotContact: false, decidedAt: at(8) });
  });

  it("an opted-out guest who then says they are coming is counted", () => {
    expect(fold([reply(at(3), optOut()), reply(at(8), coming(1))])).toMatchObject({ phase: "COMING", seats: 2, doNotContact: false });
  });

  it("an opt-out after a yes removes them and stops all email", () => {
    expect(fold([reply(at(3), coming(1)), reply(at(8), optOut())])).toMatchObject({ phase: "OPTED_OUT", seats: 0, doNotContact: true });
  });

  it("a decliner who says 'coming, bringing the family' is seated alone straight away: there is nobody to ask", () => {
    const s = fold([reply(at(3), declining()), reply(at(8), vague())]);
    expect(s).toMatchObject({ phase: "COMING", seats: 1, plusOneUnknown: true, decidedAt: at(8) });
  });

  it("an unclear reply never overrides a resolved answer", () => {
    expect(fold([reply(at(3), coming(1)), reply(at(8), unclear())])).toMatchObject({ phase: "COMING", seats: 2, decidedAt: at(3) });
    expect(fold([reply(at(3), declining()), reply(at(8), unclear())]).phase).toBe("DECLINED");
  });

  it("only a newer reply wins, not a later one in the list: order is by time", () => {
    const s = fold([reply(at(9), declining()), reply(at(3), coming(1))]);
    expect(s.phase).toBe("DECLINED");
  });

  it("host override: COMING with the stated seats, decidedAt is the override time", () => {
    const s = fold([sent("INITIAL", at(0)), override(at(20), 2, "VIP, confirmed by phone")]);
    expect(s).toMatchObject({ phase: "COMING", seats: 2, decidedAt: at(20), everReplied: false, hostOverride: { seats: 2, reason: "VIP, confirmed by phone", at: at(20) } });
  });

  it("an override with fewer than one seat is ignored", () => {
    expect(fold([override(at(20), 0)]).phase).toBe("NOT_CONTACTED");
    expect(fold([override(at(20), -3)]).hostOverride).toBeNull();
  });

  it("the guest's own later decline supersedes the host override", () => {
    const s = fold([override(at(20), 2), reply(at(25), declining())]);
    expect(s).toMatchObject({ phase: "DECLINED", hostOverride: null });
  });

  it("the guest's own later clear answer replaces the override", () => {
    const s = fold([override(at(20), 2), reply(at(25), coming(0))]);
    expect(s).toMatchObject({ phase: "COMING", seats: 1, hostOverride: null, decidedAt: at(25) });
  });

  it("a vague or unclear reply after an override leaves the host's count standing", () => {
    expect(fold([override(at(20), 3), reply(at(25), vague())])).toMatchObject({ seats: 3, hostOverride: { seats: 3, reason: "host decision", at: at(20) } });
    expect(fold([override(at(20), 3), reply(at(25), unclear())]).seats).toBe(3);
  });

  it("an override replaces an earlier decline", () => {
    const s = fold([reply(at(5), declining()), override(at(20), 1)]);
    expect(s.phase).toBe("COMING");
  });
});

describe("foldGuest: time (A9, A13)", () => {
  it("replies after the close never change the answer", () => {
    const events = [reply(at(10), coming(1)), reply(at(50), declining())];
    expect(foldGuest(run, g, events, at(60))).toMatchObject({ phase: "COMING", seats: 2 });
    expect(foldGuest(run, g, events, run.closesAt + 10 * MIN).lastReplyAt).toBe(at(10));
  });

  it("a reply exactly at the close counts", () => {
    expect(foldGuest(run, g, [reply(run.closesAt, coming(0))], run.closesAt).phase).toBe("COMING");
  });

  it("a reply one millisecond after the close does not", () => {
    const s = foldGuest(run, g, [sent("INITIAL", at(0)), reply(run.closesAt + 1, coming(0))], run.closesAt + 5);
    expect(s.phase).toBe("AWAITING");
    expect(s.everReplied).toBe(false);
  });

  it("replies after `now` are not yet known (and an early close at `now` ignores what came later)", () => {
    const events = [reply(at(10), coming(0)), reply(at(20), declining())];
    expect(fold(events, 15).phase).toBe("COMING");
    expect(fold(events, 25).phase).toBe("DECLINED");
  });

  it("host overrides after the close are ignored", () => {
    expect(foldGuest(run, g, [override(run.closesAt + 1, 2)], run.closesAt + 5).hostOverride).toBeNull();
  });

  it("an open clarification is resolved only once the window has closed", () => {
    const events = [reply(at(4), unclear()), sent("CLARIFY", at(5))];
    expect(fold(events, 44).phase).toBe("CLARIFYING");
    expect(foldGuest(run, g, events, run.closesAt).phase).toBe("UNCLEAR_FINAL");
  });
});

describe("foldGuest: dietary needs", () => {
  const veg = [{ label: "vegetarian", count: 1 }];
  const vegan = [{ label: "vegan", count: 2 }];

  it("takes the dietary list of the last COMING reading that states one", () => {
    const s = fold([reply(at(3), coming(1, veg)), reply(at(8), coming(1, vegan))]);
    expect(s.dietary).toEqual(vegan);
  });

  it("keeps the earlier list when the latest answer does not mention diet (for example, a clarification answer)", () => {
    const s = fold([reply(at(3), vague(veg)), sent("CLARIFY", at(4)), reply(at(8), coming(1))]);
    expect(s.dietary).toEqual(veg);
  });

  it("a declined or unclear guest carries no dietary list", () => {
    expect(fold([reply(at(3), coming(1, veg)), reply(at(8), declining())]).dietary).toEqual([]);
    expect(fold([reply(at(3), unclear())]).dietary).toEqual([]);
  });

  it("normalises unknown labels and drops empty or non-positive items", () => {
    const s = fold([reply(at(3), coming(0, [
      { label: "pure veg", count: 1 },
      { label: "vegetarian", count: 0 },
      { label: "kosher", count: 2 },
      { label: "other", count: 1, note: "  no\non ion\t " },
    ]))]);
    expect(s.dietary).toEqual([
      { label: "vegetarian", count: 1 },
      { label: "other", count: 2, note: "kosher" },
      { label: "other", count: 1, note: "no on ion" },
    ]);
  });
});
