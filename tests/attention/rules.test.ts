import { describe, expect, it } from "vitest";
import { ATTENTION_KINDS, THRESHOLDS, compareAttention, countAttention, deriveAttention, wordsForDuration, type AttentionItem, type AttentionMessage, type AttentionRun } from "@/lib/attention/rules";
import type { GuestRow, RunPhase, RunView } from "@/lib/types";
import { BASE_NOW, RUN_A, gRow, makeView } from "./builders";

const MIN = 60_000;
const NOW = BASE_NOW;
const run = (view: RunView, messages: AttentionMessage[] = []): AttentionRun => ({ view, messages });
const derive = (runs: AttentionRun[], unmatched: AttentionMessage[] = [], now = NOW) => deriveAttention({ runs, unmatched }, now);
const of = (items: AttentionItem[], kind: string) => items.filter((i) => i.kind === kind);
const msg = (over: Partial<AttentionMessage> = {}): AttentionMessage => ({ id: "m1", runId: RUN_A, guestId: null, direction: "OUT", kind: "FINAL_HEADCOUNT", status: "failed", at: NOW - 10 * MIN, ...over });

describe("SILENT_VIP", () => {
  const vip = gRow("G1", { vip: true, silentVip: true, status: "NO_REPLY", phase: "AWAITING" });
  it("is soon while the window is far off", () => {
    const items = of(derive([run(makeView({ rows: [vip], closesInMs: 3 * 60 * MIN }))]), "SILENT_VIP");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ severity: "soon", guestId: "G1", runId: RUN_A, dueAt: NOW + 3 * 60 * MIN });
    expect(items[0]!.href).toBe(`/events/${RUN_A}#guests`);
  });
  it("is urgent at exactly 60 minutes and below, soon at 61", () => {
    expect(of(derive([run(makeView({ rows: [vip], closesInMs: 60 * MIN }))]), "SILENT_VIP")[0]!.severity).toBe("urgent");
    expect(of(derive([run(makeView({ rows: [vip], closesInMs: 20 * MIN }))]), "SILENT_VIP")[0]!.severity).toBe("urgent");
    expect(of(derive([run(makeView({ rows: [vip], closesInMs: 61 * MIN }))]), "SILENT_VIP")[0]!.severity).toBe("soon");
  });
  it("is urgent when the window is due but the tick has not closed it yet", () => {
    expect(of(derive([run(makeView({ rows: [vip], closesInMs: -5 * MIN }))]), "SILENT_VIP")[0]!.severity).toBe("urgent");
  });
  it("ignores ordinary silent guests and runs that are not open", () => {
    const plain = gRow("G2", { status: "NO_REPLY", phase: "AWAITING" });
    expect(of(derive([run(makeView({ rows: [plain] }))]), "SILENT_VIP")).toHaveLength(0);
    expect(of(derive([run(makeView({ rows: [vip], phase: "CLOSED", closedAgoMs: MIN }))]), "SILENT_VIP")).toHaveLength(0);
  });
  it("collapses into one summary beyond five VIPs", () => {
    const rows = Array.from({ length: 6 }, (_, i) => gRow(`V${i}`, { vip: true, silentVip: true, status: "NO_REPLY", phase: "AWAITING" }));
    const items = of(derive([run(makeView({ rows }))]), "SILENT_VIP");
    expect(items).toHaveLength(1);
    expect(items[0]!.id).toBe(`SILENT_VIP:${RUN_A}:many`);
    expect(items[0]!.guestId).toBeUndefined();
  });
  it("uses real time under the demo clock", () => {
    // 3 virtual hours left at 600x is 18 real seconds: urgent.
    const v = makeView({ rows: [vip], closesInMs: 3 * 60 * MIN, clockSpeed: 600 });
    expect(of(derive([run(v)]), "SILENT_VIP")[0]!.severity).toBe("urgent");
    const far = makeView({ rows: [vip], closesInMs: 3 * 60 * MIN, clockSpeed: 1 });
    expect(of(derive([run(far)]), "SILENT_VIP")[0]!.severity).toBe("soon");
  });
});

