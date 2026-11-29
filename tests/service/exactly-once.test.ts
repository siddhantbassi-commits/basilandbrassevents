import { afterEach, describe, expect, it } from "vitest";
import { LIVE_EVENT, liveGuests, makeHarness, type Harness } from "./harness";
import type { Store } from "../../src/lib/db/store";
import { planDue as realPlanDue } from "../../src/lib/engine/api";

let h: Harness;
afterEach(async () => { await h.close(); });

const sentTo = (hh: Harness, to: string): number => hh.transport.sent.filter((m) => m.to === to).length;

describe("concurrent ticks never send anything twice", () => {
  it("two ticks at once after the reminder time: one reminder per silent guest", async () => {
    h = await makeHarness();
    await h.submitOk({ guests: liveGuests(8) });
    expect(h.transport.sent).toHaveLength(8);
    h.clock.advanceMin(15);
    const results = await Promise.all([h.svc.tick(), h.svc.tick(), h.svc.tick()]);
    expect(results.reduce((n, r) => n + r.sent, 0)).toBe(8);
    expect(h.transport.sent).toHaveLength(16);
    for (let i = 1; i <= 8; i++) expect(sentTo(h, `guest00${i}@acme-corp.in`)).toBe(2);
  });

  it("even with the lease bypassed, the unique keys and per-message claims stop a double send", async () => {
    h = await makeHarness({ storeOverride: (s: Store): Store => ({ ...s, claimRunLease: async () => true }) });
    await h.submitOk({ guests: liveGuests(6) });
    h.clock.advanceMin(15);
    await Promise.all([h.svc.tick(), h.svc.tick(), h.svc.tick(), h.svc.tick()]);
    for (let i = 1; i <= 6; i++) expect(sentTo(h, `guest00${i}@acme-corp.in`)).toBe(2);
    const dup = await h.db.query<{ c: number }>("select count(*)::int as c from (select 1 from messages where direction = 'OUT' group by run_id, guest_id, kind, seq having count(*) > 1) x");
    expect(dup[0]!.c).toBe(0);
  });

  it("two ticks racing the close send exactly one Final headcount", async () => {
    h = await makeHarness({ storeOverride: (s: Store): Store => ({ ...s, claimRunLease: async () => true }) });
    const sub = await h.submitOk({ guests: liveGuests(5, { vip: [2] }) });
    h.clock.advanceMin(45);
    await Promise.all([h.svc.tick(), h.svc.tick(), h.svc.tick()]);
    const subjects = h.transport.subjects();
    expect(subjects.filter((s) => s === "[EV-01] Final headcount")).toHaveLength(1);
    expect(subjects.filter((s) => s.includes("ESCALATION"))).toHaveLength(1);
    const run = await h.store.getRun(sub.runId);
    expect(run!.phase).toBe("CLOSED");
  });

  it("the same inbound mail read by tick and by the API at once is read once", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const m = await h.mail(sub.runId, 1, "YES 1", { messageId: "<same@x.test>" });
    expect(m.messageId).toBe("<same@x.test>");
    await Promise.all([
      h.svc.tick(),
      h.svc.ingestReply(sub.runId, { guestId: "G001", body: "YES 1", messageId: "<same@x.test>" }),
    ]);
    const readings = await h.db.query<{ c: number }>("select count(*)::int as c from readings where run_id = $1", [sub.runId]);
    expect(readings[0]!.c).toBe(1);
  });
});

