import { afterEach, describe, expect, it } from "vitest";
import { buildRosterXlsx, makeGuests } from "../helpers/xlsx";
import { makeHarness, type Harness } from "./harness";

let h: Harness;
afterEach(async () => { await h.close(); });

describe("load", () => {
  it("15 events of 120 guests at once: every invitation is recorded once, every run closes with one Final headcount", async () => {
    h = await makeHarness();
    const started = Date.now();
    const files = await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        buildRosterXlsx({ guests: makeGuests(120, { vipEvery: 10, prefix: "G" }), event: { event_id: `EV-${i + 1}`, host_email: "host@example.com", venue_capacity: 80, reminder_gap_minutes: 15, rsvp_window_minutes: 45 } })),
    );
    const results = await Promise.all(files.map((bytes) => h.svc.submitRoster({ bytes, source: "api" })));
    for (const r of results) {
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.firstEmailsSent).toBe(120);
    }
    const initials = await h.db.query<{ c: number }>("select count(*)::int as c from messages where kind = 'INITIAL' and status = 'sandboxed'");
    expect(initials[0]!.c).toBe(1800);
    h.clock.advanceMin(15);
    await h.svc.tick();
    h.clock.advanceMin(15);
    await h.svc.tick();
    h.clock.advanceMin(15);
    const t = await h.svc.tick();
    expect(t.closed).toBe(15);
    const finals = await h.db.query<{ c: number }>("select count(*)::int as c from messages where kind = 'FINAL_HEADCOUNT'");
    expect(finals[0]!.c).toBe(15);
    const rem = await h.db.query<{ m: number }>("select max(c)::int as m from (select count(*) as c from messages where kind = 'REMINDER' group by run_id, guest_id) x");
    expect(rem[0]!.m).toBe(2);
    expect(Date.now() - started).toBeLessThan(25_000);
  }, 60_000);
});