describe("CLOSING_SOON", () => {
  const silent = gRow("G1", { status: "NO_REPLY", phase: "AWAITING" });
  it("appears within 60 minutes with undecided guests, as soon", () => {
    const items = of(derive([run(makeView({ rows: [silent], closesInMs: 45 * MIN }))]), "CLOSING_SOON");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ severity: "soon", id: `CLOSING_SOON:${RUN_A}` });
    expect(items[0]!.detail).toContain("45 minutes");
  });
  it("is urgent within 15 minutes and when already due", () => {
    expect(of(derive([run(makeView({ rows: [silent], closesInMs: 15 * MIN }))]), "CLOSING_SOON")[0]!.severity).toBe("urgent");
    expect(of(derive([run(makeView({ rows: [silent], closesInMs: 16 * MIN }))]), "CLOSING_SOON")[0]!.severity).toBe("soon");
    expect(of(derive([run(makeView({ rows: [silent], closesInMs: 0 }))]), "CLOSING_SOON")[0]!.severity).toBe("urgent");
  });
  it("is absent beyond 60 minutes, when nobody is undecided, or when the run is not open", () => {
    expect(of(derive([run(makeView({ rows: [silent], closesInMs: 61 * MIN }))]), "CLOSING_SOON")).toHaveLength(0);
    expect(of(derive([run(makeView({ rows: [gRow("G1", { status: "ATTENDING", phase: "COMING", seats: 1 })], closesInMs: 10 * MIN }))]), "CLOSING_SOON")).toHaveLength(0);
    expect(of(derive([run(makeView({ rows: [silent], phase: "CLOSING", closesInMs: -1 }))]), "CLOSING_SOON")).toHaveLength(0);
  });
});

describe("BOUNCED_ADDRESS", () => {
  const b = gRow("G1", { status: "NO_REPLY", phase: "AWAITING", bounced: true });
  it("is soon for a live run and heads-up shortly after close", () => {
    expect(of(derive([run(makeView({ rows: [b] }))]), "BOUNCED_ADDRESS")[0]!.severity).toBe("soon");
    expect(of(derive([run(makeView({ rows: [b], phase: "CLOSED", closedAgoMs: 3_600_000 }))]), "BOUNCED_ADDRESS")[0]!.severity).toBe("heads-up");
  });
  it("is gone 48 hours after close, and when the guest answered another way", () => {
    expect(of(derive([run(makeView({ rows: [b], phase: "CLOSED", closedAgoMs: THRESHOLDS.recentClosedMs + MIN }))]), "BOUNCED_ADDRESS")).toHaveLength(0);
    const answered = gRow("G1", { status: "ATTENDING", phase: "COMING", seats: 1, bounced: true });
    expect(of(derive([run(makeView({ rows: [answered] }))]), "BOUNCED_ADDRESS")).toHaveLength(0);
  });
});