describe("crash and resume", () => {
  it("a worker that died holding the lease blocks the run only until the lease expires", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(3) });
    h.clock.advanceMin(15);
    expect(await h.store.claimRunLease(sub.runId, "dead-worker", h.clock.now(), 90_000)).toBe(true);
    const blocked = await h.svc.tick(sub.runId);
    expect(blocked.runsChecked).toBe(0);
    expect(h.transport.sent).toHaveLength(3);
    h.clock.advance(91_000);
    const resumed = await h.svc.tick(sub.runId);
    expect(resumed.runsChecked).toBe(1);
    expect(h.transport.sent).toHaveLength(6); // reminder 1 for all three, once
  });

  it("a message queued but never sent (crash between queue and send) is sent by the next tick, once", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    h.clock.advanceMin(15);
    // simulate: the planner queued reminder 1 for G001 and the process died before sending
    const run = (await h.store.getRun(sub.runId))!;
    const q = await h.store.queueMessage({ runId: run.runId, guestId: "G001", kind: "REMINDER", seq: 1, to: "guest001@acme-corp.in", from: "x", subject: "[EV-01] Reminder", body: "b", providerMessageId: "<q1@x>", at: h.clock.now() });
    expect(q.status).toBe("queued");
    await h.svc.tick();
    await h.svc.tick();
    expect(h.transport.sent.filter((m) => m.to === "guest001@acme-corp.in")).toHaveLength(2);
    const rows = await h.db.query<{ status: string }>("select status from messages where kind = 'REMINDER' and guest_id = 'G001'");
    expect(rows).toEqual([{ status: "sent" }]);
  });

  it("a crash mid-close resumes from the frozen outcome: nothing duplicated, nothing lost", async () => {
    let crash = true;
    h = await makeHarness({
      storeOverride: (s: Store): Store => ({
        ...s,
        queueMessage: async (m) => {
          if (crash && m.kind === "FINAL_HEADCOUNT") throw new Error("simulated crash while queueing the final");
          return s.queueMessage(m);
        },
      }),
    });
    const sub = await h.submitOk({ guests: liveGuests(4, { vip: [3] }) });
    await h.mail(sub.runId, 1, "YES 0");
    await h.svc.tick();
    h.clock.advanceMin(45);
    const first = await h.svc.tick();
    expect(first.errors.join(" ")).toContain("simulated crash");
    let run = await h.store.getRun(sub.runId);
    expect(run!.phase).toBe("CLOSING");
    expect(run!.outcome).not.toBeNull();
    expect(h.transport.subjects().filter((s) => s.endsWith("Final headcount"))).toHaveLength(0);
    crash = false;
    const resumed = await h.svc.tick();
    expect(resumed.closed).toBe(1);
    run = await h.store.getRun(sub.runId);
    expect(run!.phase).toBe("CLOSED");
    expect(h.transport.subjects().filter((s) => s.endsWith("Final headcount"))).toHaveLength(1);
    expect(h.transport.subjects().filter((s) => s.includes("ESCALATION"))).toHaveLength(1);
    await h.svc.tick();
    expect(h.transport.subjects().filter((s) => s.endsWith("Final headcount"))).toHaveLength(1);
  });

  it("a transient SMTP failure on the Final headcount is retried with backoff and sent once", async () => {
    h = await makeHarness();
    await h.submitOk({ guests: liveGuests(2) });
    let fail = true;
    h.transport.failWhen = (m) => (fail && m.subject.endsWith("Final headcount") ? new Error("connection reset") : null);
    h.clock.advanceMin(45);
    await h.svc.tick();
    expect(h.transport.subjects().filter((s) => s.endsWith("Final headcount"))).toHaveLength(0);
    const failed = await h.db.query<{ status: string; error: string; attempts: number }>("select status, error, attempts from messages where kind = 'FINAL_HEADCOUNT'");
    expect(failed[0]).toMatchObject({ status: "failed", attempts: 1 });
    expect(failed[0]!.error).toContain("connection reset");
    await h.svc.tick(); // too early (backoff)
    expect(h.transport.sent.filter((m) => m.subject.endsWith("Final headcount"))).toHaveLength(0);
    fail = false;
    h.clock.advance(20_000);
    await h.svc.tick();
    expect(h.transport.subjects().filter((s) => s.endsWith("Final headcount"))).toHaveLength(1);
    h.clock.advanceMin(30);
    await h.svc.tick();
    expect(h.transport.subjects().filter((s) => s.endsWith("Final headcount"))).toHaveLength(1);
  });

  it("a permanent SMTP rejection (5xx) is not retried", async () => {
    h = await makeHarness();
    const err = Object.assign(new Error("550 mailbox unavailable"), { responseCode: 550 });
    h.transport.failWhen = (m) => (m.to === "guest001@acme-corp.in" ? err : null);
    await h.submitOk({ guests: liveGuests(2) });
    h.clock.advanceMin(15);
    await h.svc.tick();
    h.clock.advanceMin(1);
    await h.svc.tick();
    const rows = await h.db.query<{ kind: string; status: string; attempts: number }>("select kind, status, attempts from messages where guest_id = 'G001' order by kind");
    expect(rows.find((r) => r.kind === "INITIAL")).toMatchObject({ status: "failed", attempts: 99 });
  });
});

