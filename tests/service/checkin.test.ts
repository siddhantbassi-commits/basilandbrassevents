import { afterEach, describe, expect, it } from "vitest";
import { isRaisedException } from "../../src/lib/db/port";
import { LIVE_EVENT, liveGuests, makeHarness, type Harness } from "./harness";

let h: Harness;
afterEach(async () => { await h.close(); });

/**
 * A run with 6 guests, capacity 8:
 *   G001 yes alone (1 seat)        G002 yes + 2 (3 seats)       G003 no (declined)
 *   G004 yes + 1 (2 seats)         G005 no reply                G006 yes + 3 (4 seats): does not fit, waitlisted
 */
async function closedRun(opts: { close?: boolean } = {}): Promise<string> {
  h = await makeHarness();
  const sub = await h.submitOk({ guests: liveGuests(6), event: { ...LIVE_EVENT, venue_capacity: 8 } });
  const say = async (guestId: string, body: string) => {
    const r = await h.svc.ingestReply(sub.runId, { guestId, body });
    expect(r.ok).toBe(true);
  };
  await say("G001", "YES");
  h.clock.advanceMin(1);
  await say("G002", "YES 2 VEG");
  h.clock.advanceMin(1);
  await say("G003", "NO");
  h.clock.advanceMin(1);
  await say("G004", "YES 1");
  h.clock.advanceMin(1);
  await say("G006", "YES 3");
  if (opts.close !== false) {
    const c = await h.svc.closeRunNow(sub.runId);
    expect(c.ok).toBe(true);
    const v = await h.svc.getRunView(sub.runId, { tick: false });
    expect(v!.run.phase).toBe("CLOSED");
  }
  return sub.runId;
}

const messageCount = async (runId: string): Promise<number> =>
  (await h.db.query<{ c: number }>("select count(*)::int as c from messages where run_id = $1", [runId]))[0]!.c;

describe("check-in: only once the run is closed", () => {
  it("is refused with a clear 409 while the run is open, and writes nothing", async () => {
    const runId = await closedRun({ close: false });
    const r = await h.svc.checkIn(runId, "G001", 1);
    expect(r).toMatchObject({ ok: false, status: 409, code: "NOT_CLOSED" });
    expect((r as { message: string }).message).toMatch(/opens once the RSVP window has closed/i);
    expect((await h.store.listArrived(runId)).total).toBe(0);
    expect((await h.svc.getAudit(runId))!.some((a) => a.action === "CHECKIN")).toBe(false);
    // the view of an open run carries no check-in fields
    const v = await h.svc.getRunView(runId, { tick: false });
    expect(v!.arrived).toBeUndefined();
    expect(v!.counts.arrivedPeople).toBeUndefined();
  });

  it("is refused on a cancelled run", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2), event: LIVE_EVENT });
    await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "YES" });
    expect((await h.svc.cancelRun(sub.runId)).ok).toBe(true);
    const r = await h.svc.checkIn(sub.runId, "G001", 1);
    expect(r).toMatchObject({ ok: false, status: 409, code: "NOT_CLOSED" });
    expect((r as { message: string }).message).toMatch(/cancelled/);
  });

  it("works after close, and the database trigger refuses a write that skips the service", async () => {
    const open = await closedRun({ close: false });
    await expect(h.db.query("update guests set arrived = 1 where run_id = $1 and guest_id = 'G001'", [open])).rejects.toSatisfy(isRaisedException);
    await h.svc.closeRunNow(open);
    const r = await h.svc.checkIn(open, "G001", 1);
    expect(r).toMatchObject({ ok: true, arrived: 1, seats: 1 });
  });
});