describe("SEND_FAILED", () => {
  it("a closed run whose Final headcount failed is urgent, even long after close", () => {
    const v = makeView({ rows: [], phase: "CLOSED", closedAgoMs: 30 * 24 * 3_600_000 });
    const items = derive([run(v, [msg()])]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "SEND_FAILED", severity: "urgent", id: `SEND_FAILED:${RUN_A}:FINAL_HEADCOUNT` });
  });
  it("a failed ESCALATION is urgent and names the VIP", () => {
    const v = makeView({ rows: [gRow("G9", { name: "Dev Malhotra", vip: true })], phase: "CLOSED", closedAgoMs: MIN });
    const items = derive([run(v, [msg({ id: "e1", kind: "ESCALATION", guestId: "G9" })])]);
    expect(items[0]).toMatchObject({ severity: "urgent", guestId: "G9", guestName: "Dev Malhotra" });
    expect(items[0]!.title).toContain("Dev Malhotra");
  });
  it("a queued host mail is only a problem after five minutes", () => {
    const v = makeView({ rows: [], phase: "CLOSING", closesInMs: -MIN });
    expect(derive([run(v, [msg({ status: "queued", at: NOW - 4 * MIN })])])).toHaveLength(0);
    expect(derive([run(v, [msg({ status: "queued", at: NOW - 6 * MIN })])])[0]!.severity).toBe("urgent");
  });
  it("guest mail is grouped into one item, soon while open", () => {
    const v = makeView({ rows: [gRow("G1"), gRow("G2")] });
    const items = of(derive([run(v, [msg({ id: "a", kind: "REMINDER", guestId: "G1", error: "SMTP down" }), msg({ id: "b", kind: "INITIAL", guestId: "G2" })])]), "SEND_FAILED");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ severity: "soon", id: `SEND_FAILED:${RUN_A}:guests` });
    expect(items[0]!.title).toContain("2 guest emails");
  });
  it("deliberately cancelled messages and sent ones are not failures", () => {
    const v = makeView({ rows: [gRow("G1")] });
    const cancelled = ["The guest asked not to be contacted, so this email was never sent", "The RSVP window closed before this was sent", "The guest replied before this reminder was sent", "Run was cancelled before this was sent"];
    const ms = cancelled.map((error, i) => msg({ id: `c${i}`, kind: "REMINDER", guestId: "G1", error }));
    expect(derive([run(v, [...ms, msg({ id: "s", status: "sent" }), msg({ id: "i", direction: "IN", status: "failed" })])])).toHaveLength(0);
  });
  it("old closed runs drop guest mail but keep host mail", () => {
    const v = makeView({ rows: [gRow("G1")], phase: "CLOSED", closedAgoMs: THRESHOLDS.recentClosedMs + MIN });
    const items = derive([run(v, [msg({ id: "a", kind: "CONFIRMED", guestId: "G1" }), msg({ id: "b" })])]);
    expect(items.map((i) => i.id)).toEqual([`SEND_FAILED:${RUN_A}:FINAL_HEADCOUNT`]);
  });
});

describe("UNMATCHED_REPLY", () => {
  const um = (id: string, ageMs: number, over: Partial<AttentionMessage> = {}): AttentionMessage => ({ id, runId: null, guestId: null, direction: "IN", kind: "REPLY", status: "received", at: NOW - ageMs, ...over });
  it("is soon for a day, heads-up until a week, then gone", () => {
    const items = derive([], [um("a", MIN), um("b", 2 * 24 * 3_600_000), um("c", 8 * 24 * 3_600_000)]);
    expect(items.map((i) => [i.id, i.severity])).toEqual([["UNMATCHED_REPLY:a", "soon"], ["UNMATCHED_REPLY:b", "heads-up"]]);
    expect(items[0]).toMatchObject({ runId: null, href: "/mail" });
  });
  it("skips outbound, ignored and bounce mail", () => {
    expect(derive([], [um("a", MIN, { direction: "OUT" }), um("b", MIN, { status: "ignored" }), um("c", MIN, { kind: "BOUNCE" })])).toHaveLength(0);
  });
  it("collapses beyond ten", () => {
    const items = derive([], Array.from({ length: 13 }, (_, i) => um(`m${i}`, (i + 1) * MIN)));
    expect(items).toHaveLength(11);
    expect(items[10]!.id).toBe("UNMATCHED_REPLY:more");
  });
  it("counts replies inside a run that matched no guest", () => {
    const items = of(derive([run(makeView({ rows: [], unmatchedReplies: 2 }))]), "UNMATCHED_REPLY");
    expect(items[0]).toMatchObject({ severity: "soon", href: `/events/${RUN_A}#mail` });
  });
});

describe("UNCLEAR_STUCK", () => {
  it("separates final from still-waiting guests with distinct ids", () => {
    const rows = [gRow("G1", { phase: "UNCLEAR_FINAL", status: "DECLINED" }), gRow("G2", { phase: "CLARIFYING", status: "NO_REPLY" })];
    const items = of(derive([run(makeView({ rows, closesInMs: 5 * 60 * MIN }))]), "UNCLEAR_STUCK");
    expect(items.map((i) => [i.guestId, i.severity]).sort()).toEqual([["G1", "soon"], ["G2", "heads-up"]]);
    expect(new Set(items.map((i) => i.id)).size).toBe(2);
  });
  it("a clarifying guest becomes soon when the window is near, and heads-up after close", () => {
    const rows = [gRow("G2", { phase: "CLARIFYING", status: "NO_REPLY" })];
    expect(of(derive([run(makeView({ rows, closesInMs: 30 * MIN }))]), "UNCLEAR_STUCK")[0]!.severity).toBe("soon");
    expect(of(derive([run(makeView({ rows, phase: "CLOSED", closedAgoMs: MIN }))]), "UNCLEAR_STUCK")[0]!.severity).toBe("heads-up");
  });
});