describe("the database is the second line of defence", () => {
  it("do-not-contact is enforced by the database even if the engine plans the send", async () => {
    h = await makeHarness({
      engine: {
        // a misbehaving planner: the real plan plus a reminder for everybody, due or not
        planDue: (run, guests, states, now) => {
          const real = realPlanDue(run, guests, states, now);
          if (now >= run.closesAt || now === run.startedAt) return real;
          return { shouldClose: real.shouldClose, sends: guests.map((g) => ({ guestId: g.guestId, kind: "REMINDER" as const, seq: 1 })) };
        },
      },
    });
    const sub = await h.submitOk({ guests: liveGuests(3) });
    await h.store.setDoNotContact(sub.runId, "G002", true);
    h.transport.sent.length = 0;
    h.clock.advanceMin(1);
    await h.svc.tick();
    expect(h.transport.to("guest002@acme-corp.in")).toHaveLength(0);
    expect(h.transport.to("guest001@acme-corp.in")).toHaveLength(1);
    const audit = await h.store.listAudit(sub.runId);
    expect(audit.some((a) => a.action === "EMAIL_SKIPPED" && a.guestId === "G002")).toBe(true);
  });

  it("a queued message for a guest who has since opted out is cancelled, never sent", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    h.clock.advanceMin(15);
    h.transport.failWhen = (m) => (m.to === "guest001@acme-corp.in" ? new Error("smtp down") : null);
    await h.svc.tick(); // reminder for G001 fails and stays retryable
    h.transport.failWhen = null;
    await h.mail(sub.runId, 1, "STOP");
    h.clock.advance(30_000);
    await h.svc.tick();
    const rows = await h.db.query<{ status: string; error: string | null }>("select status, error from messages where guest_id = 'G001' and kind = 'REMINDER'");
    expect(rows[0]!.status).toBe("failed");
    expect(rows[0]!.error).toMatch(/not to be contacted|asked not/i);
    expect(h.transport.sent.filter((m) => m.to === "guest001@acme-corp.in")).toHaveLength(1);
  });

  it("a message whose recipient was tampered with is blocked before the transport (recipient guard)", async () => {
    h = await makeHarness({ env: { liveMailDailyCap: 0 } }); // everything stays queued
    const sub = await h.submitOk({ guests: liveGuests(2) });
    expect(h.transport.sent).toHaveLength(0);
    // bypass the trigger by editing a queued row directly (an update does not fire the insert guard)
    await h.db.query("update messages set to_addr = 'stranger@elsewhere.com' where guest_id = 'G001'");
    h.env.liveMailDailyCap = 350;
    await h.svc.tick();
    expect(h.transport.sent.map((m) => m.to)).toEqual(["guest002@acme-corp.in"]);
    const audit = await h.store.listAudit(sub.runId);
    expect(audit.some((a) => a.action === "EMAIL_BLOCKED")).toBe(true);
    const row = await h.db.query<{ status: string }>("select status from messages where guest_id = 'G001'");
    expect(row[0]!.status).toBe("failed");
  });

  it("no message in a whole lifecycle is ever addressed to anyone but the host or a guest of the run", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(6, { vip: [2] }), event: { ...LIVE_EVENT, venue_capacity: 4 } });
    await h.mail(sub.runId, 1, "YES 2");
    await h.mail(sub.runId, 3, "MAYBE");
    h.inbox.add({ from: "someone@stranger.org", to: ["basilbrass@gmail.com"], text: "hello" });
    for (let i = 0; i < 6; i++) { h.clock.advanceMin(9); await h.svc.tick(); }
    const allowed = new Set(["host@acme-corp.in", ...liveGuests(6).map((g) => String(g.email))]);
    for (const m of h.transport.sent) expect(allowed.has(m.to)).toBe(true);
    const stored = await h.db.query<{ to_addr: string }>("select to_addr from messages where direction = 'OUT'");
    for (const m of stored) expect(allowed.has(m.to_addr)).toBe(true);
    expect(h.transport.sent.some((m) => m.to.includes("stranger") || m.to.includes("caterer"))).toBe(false);
  });
});