describe("check-in: attending guests only", () => {
  it("refuses a declined, a silent and a waitlisted guest with 409", async () => {
    const runId = await closedRun();
    for (const [gid, word] of [["G003", /declined/], ["G005", /no reply/], ["G006", /waitlisted/]] as const) {
      const r = await h.svc.checkIn(runId, gid, 1);
      expect(r, gid).toMatchObject({ ok: false, status: 409, code: "NOT_ATTENDING" });
      expect((r as { message: string }).message).toMatch(word);
    }
    expect((await h.store.listArrived(runId)).total).toBe(0);
  });

  it("404 for an unknown guest and an unknown run", async () => {
    const runId = await closedRun();
    expect(await h.svc.checkIn(runId, "G999", 1)).toMatchObject({ ok: false, status: 404, code: "GUEST_NOT_FOUND" });
    expect(await h.svc.checkIn("6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11", "G001", 1)).toMatchObject({ ok: false, status: 404, code: "RUN_NOT_FOUND" });
    expect(await h.svc.checkIn("not-a-uuid", "G001", 1)).toMatchObject({ ok: false, status: 404 });
  });

  it("the database trigger refuses arrived for a guest who is not attending", async () => {
    const runId = await closedRun();
    await expect(h.db.query("update guests set arrived = 1 where run_id = $1 and guest_id = 'G003'", [runId])).rejects.toSatisfy(isRaisedException);
  });
});

describe("check-in: bounds", () => {
  it("accepts 0 up to the seats, refuses more or fewer or non-integers with 422", async () => {
    const runId = await closedRun();
    expect(await h.svc.checkIn(runId, "G002", 3)).toMatchObject({ ok: true, arrived: 3, seats: 3 });
    expect(await h.svc.checkIn(runId, "G002", 0)).toMatchObject({ ok: true, arrived: 0 });
    for (const bad of [4, 99, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = await h.svc.checkIn(runId, "G002", bad);
      expect(r, String(bad)).toMatchObject({ ok: false, status: 422, code: "BAD_COUNT" });
    }
    const over = await h.svc.checkIn(runId, "G002", 4);
    expect((over as { message: string }).message).toMatch(/0 to 3/);
    expect((await h.store.listArrived(runId)).total).toBe(0);
  });

  it("\"all\" means every seat of the party", async () => {
    const runId = await closedRun();
    expect(await h.svc.checkIn(runId, "G004", "all")).toMatchObject({ ok: true, arrived: 2, seats: 2 });
  });

  it("the database refuses a count above the seats or below zero, whatever the code does", async () => {
    const runId = await closedRun();
    await expect(h.db.query("update guests set arrived = 2 where run_id = $1 and guest_id = 'G001'", [runId])).rejects.toSatisfy(isRaisedException);
    await expect(h.db.query("update guests set arrived = -1 where run_id = $1 and guest_id = 'G001'", [runId])).rejects.toThrow();
    await h.db.query("update guests set arrived = 1 where run_id = $1 and guest_id = 'G001'", [runId]); // exactly the seats is fine
  });
});

describe("check-in: idempotent, audited, in the view", () => {
  it("the same count twice writes one audit row; changing it writes another with before and after", async () => {
    const runId = await closedRun();
    const a = await h.svc.checkIn(runId, "G002", 2, { reason: "At the door" });
    expect(a).toMatchObject({ ok: true, changed: true, before: 0, arrived: 2 });
    const b = await h.svc.checkIn(runId, "G002", 2);
    expect(b).toMatchObject({ ok: true, changed: false, before: 2, arrived: 2 });
    await h.svc.checkIn(runId, "G002", 1);
    const rows = (await h.svc.getAudit(runId))!.filter((x) => x.action === "CHECKIN").reverse();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ actor: "host", guestId: "G002", reason: "At the door", detail: { before: 0, after: 2, seats: 3 } });
    expect(rows[1]).toMatchObject({ actor: "host", guestId: "G002", reason: null, detail: { before: 2, after: 1, seats: 3 } });
  });

  it("history stays append-only", async () => {
    const runId = await closedRun();
    await h.svc.checkIn(runId, "G001", 1);
    await expect(h.db.query("update audit set action = 'X' where action = 'CHECKIN'")).rejects.toSatisfy(isRaisedException);
    await expect(h.db.query("delete from audit where action = 'CHECKIN'")).rejects.toSatisfy(isRaisedException);
  });

  it("getRunView fills arrived (only guests with someone through the door) and counts.arrivedPeople", async () => {
    const runId = await closedRun();
    let v = await h.svc.getRunView(runId, { tick: false });
    expect(v!.arrived).toEqual({});
    expect(v!.counts.arrivedPeople).toBe(0);
    await h.svc.checkIn(runId, "G002", 2);
    await h.svc.checkIn(runId, "G001", 1);
    await h.svc.checkIn(runId, "G004", 1);
    await h.svc.checkIn(runId, "G004", 0);
    v = await h.svc.getRunView(runId, { tick: false });
    expect(v!.arrived).toEqual({ G001: 1, G002: 2 });
    expect(v!.counts.arrivedPeople).toBe(3);
    // the result carries the totals
    expect(await h.svc.checkIn(runId, "G004", 2)).toMatchObject({ totalArrived: 5, totalExpected: 6 });
  });

  it("changes nothing about the frozen headcount, the seating or the Final headcount email", async () => {
    const runId = await closedRun();
    const before = await h.svc.getRunView(runId, { tick: false });
    const finalBefore = JSON.stringify((await h.svc.getFinal(runId, { tick: false })));
    await h.svc.checkIn(runId, "G002", 3);
    await h.svc.checkIn(runId, "G001", 1);
    const after = await h.svc.getRunView(runId, { tick: false });
    expect(after!.outcome).toEqual(before!.outcome);
    expect(JSON.stringify(await h.svc.getFinal(runId, { tick: false }))).toBe(finalBefore);
    expect(after!.outcome.totalHeadcount).toBe(6);
  });
});