describe("PLUS_ONE_UNKNOWN, WAITLIST_PRESSURE, OVER_CAPACITY_WARNING", () => {
  it("plus-one unknown is heads-up, soon near close", () => {
    const rows = [gRow("G1", { status: "ATTENDING", phase: "COMING", seats: 1, plusOneUnknown: true })];
    expect(of(derive([run(makeView({ rows }))]), "PLUS_ONE_UNKNOWN")[0]!.severity).toBe("heads-up");
    expect(of(derive([run(makeView({ rows, closesInMs: 10 * MIN }))]), "PLUS_ONE_UNKNOWN")[0]!.severity).toBe("soon");
  });
  it("waitlist pressure is one item per run for open and recently closed runs", () => {
    const rows = [gRow("G1", { status: "WAITLISTED", phase: "COMING", requestedSeats: 3 }), gRow("G2", { status: "WAITLISTED", phase: "COMING", requestedSeats: 2 })];
    const open = of(derive([run(makeView({ rows }))]), "WAITLIST_PRESSURE");
    expect(open).toHaveLength(1);
    expect(open[0]!.title).toContain("2 parties");
    expect(open[0]!.detail).toContain("5 people");
    expect(of(derive([run(makeView({ rows, phase: "CLOSED", closedAgoMs: MIN }))]), "WAITLIST_PRESSURE")).toHaveLength(1);
    expect(of(derive([run(makeView({ rows, phase: "CLOSED", closedAgoMs: 3 * 24 * 3_600_000 }))]), "WAITLIST_PRESSURE")).toHaveLength(0);
  });
  it("over capacity needs more invited than seats, and a live run", () => {
    expect(of(derive([run(makeView({ rows: [], capacity: 10, guests: 12 }))]), "OVER_CAPACITY_WARNING")).toHaveLength(1);
    expect(of(derive([run(makeView({ rows: [], capacity: 10, guests: 10 }))]), "OVER_CAPACITY_WARNING")).toHaveLength(0);
    expect(of(derive([run(makeView({ rows: [], capacity: 10, guests: 12, phase: "CLOSED", closedAgoMs: MIN }))]), "OVER_CAPACITY_WARNING")).toHaveLength(0);
  });
});

describe("cancelled and old runs", () => {
  it("a cancelled run yields nothing, not even send failures", () => {
    const rows = [gRow("G1", { vip: true, silentVip: true, status: "NO_REPLY", bounced: true })];
    expect(derive([run(makeView({ rows, phase: "CANCELLED", unmatchedReplies: 3 }), [msg()])])).toHaveLength(0);
  });
  it("a run closed long ago yields nothing urgent unless SEND_FAILED", () => {
    const rows = [gRow("G1", { status: "WAITLISTED" }), gRow("G2", { phase: "UNCLEAR_FINAL", status: "DECLINED" }), gRow("G3", { bounced: true, status: "NO_REPLY" })];
    const old = makeView({ rows, phase: "CLOSED", closedAgoMs: 10 * 24 * 3_600_000 });
    expect(derive([run(old)])).toHaveLength(0);
    const withMail = derive([run(old, [msg()])]);
    expect(withMail.every((i) => i.kind === "SEND_FAILED" && i.severity === "urgent")).toBe(true);
    expect(withMail).toHaveLength(1);
  });
});

