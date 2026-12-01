import { afterEach, describe, expect, it } from "vitest";
import { LIVE_EVENT, MIN, liveGuests, makeHarness, type Harness } from "./harness";

let h: Harness;
afterEach(async () => { await h.close(); });

describe("service.getAttention (read only)", () => {
  it("shows a silent VIP, ranks it urgent near the close, and sends and changes nothing", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(4, { vip: [2] }), event: { ...LIVE_EVENT, rsvp_window_minutes: 45 } });
    await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "YES" });
    h.clock.advanceMin(5);
    const sentBefore = h.transport.sent.length;
    const before = JSON.stringify((await h.svc.getRunView(sub.runId, { tick: false }))!.outcome);
    const r = await h.svc.getAttention({ tick: false });
    expect(r.ok).toBe(true);
    const vip = r.items.find((i) => i.kind === "SILENT_VIP");
    expect(vip).toMatchObject({ severity: "urgent", guestId: "G002", runId: sub.runId });
    expect(h.transport.sent.length).toBe(sentBefore);
    expect(JSON.stringify((await h.svc.getRunView(sub.runId, { tick: false }))!.outcome)).toBe(before);
  });

  it("flags a Final headcount email that did not send, as urgent", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(3), event: LIVE_EVENT });
    await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "YES" });
    h.transport.failWhen = (m) => (/Final headcount/i.test(m.subject) ? new Error("connection reset") : null);
    h.clock.advanceMin(1);
    await h.svc.closeRunNow(sub.runId);
    for (let i = 0; i < 3; i += 1) { h.clock.advanceMin(2); await h.svc.tick(sub.runId); }
    h.clock.advanceMin(10);
    const r = await h.svc.getAttention({ tick: false });
    const failed = r.items.find((i) => i.id === `SEND_FAILED:${sub.runId}:FINAL_HEADCOUNT`);
    expect(failed).toBeDefined();
    expect(failed!.severity).toBe("urgent");
    expect(r.items[0]!.severity).toBe("urgent");
    expect(r.counts.urgent).toBeGreaterThanOrEqual(1);
    expect(r.counts.urgent + r.counts.soon + r.counts.headsUp).toBe(r.items.length);
  });

  it("a cancelled run gives nothing, and an empty database gives an empty list", async () => {
    h = await makeHarness();
    expect((await h.svc.getAttention({ tick: false })).items).toEqual([]);
    const sub = await h.submitOk({ guests: liveGuests(3, { vip: [1] }), event: LIVE_EVENT });
    await h.svc.cancelRun(sub.runId);
    h.clock.advanceMin(3 * MIN / MIN);
    expect((await h.svc.getAttention({ tick: false })).items).toEqual([]);
  });
});