describe("check-in: concurrency", () => {
  it("many simultaneous taps leave an in-range count; the last write wins and nothing is lost or invented", async () => {
    const runId = await closedRun();
    const counts = [0, 1, 2, 3, 3, 2, 1, 0, 2, 3, 1, 2];
    const results = await Promise.all(counts.map((n) => h.svc.checkIn(runId, "G002", n)));
    expect(results.every((r) => r.ok)).toBe(true);
    const { arrived } = await h.store.listArrived(runId);
    const final = arrived.G002 ?? 0;
    expect(final).toBeGreaterThanOrEqual(0);
    expect(final).toBeLessThanOrEqual(3);
    expect(counts).toContain(final);
    // concurrent taps on different parties do not interfere
    await Promise.all([h.svc.checkIn(runId, "G001", 1), h.svc.checkIn(runId, "G004", 2), h.svc.checkIn(runId, "G002", 3)]);
    expect((await h.store.listArrived(runId)).arrived).toEqual({ G001: 1, G002: 3, G004: 2 });
    // and out-of-range taps racing with valid ones can never push it past the seats
    const mixed = await Promise.all([9, 3, 5, 1, -2, 2].map((n) => h.svc.checkIn(runId, "G002", n)));
    expect(mixed.filter((r) => !r.ok)).toHaveLength(3);
    const last = (await h.store.listArrived(runId)).arrived.G002 ?? 0;
    expect(last).toBeLessThanOrEqual(3);
  });

  it("two service instances over one database stay in range", async () => {
    const runId = await closedRun();
    const other = h.another();
    await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? h.svc : other).checkIn(runId, "G004", i % 3)));
    const n = (await h.store.listArrived(runId)).arrived.G004 ?? 0;
    expect(n).toBeGreaterThanOrEqual(0);
    expect(n).toBeLessThanOrEqual(2);
  });
});

describe("check-in sends no mail, ever", () => {
  it("creates no message row and no transport call, whatever is tapped", async () => {
    const runId = await closedRun();
    const rows = await messageCount(runId);
    const sent = h.transport.sent.length;
    await h.svc.checkIn(runId, "G001", 1);
    await h.svc.checkIn(runId, "G002", "all");
    await h.svc.checkIn(runId, "G002", 0);
    await h.svc.checkIn(runId, "G003", 1); // declined: refused
    await h.svc.checkIn(runId, "G002", 9); // out of range: refused
    await h.svc.tick(runId);
    await h.svc.getRunView(runId);
    expect(await messageCount(runId)).toBe(rows);
    expect(h.transport.sent.length).toBe(sent);
    // exactly one Final headcount email still
    const msgs = await h.messages(runId);
    expect(msgs.filter((m) => m.kind === "FINAL_HEADCOUNT")).toHaveLength(1);
    // nobody who declined was emailed after they declined
    expect(msgs.filter((m) => m.guestId === "G003" && m.direction === "OUT").map((m) => m.kind)).toEqual(["INITIAL"]);
  });
});