describe("ordering, ids and determinism", () => {
  const rowsA = [gRow("G1", { vip: true, silentVip: true, status: "NO_REPLY", phase: "AWAITING", bounced: true }), gRow("G2", { status: "WAITLISTED" }), gRow("G3", { phase: "CLARIFYING", status: "NO_REPLY" })];
  const busy = (): AttentionRun[] => [
    run(makeView({ runId: RUN_A, rows: rowsA, closesInMs: 30 * MIN, capacity: 2, guests: 3 }), [msg({ id: "x", kind: "REMINDER", guestId: "G3" })]),
    run(makeView({ runId: "22222222-2222-4222-8222-222222222222", rows: [gRow("G1", { phase: "UNCLEAR_FINAL", status: "DECLINED" })], phase: "CLOSED", closedAgoMs: MIN }), [msg({ runId: "22222222-2222-4222-8222-222222222222" })]),
  ];
  it("sorts urgent, then soon, then heads-up, by deadline then age", () => {
    const items = derive(busy());
    const rank = { urgent: 0, soon: 1, "heads-up": 2 } as const;
    for (let i = 1; i < items.length; i++) expect(rank[items[i - 1]!.severity]).toBeLessThanOrEqual(rank[items[i]!.severity]);
    for (let i = 1; i < items.length; i++) expect(compareAttention(items[i - 1]!, items[i]!)).toBeLessThanOrEqual(0);
    expect(items[0]!.severity).toBe("urgent");
    expect(items.at(-1)!.severity).toBe("heads-up");
  });
  it("items with a deadline come before those without, earliest deadline first", () => {
    const a = { dueAt: 100, createdAt: 5, id: "a" } as AttentionItem;
    const b = { dueAt: 50, createdAt: 9, id: "b" } as AttentionItem;
    const c = { createdAt: 1, id: "c" } as AttentionItem;
    const mk = (x: Partial<AttentionItem>) => ({ severity: "soon", ...x }) as AttentionItem;
    expect([mk(c), mk(a), mk(b)].sort(compareAttention).map((x) => x.id)).toEqual(["b", "a", "c"]);
  });
  it("is deterministic and independent of input order, with unique stable ids", () => {
    const one = derive(busy());
    const two = derive(busy().reverse());
    expect(two).toEqual(one);
    expect(new Set(one.map((i) => i.id)).size).toBe(one.length);
    expect(derive(busy()).map((i) => i.id)).toEqual(one.map((i) => i.id));
  });
  it("never duplicates a run supplied twice", () => {
    const r = busy();
    expect(derive([...r, ...r]).length).toBe(derive(r).length);
  });
  it("covers every kind in the catalogue", () => {
    const everything = derive(
      [
        run(makeView({ rows: [gRow("G1", { vip: true, silentVip: true, status: "NO_REPLY", phase: "AWAITING", bounced: true }), gRow("G2", { status: "WAITLISTED" }), gRow("G3", { phase: "CLARIFYING", status: "NO_REPLY" }), gRow("G4", { status: "ATTENDING", phase: "COMING", seats: 1, plusOneUnknown: true })], closesInMs: 30 * MIN, capacity: 2, guests: 4 }), [msg({ kind: "FINAL_HEADCOUNT" })]),
      ],
      [{ id: "u", runId: null, guestId: null, direction: "IN", kind: "REPLY", status: "received", at: NOW - MIN }],
    );
    expect(new Set(everything.map((i) => i.kind))).toEqual(new Set(ATTENTION_KINDS));
  });
  it("counts by severity", () => {
    const items = derive(busy());
    const c = countAttention(items);
    expect(c.urgent + c.soon + c.headsUp).toBe(items.length);
  });
  it("every item has a title, a one-sentence detail and a working href", () => {
    for (const i of derive(busy())) {
      expect(i.title.length).toBeGreaterThan(3);
      expect(i.detail.endsWith(".")).toBe(true);
      expect(i.href.startsWith("/")).toBe(true);
    }
  });
});

describe("wordsForDuration", () => {
  it("floors", () => {
    expect(wordsForDuration(30_000)).toBe("under a minute");
    expect(wordsForDuration(61_000)).toBe("1 minute");
    expect(wordsForDuration(65 * MIN)).toBe("1 hour 5 minutes");
    expect(wordsForDuration(72 * 3_600_000)).toBe("3 days");
  });
});
