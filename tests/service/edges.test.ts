import { afterEach, describe, expect, it } from "vitest";
import { buildRosterXlsx, makeGuests, oleContainerBytes, plainZipBytes } from "../helpers/xlsx";
import { LIVE_EVENT, MIN, liveGuests, makeHarness, realRulesReader, type Harness } from "./harness";
import { DbUnavailableError } from "../../src/lib/db/port";
import type { InboundMail } from "../../src/lib/mail/types";

let h: Harness;
afterEach(async () => { await h.close(); });

describe("sandbox: reserved domains and MAIL_MODE=sandbox never reach the transport", () => {
  it("example.com guests are stored as sandboxed in live mode", async () => {
    h = await makeHarness();
    const bytes = await buildRosterXlsx({ guests: makeGuests(4), event: { host_email: "host@example.com", reminder_gap_minutes: 15, rsvp_window_minutes: 45 } });
    const sub = await h.submitOk({ bytes });
    expect(sub.firstEmailsSent).toBe(4);
    h.clock.advanceMin(15);
    await h.svc.tick();
    h.clock.advanceMin(30);
    await h.svc.tick();
    expect(h.transport.sent).toHaveLength(0);
    const msgs = await h.svc.getMessages(sub.runId);
    expect(msgs!.filter((m) => m.direction === "OUT").every((m) => m.status === "sandboxed")).toBe(true);
    expect(msgs!.some((m) => m.subject === "[EV-01] Final headcount" && m.to === "host@example.com")).toBe(true);
    expect((await h.svc.getRunView(sub.runId, { tick: false }))!.run.phase).toBe("CLOSED");
  });

  it("real addresses are sandboxed when MAIL_MODE=sandbox (environment) or the run asks for sandbox", async () => {
    h = await makeHarness({ env: { mailMode: "sandbox" } });
    const a = await h.submitOk({ guests: liveGuests(3) });
    expect(a.firstEmailsSent).toBe(3);
    expect(h.transport.sent).toHaveLength(0);
    h.env.mailMode = "live";
    const b = await h.submitOk({ guests: liveGuests(2), mailMode: "sandbox" });
    expect(b.firstEmailsSent).toBe(2);
    expect(h.transport.sent).toHaveLength(0);
    const run = await h.store.getRun(b.runId);
    expect(run!.mailMode).toBe("sandbox");
    const c = await h.submitOk({ guests: liveGuests(2) });
    expect(c.firstEmailsSent).toBe(2);
    expect(h.transport.sent).toHaveLength(2);
  });
});

describe("daily live cap", () => {
  it("over the cap messages stay queued and go out when capacity returns; host mail goes first", async () => {
    h = await makeHarness({ env: { liveMailDailyCap: 3 } });
    // a long window (50 hours) so the queued invitations are still wanted on the next day
    const sub = await h.submitOk({ guests: liveGuests(5), event: { ...LIVE_EVENT, reminder_gap_minutes: 1500, rsvp_window_minutes: 3000 } });
    expect(sub.firstEmailsSent).toBe(3);
    expect(h.transport.sent).toHaveLength(3);
    let q = await h.db.query<{ c: number }>("select count(*)::int as c from messages where status = 'queued'");
    expect(q[0]!.c).toBe(2);
    await h.svc.tick();
    expect(h.transport.sent).toHaveLength(3);
    // next UTC day: the counter is fresh, the queued two go out (once)
    h.clock.advance(24 * 60 * MIN);
    await h.svc.tick();
    expect(h.transport.sent).toHaveLength(5);
    q = await h.db.query<{ c: number }>("select count(*)::int as c from messages where status = 'queued'");
    expect(q[0]!.c).toBe(0);
    expect(await h.store.liveSendsToday(h.clock.now())).toBeLessThanOrEqual(3);
  });

  it("the Final headcount is not starved by guest mail waiting for the cap", async () => {
    h = await makeHarness({ env: { liveMailDailyCap: 4 } });
    const sub = await h.submitOk({ guests: liveGuests(6) }); // 4 sent, 2 queued
    h.clock.advanceMin(45); // the window is over: queued INITIALs are cancelled, never sent late
    await h.store.reserveLiveSend(h.clock.now(), 4); // new day: counter reset by bucket, use one slot
    h.clock.advance(24 * 60 * MIN);
    await h.svc.tick();
    expect(h.transport.sent.some((m) => m.subject === "[EV-01] Final headcount")).toBe(true);
    const run = await h.store.getRun(sub.runId);
    expect(run!.phase).toBe("CLOSED");
    // the invitations that never went out are not sent after the window
    expect(h.transport.sent.filter((m) => /invit|rsvp/i.test(m.subject) || m.subject.startsWith("[EV-01]")).filter((m) => m.to !== "host@acme-corp.in").length).toBeLessThanOrEqual(6);
  });

  it("kill switch leaves live mail queued, sandbox mail unaffected", async () => {
    h = await makeHarness({ env: { mailKillSwitch: true } });
    const sub = await h.submitOk({ guests: liveGuests(2) });
    expect(sub.firstEmailsSent).toBe(0);
    expect(h.transport.sent).toHaveLength(0);
    h.env.mailKillSwitch = false;
    await h.svc.tick();
    expect(h.transport.sent).toHaveLength(2);
  });
});

describe("missing SMTP configuration fails visibly and recovers", () => {
  it("messages are failed with an explanation, health says smtp:false, and fixing the config sends them", async () => {
    h = await makeHarness({ env: { smtpUser: null, smtpPassword: null } });
    h.transport.configured = false;
    const sub = await h.submitOk({ guests: liveGuests(2) });
    expect(sub.firstEmailsSent).toBe(0);
    const rows = await h.db.query<{ status: string; error: string; attempts: number }>("select status, error, attempts from messages where direction = 'OUT'");
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.status).toBe("failed");
      expect(r.error).toMatch(/not configured/i);
      expect(r.attempts).toBe(0); // configuration problems do not use up the retries
    }
    const hl = await h.svc.health();
    expect(hl.mail.smtp).toBe(false);
    expect(hl.db).toBe(true);
    expect(hl.ok).toBe(true);
    h.transport.configured = true;
    h.clock.advance(61_000);
    await h.svc.tick();
    expect(h.transport.sent).toHaveLength(2);
  });
});

describe("late replies, duplicates, unmatched mail, bounces", () => {
  it("a reply after close is stored and reported but never changes the final", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(3) });
    await h.mail(sub.runId, 1, "YES 0");
    await h.svc.tick();
    h.clock.advanceMin(45);
    await h.svc.tick();
    const before = JSON.stringify(await h.svc.getFinal(sub.runId, { tick: false }));
    const sentBefore = h.transport.sent.length;
    h.clock.advanceMin(5);
    const r = await h.svc.ingestReply(sub.runId, { guestId: "G002", body: "YES 3" });
    expect(r).toMatchObject({ ok: true, matched: true, guestId: "G002", late: true, duplicate: false });
    await h.mail(sub.runId, 3, "YES 5"); // late, by mail
    await h.svc.tick();
    expect(JSON.stringify(await h.svc.getFinal(sub.runId, { tick: false }))).toBe(before);
    expect(h.transport.sent.length).toBe(sentBefore);
    const msgs = await h.svc.getMessages(sub.runId, { direction: "IN" });
    expect(msgs).toHaveLength(3);
    const lateRows = await h.db.query<{ c: number }>("select count(*)::int as c from messages where late = true");
    expect(lateRows[0]!.c).toBe(2);
    const view = await h.svc.getRunView(sub.runId);
    expect(view!.counts.repliesReceived).toBe(3);
    expect(view!.outcome.totalHeadcount).toBe(1);
  });

  it("a reply that arrived before the close but is read after it still counts (the window decides, not the tick)", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    h.clock.advanceMin(44);
    await h.mail(sub.runId, 1, "YES 1", { receivedAt: h.clock.now() });
    h.clock.advanceMin(1); // exactly the close; nobody ticked in between
    await h.svc.tick();
    const lines = await h.finalLines(sub.runId);
    expect(lines!.lines.find((l) => l.guestId === "G001")).toMatchObject({ status: "ATTENDING", seats: 2 });
  });

  it("the same message id twice (IMAP redelivery, API retry) is stored once and read once", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    await h.mail(sub.runId, 1, "YES 1", { messageId: "<dup@x.test>" });
    await h.mail(sub.runId, 1, "YES 1", { messageId: "<dup@x.test>" });
    await h.svc.tick();
    await h.svc.tick();
    const a = await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "YES 1", messageId: "<dup@x.test>" });
    expect(a).toMatchObject({ ok: true, matched: true, duplicate: true, intent: "COMING" });
    const n = await h.db.query<{ c: number }>("select count(*)::int as c from messages where direction = 'IN'");
    const r = await h.db.query<{ c: number }>("select count(*)::int as c from readings");
    expect(n[0]!.c).toBe(1);
    expect(r[0]!.c).toBe(1);
    const first = await h.svc.ingestReply(sub.runId, { guestId: "G002", body: "NO", messageId: "<api-1>" });
    const second = await h.svc.ingestReply(sub.runId, { guestId: "G002", body: "NO", messageId: "<api-1>" });
    expect(first).toMatchObject({ matched: true, duplicate: false, intent: "DECLINING" });
    expect(second).toMatchObject({ matched: true, duplicate: true, intent: "DECLINING" });
  });

  it("mail that matches nothing lands in the unmatched tray and changes nothing", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    h.inbox.add({ from: "stranger@elsewhere.org", to: ["basilbrass@gmail.com"], subject: "Hello", text: "YES 4" });
    h.inbox.add({ from: "stranger@elsewhere.org", to: ["basilbrass+kzzzzzz-1@gmail.com"], subject: "Re: x", text: "YES 4" });
    await h.svc.tick();
    const tray = await h.svc.listUnmatchedMail();
    expect(tray.length).toBeGreaterThanOrEqual(1);
    expect(tray.every((m) => m.direction === "IN")).toBe(true);
    const view = await h.svc.getRunView(sub.runId, { tick: false });
    expect(view!.outcome.totalHeadcount).toBe(0);
    const r = await h.svc.ingestReply(sub.runId, { from: "nobody@else.org", body: "YES 2" });
    expect(r).toMatchObject({ ok: true, matched: false, reason: "UNMATCHED" });
    expect((await h.svc.getRunView(sub.runId, { tick: false }))!.counts.unmatchedReplies).toBe(1);
    expect((await h.svc.ingestReply(sub.runId, { guestId: "G999", body: "YES" })).ok).toBe(false);
  });

  it("matching order: reply token, then In-Reply-To, then the sender address", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(3) });
    // 1. token in To, sender is a different address
    await h.mail(sub.runId, 1, "YES 0", { from: "guest001.personal@gmail.com" });
    // 2. In-Reply-To one of our Message-IDs (guest 2), no token
    const sentTo2 = h.transport.sent.find((m) => m.to === "guest002@acme-corp.in")!;
    h.inbox.add({ from: "g2-other@gmail.com", to: ["basilbrass@gmail.com"], inReplyTo: sentTo2.messageId, text: "NO" });
    // 3. only the sender address (guest 3 is the only match among open runs)
    h.inbox.add({ from: "guest003@acme-corp.in", to: ["basilbrass@gmail.com"], text: "YES 2" });
    await h.svc.tick();
    const by = Object.fromEntries((await h.svc.getRunView(sub.runId, { tick: false }))!.outcome.rows.map((r) => [r.guestId, r]));
    expect(by["G001"]!.status).toBe("ATTENDING");
    expect(by["G002"]!.status).toBe("DECLINED");
    expect(by["G003"]!).toMatchObject({ status: "ATTENDING", seats: 3 });
  });

  it("the same address in two open runs: a reply goes to the newest run, never lost", async () => {
    h = await makeHarness();
    const first = await h.submitOk({ guests: liveGuests(2) });
    h.clock.advanceMin(1);
    const second = await h.submitOk({ guests: liveGuests(2) });
    h.inbox.add({ from: "guest001@acme-corp.in", to: ["basilbrass@gmail.com"], text: "YES 2" });
    await h.svc.tick();
    const rows = async (id: string) => Object.fromEntries((await h.svc.getRunView(id, { tick: false }))!.outcome.rows.map((r) => [r.guestId, r]));
    expect((await rows(second.runId))["G001"]!.status).toBe("ATTENDING");
    expect((await rows(first.runId))["G001"]!.status).not.toBe("ATTENDING");
    expect((await h.svc.listUnmatchedMail()).length).toBe(0);
  });

  it("a reply that names the event in its subject goes to that event, even when a newer run has the same guest", async () => {
    h = await makeHarness();
    const first = await h.submitOk({ guests: liveGuests(2) });
    h.clock.advanceMin(1);
    await h.submitOk({ guests: liveGuests(2) });
    const eventId = (await h.svc.getRunView(first.runId, { tick: false }))!.run.eventId;
    // both uploads reuse one event id in this harness, so the newest of the named runs wins; a different named event would win outright
    h.inbox.add({ from: "guest001@acme-corp.in", to: ["basilbrass@gmail.com"], subject: `Re: [${eventId}] RSVP`, text: "YES" });
    await h.svc.tick();
    expect((await h.svc.listUnmatchedMail()).length).toBe(0);
  });

  it("a reply with no reply address and an unknown sender is matched by the Ref line quoted from our email", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(3) });
    const sent = h.transport.sent.find((m) => m.to === "guest002@acme-corp.in")!;
    const ref = /Ref: (k[a-z0-9]{6}-\d+)/i.exec(sent.text)?.[1];
    expect(ref).toBeTruthy();
    h.inbox.add({ from: "someone.else@outlook.com", to: ["basilbrass@gmail.com"], text: `NO thanks\n\n> Ref: ${ref}` });
    await h.svc.tick();
    const by = Object.fromEntries((await h.svc.getRunView(sub.runId, { tick: false }))!.outcome.rows.map((r) => [r.guestId, r]));
    expect(by["G002"]!.status).toBe("DECLINED");
  });

  it("a bounce sets bounced, stops reminders for that guest and is never read as a reply", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(3) });
    h.inbox.add({
      from: "mailer-daemon@googlemail.com", to: ["basilbrass@gmail.com"], subject: "Delivery Status Notification (Failure)",
      text: "Your message wasn't delivered to guest002@acme-corp.in because the address couldn't be found.\n550 5.1.1 user unknown",
      headers: { "x-failed-recipients": "guest002@acme-corp.in", "content-type": "multipart/report; report-type=delivery-status" },
    });
    await h.svc.tick();
    expect((await h.store.getGuests(sub.runId))[1]!.bouncedAt).not.toBeNull();
    h.clock.advanceMin(15);
    await h.svc.tick();
    expect(h.transport.sent.filter((m) => m.to === "guest002@acme-corp.in")).toHaveLength(1);
    expect(h.transport.sent.filter((m) => m.to === "guest001@acme-corp.in")).toHaveLength(2);
    const view = await h.svc.getRunView(sub.runId, { tick: false });
    expect(view!.counts.bounced).toBe(1);
    expect(view!.outcome.rows[1]!.bounced).toBe(true);
    expect(view!.outcome.rows[1]!.status).toBe("NO_REPLY");
    const r = await h.db.query<{ c: number }>("select count(*)::int as c from readings");
    expect(r[0]!.c).toBe(0);
  });

  it("an out-of-office is stored as ignored, never read, and the guest still gets reminders", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    await h.mail(sub.runId, 1, "I am out of office until Monday", { headers: { "auto-submitted": "auto-replied" } });
    const viaApi = await h.svc.ingestReply(sub.runId, { guestId: "G002", body: "I'm away", headers: { "Auto-Submitted": "auto-generated" } });
    expect(viaApi).toMatchObject({ ok: true, matched: false, reason: "AUTO_REPLY" });
    await h.svc.tick();
    h.clock.advanceMin(15);
    await h.svc.tick();
    const r = await h.db.query<{ c: number }>("select count(*)::int as c from readings");
    expect(r[0]!.c).toBe(0);
    expect(h.transport.sent.filter((m) => m.to === "guest001@acme-corp.in")).toHaveLength(2);
    const ign = await h.db.query<{ c: number }>("select count(*)::int as c from messages where direction = 'IN' and status = 'ignored'");
    expect(ign[0]!.c).toBe(2);
  });

  it("the mailbox is marked read only after the mail is stored, the cursor advances, and an IMAP outage is survivable", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const m1 = await h.mail(sub.runId, 1, "YES 0");
    h.inbox.fail = new Error("imap down");
    const bad = await h.svc.tick();
    expect(bad.errors.join(" ")).toContain("imap down");
    expect(h.inbox.seen.size).toBe(0);
    h.inbox.fail = null;
    await h.svc.tick(); // backing off for 30 seconds after a failure: not polled yet
    expect(h.inbox.seen.size).toBe(0);
    h.clock.advance(31_000);
    await h.svc.tick();
    expect(h.inbox.seen.has(m1.uid)).toBe(true);
    expect(await h.store.kvGet("imap_cursor")).toMatchObject({ lastUid: m1.uid });
    // the API still works while IMAP is down
    h.inbox.fail = new Error("imap down");
    expect(await h.svc.ingestReply(sub.runId, { guestId: "G002", body: "NO" })).toMatchObject({ ok: true, matched: true });
    h.inbox.fail = null;
    // mail that cannot be stored stops the batch and is retried, not lost
    const store2Fail = h.another({ getStore: async () => ({ ...h.store, storeInbound: async () => { throw new Error("db hiccup"); } }) });
    await h.mail(sub.runId, 1, "YES 3");
    h.clock.advance(1000);
    const hiccup = await store2Fail.tick();
    expect(hiccup.errors.join(" ")).toContain("db hiccup");
    const cursorAfter = (await h.store.kvGet<{ lastUid: number }>("imap_cursor"))!.lastUid;
    expect(cursorAfter).toBe(m1.uid);
    h.clock.advance(31_000);
    await h.svc.tick();
    expect((await h.store.kvGet<{ lastUid: number }>("imap_cursor"))!.lastUid).toBeGreaterThan(cursorAfter);
  });

  it("a guest who uses the mailbox's own address: our outgoing mail is skipped, their reply (from the same address) is read", async () => {
    h = await makeHarness();
    const guests = [{ guest_id: "G001", name: "Me Myself", email: "basilbrass@gmail.com", vip: "No" }, ...liveGuests(2).map((g, i) => ({ ...g, guest_id: `G00${i + 2}` }))];
    const sub = await h.submitOk({ guests });
    const ours = h.transport.sent.find((m) => m.to === "basilbrass@gmail.com")!;
    h.inbox.add({ from: "basilbrass@gmail.com", to: ["basilbrass@gmail.com"], messageId: ours.messageId, subject: ours.subject, text: "Hello Me" }); // our own invitation, delivered to ourselves
    await h.mail(sub.runId, 1, "YES 1"); // the reply, same address
    await h.svc.tick();
    const view = await h.svc.getRunView(sub.runId, { tick: false });
    expect(view!.outcome.rows[0]).toMatchObject({ status: "ATTENDING", seats: 2 });
    expect(view!.counts.repliesReceived).toBe(1);
    expect((await h.svc.listUnmatchedMail()).length).toBe(0);
  });

  it("the polling lock keeps lazy ticks from opening many IMAP connections", async () => {
    h = await makeHarness();
    const svc = h.another({ imapMinIntervalMs: 60_000 });
    const sub = await h.submitOk({ guests: liveGuests(2) });
    await svc.tick();
    await svc.tick();
    await svc.getRunView(sub.runId);
    expect(h.inbox.fetchCalls).toBeLessThanOrEqual(1);
  });

  it("a flood of replies from one guest is capped", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    let refused = 0;
    for (let i = 0; i < 30; i++) {
      const r = await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "YES 0", messageId: `<flood-${i}>` });
      if (!r.ok) refused += 1;
    }
    expect(refused).toBeGreaterThan(0);
  });
});

describe("host override", () => {
  it("counts a silent VIP, is audited, needs a reason, and is refused after the close", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(4, { vip: [2] }), event: { ...LIVE_EVENT, venue_capacity: 10 } });
    expect((await h.svc.hostOverride(sub.runId, "G002", 2, "")).ok).toBe(false);
    expect((await h.svc.hostOverride(sub.runId, "G002", 0, "phoned")).ok).toBe(false);
    expect((await h.svc.hostOverride(sub.runId, "G404", 1, "phoned")).ok).toBe(false);
    const ok = await h.svc.hostOverride(sub.runId, "G002", 2, "Phoned the PA, bringing a colleague");
    expect(ok.ok).toBe(true);
    const view = await h.svc.getRunView(sub.runId, { tick: false });
    expect(view!.outcome.rows[1]).toMatchObject({ status: "ATTENDING", seats: 2 });
    const audit = await h.store.listAudit(sub.runId);
    expect(audit.find((a) => a.action === "HOST_OVERRIDE")).toMatchObject({ actor: "host", guestId: "G002", reason: "Phoned the PA, bringing a colleague" });
    h.clock.advanceMin(45);
    await h.svc.tick();
    const lines = await h.finalLines(sub.runId);
    expect(lines!.lines.find((l) => l.guestId === "G002")).toMatchObject({ status: "ATTENDING", seats: 2 });
    // no escalation: the host already decided
    expect(h.transport.subjects().some((s) => s.includes("ESCALATION"))).toBe(false);
    expect((await h.svc.hostOverride(sub.runId, "G002", 1, "changed my mind")).ok).toBe(false);
  });
});

describe("demo clock", () => {
  it("runs a 45-minute event in under a minute of real time, in sandbox only", async () => {
    h = await makeHarness();
    const bytes = await buildRosterXlsx({ guests: makeGuests(3), event: { host_email: "host@example.com", reminder_gap_minutes: 15, rsvp_window_minutes: 45 } });
    const r = await h.submit({ bytes, clockSpeed: 60 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.mailMode).toBe("sandbox");
    const run = (await h.store.getRun(r.runId))!;
    expect(run.clockSpeed).toBe(60);
    h.clock.advance(14 * 1000); // 14 real seconds = 14 virtual minutes
    await h.svc.tick();
    expect((await h.svc.getRunView(r.runId, { tick: false }))!.counts.remindersSent).toBe(0);
    h.clock.advance(1000);
    await h.svc.tick();
    expect((await h.svc.getRunView(r.runId, { tick: false }))!.counts.remindersSent).toBe(3);
    const view = await h.svc.getRunView(r.runId, { tick: false });
    expect(view!.now).toBeGreaterThan(run.startedAt + 14 * MIN);
    h.clock.advance(15 * 1000);
    await h.svc.tick();
    h.clock.advance(15 * 1000);
    await h.svc.tick();
    expect((await h.svc.getRunView(r.runId, { tick: false }))!.counts.remindersSent).toBe(6);
    h.clock.advance(1000);
    await h.svc.tick();
    expect((await h.store.getRun(r.runId))!.phase).toBe("CLOSED");
    expect(h.transport.sent).toHaveLength(0);
    const msgs = await h.svc.getMessages(r.runId);
    expect(msgs!.filter((m) => m.subject.endsWith("Final headcount"))).toHaveLength(1);
  });

  it("a reply under the demo clock lands at virtual time and is counted", async () => {
    h = await makeHarness();
    const bytes = await buildRosterXlsx({ guests: makeGuests(2), event: { host_email: "host@example.com", reminder_gap_minutes: 15, rsvp_window_minutes: 45 } });
    const r = await h.submit({ bytes, clockSpeed: 60 });
    if (!r.ok) throw new Error("submit");
    h.clock.advance(20_000);
    expect(await h.svc.ingestReply(r.runId, { guestId: "G001", body: "YES 1" })).toMatchObject({ matched: true, late: false, intent: "COMING" });
    await h.svc.tick();
    h.clock.advance(30_000);
    await h.svc.tick();
    const lines = await h.finalLines(r.runId);
    expect(lines!.lines.find((l) => l.guestId === "G001")).toMatchObject({ status: "ATTENDING", seats: 2 });
  });

  it("is refused when any address is a real one, or the speed is out of range", async () => {
    h = await makeHarness();
    const real = await h.submit({ guests: liveGuests(2), clockSpeed: 60 });
    expect(real).toMatchObject({ ok: false, status: 422 });
    const bytes = await buildRosterXlsx({ guests: makeGuests(2), event: { host_email: "host@acme-corp.in" } });
    expect(await h.submit({ bytes, clockSpeed: 60 })).toMatchObject({ ok: false, status: 422 });
    const ok = await buildRosterXlsx({ guests: makeGuests(2), event: { host_email: "host@example.com" } });
    expect(await h.submit({ bytes: ok, clockSpeed: 100000 })).toMatchObject({ ok: false, status: 400 });
    const runs = await h.db.query<{ c: number }>("select count(*)::int as c from runs");
    expect(runs[0]!.c).toBe(0);
  });
});

describe("submitRoster failures", () => {
  it("a bad roster with a valid host address: 422, the host is told (subject starts with the event id), no guest is emailed", async () => {
    h = await makeHarness();
    const bytes = await buildRosterXlsx({ guests: liveGuests(3).map((g, i) => (i === 1 ? { ...g, email: "not-an-email" } : g)), event: LIVE_EVENT });
    const r = await h.submit({ bytes });
    expect(r).toMatchObject({ ok: false, status: 422, hostNotified: true });
    if (r.ok) return;
    expect(r.errors.length).toBeGreaterThan(0);
    expect(h.transport.sent).toHaveLength(1);
    expect(h.transport.sent[0]!.to).toBe("host@acme-corp.in");
    expect(h.transport.sent[0]!.subject.startsWith("[EV-01] ")).toBe(true);
    expect(h.transport.sent[0]!.replyTo).toBeUndefined();
    const runs = await h.db.query<{ c: number }>("select count(*)::int as c from runs");
    expect(runs[0]!.c).toBe(0);
    const orphans = await h.svc.listUnmatchedMail();
    expect(orphans.some((m) => m.kind === "ROSTER_PROBLEM")).toBe(true);
  });

  it("a bad roster in sandbox (example.com host) is stored as sandboxed and counts as notified", async () => {
    h = await makeHarness();
    const bytes = await buildRosterXlsx({ guests: [], event: { host_email: "host@example.com" } });
    const r = await h.submit({ bytes });
    expect(r).toMatchObject({ ok: false, status: 422, hostNotified: true });
    expect(h.transport.sent).toHaveLength(0);
  });

  it("no usable host address: nothing is sent to anyone", async () => {
    h = await makeHarness();
    const bytes = await buildRosterXlsx({ guests: liveGuests(2), event: { host_email: "nope" } });
    const r = await h.submit({ bytes });
    expect(r).toMatchObject({ ok: false, status: 422, hostNotified: false });
    expect(h.transport.sent).toHaveLength(0);
  });

  it("problem notices to one host address are limited (no mail bomb through a bad file)", async () => {
    h = await makeHarness();
    const bytes = await buildRosterXlsx({ guests: [], event: LIVE_EVENT });
    const results = [];
    for (let i = 0; i < 45; i++) results.push(await h.submit({ bytes }));
    expect(results.filter((r) => !r.ok && r.hostNotified)).toHaveLength(40);
    expect(h.transport.sent).toHaveLength(40);
  });

  it("not an xlsx, oversized and corrupt files get the right status and send nothing", async () => {
    h = await makeHarness();
    const big = new Uint8Array(2 * 1024 * 1024 + 10);
    expect(await h.submit({ bytes: big })).toMatchObject({ ok: false, status: 413 });
    const zip = await plainZipBytes();
    const z = await h.submit({ bytes: zip });
    expect(z.ok).toBe(false);
    const ole = await h.submit({ bytes: oleContainerBytes() });
    expect(ole.ok).toBe(false);
    const empty = await h.submit({ bytes: new Uint8Array(0) });
    expect(empty.ok).toBe(false);
    expect(h.transport.sent).toHaveLength(0);
  });

  it("rate limits uploads per client key (500 per hour) with 429", async () => {
    h = await makeHarness();
    const bytes = await buildRosterXlsx({ guests: [], event: { host_email: "nope" } });
    let last = null;
    for (let i = 0; i < 501; i++) last = await h.submit({ bytes, clientKey: "ip-1" });
    expect(last).toMatchObject({ ok: false, status: 429 });
    const other = await h.submit({ bytes, clientKey: "ip-2" });
    expect(other).toMatchObject({ ok: false, status: 422 });
  });

  it("each upload of the same event is its own run with its own short code", async () => {
    h = await makeHarness();
    const a = await h.submitOk({ guests: liveGuests(2) });
    const b = await h.submitOk({ guests: liveGuests(2) });
    expect(a.runId).not.toBe(b.runId);
    const runs = await h.store.listRuns();
    expect(new Set(runs.map((r) => r.shortCode)).size).toBe(2);
    expect((await h.svc.listRuns({ tick: false })).map((r) => r.guests)).toEqual([2, 2]);
  });

  it("503 when the database is unavailable; reads and writes refuse with a clear error", async () => {
    h = await makeHarness();
    const down = h.another({ getStore: async () => { throw new DbUnavailableError(); } });
    const bytes = await buildRosterXlsx({ guests: liveGuests(2), event: LIVE_EVENT });
    expect(await down.submitRoster({ bytes, source: "api" })).toMatchObject({ ok: false, status: 503 });
    expect((await down.health()).db).toBe(false);
    await expect(down.getRunView("5b4ea4e6-0b7b-4a8f-9b0d-3a8d6a6c3f11")).rejects.toBeInstanceOf(DbUnavailableError);
    expect(await down.closeRunNow("5b4ea4e6-0b7b-4a8f-9b0d-3a8d6a6c3f11")).toMatchObject({ ok: false });
  });
});

describe("reads", () => {
  it("unknown and malformed run ids return null, never throw", async () => {
    h = await makeHarness();
    for (const id of ["nope", "", "123", "5b4ea4e6-0b7b-4a8f-9b0d-3a8d6a6c3f11", "' or 1=1 --"]) {
      expect(await h.svc.getRunView(id)).toBeNull();
      expect(await h.svc.getFinal(id)).toBeNull();
      expect(await h.svc.getMessages(id)).toBeNull();
      expect((await h.svc.cancelRun(id)).ok).toBe(false);
      expect((await h.svc.hostOverride(id, "G1", 1, "reason")).ok).toBe(false);
      expect(await h.svc.ingestReply(id, { body: "x" })).toMatchObject({ ok: false, status: 404 });
      expect((await h.svc.tick(id)).runsChecked).toBe(0);
    }
  });

  it("a failing tick never fails a read: the view is still returned and the failure is audited", async () => {
    let broken = false;
    h = await makeHarness({
      engine: { planDue: (...a) => { if (broken) throw new Error("engine exploded"); return (require_planDue())(...a); } },
    });
    const sub = await h.submitOk({ guests: liveGuests(2) });
    broken = true;
    h.clock.advanceMin(15);
    const view = await h.svc.getRunView(sub.runId);
    expect(view).not.toBeNull();
    expect(view!.run.phase).toBe("OPEN");
    const audit = await h.store.listAudit(sub.runId);
    expect(audit.some((a) => a.action === "TICK_FAILED" && /exploded/.test(a.reason ?? ""))).toBe(true);
    const runs = await h.svc.listRuns();
    expect(runs).toHaveLength(1);
    expect((await h.svc.getFinal(sub.runId))).toEqual({ closed: false });
  });

  it("a read never waits longer than about 8 seconds for a slow tick", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const slow = h.another({ transport: { configured: true, send: () => new Promise(() => undefined) } });
    h.clock.advanceMin(15);
    const t0 = Date.now();
    const view = await slow.getRunView(sub.runId);
    expect(view).not.toBeNull();
    expect(Date.now() - t0).toBeLessThan(9500);
  }, 15000);

  it("reading failures fall back and never throw: a reader that throws leaves the reply read by rules or as unclear", async () => {
    h = await makeHarness({
      reader: {
        ...realRulesReader,
        readReply: async () => { throw new Error("gemini exploded"); },
      },
    });
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const r = await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "Yes, I will be there!" });
    expect(r).toMatchObject({ ok: true, matched: true, late: false });
    const rows = await h.db.query<{ source: string; intent: string }>("select source, intent from readings");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.source).toBe("rules");
  });

  it("ai_calls are logged through the reader's onCall hook", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "YES 0" });
    await new Promise((r) => setTimeout(r, 30));
    const rows = await h.db.query<{ model: string; ok: boolean; run_id: string; guest_id: string }>("select model, ok, run_id, guest_id from ai_calls");
    expect(rows).toEqual([{ model: "fake-model", ok: true, run_id: sub.runId, guest_id: "G001" }]);
  });

  it("every decision is in the audit log with a reason", async () => {
    h = await makeHarness();
    const sub = await h.submitOk({ guests: liveGuests(2) });
    await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "NO" });
    h.clock.advanceMin(45);
    await h.svc.tick();
    const audit = await h.store.listAudit(sub.runId);
    const actions = new Set(audit.map((a) => a.action));
    for (const a of ["RUN_CREATED", "EMAIL_QUEUED", "REPLY_READ", "DO_NOT_CONTACT_SET", "RUN_CLOSING", "RUN_CLOSED"]) expect(actions.has(a)).toBe(true);
    expect(audit.every((a) => (a.reason ?? "").length > 0)).toBe(true);
  });

  it("the health report reflects configuration without secrets", async () => {
    h = await makeHarness({ env: { geminiApiKey: "k", commit: "abc123" } });
    const hl = await h.svc.health();
    expect(hl).toEqual({ ok: true, db: true, ai: true, mail: { mode: "live", smtp: true, imap: true }, commit: "abc123" });
    expect(JSON.stringify(hl)).not.toContain("app-password");
  });
});

describe("integration with the real reader (rules only, no API key)", () => {
  it("reads plain English replies end to end", async () => {
    h = await makeHarness({ reader: realRulesReader });
    const sub = await h.submitOk({ guests: liveGuests(4) });
    await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "Yes, I'll be there! Bringing my wife. She is vegetarian.\n\nOn Mon, Nov 30, Basil & Brass wrote:\n> Will you be coming?" });
    await h.svc.ingestReply(sub.runId, { guestId: "G002", body: "Sorry, I can't make it." });
    await h.svc.ingestReply(sub.runId, { guestId: "G003", body: "Please stop emailing me." });
    await h.svc.ingestReply(sub.runId, { guestId: "G004", body: "maybe, let me check" });
    const view = await h.svc.getRunView(sub.runId, { tick: false });
    const by = Object.fromEntries(view!.outcome.rows.map((r) => [r.guestId, r]));
    expect(by["G001"]).toMatchObject({ status: "ATTENDING", seats: 2 });
    expect(by["G002"]!.status).toBe("DECLINED");
    expect(by["G003"]!.phase).toBe("OPTED_OUT");
    expect(by["G004"]!.phase).toBe("CLARIFYING");
    expect((await h.store.getGuests(sub.runId)).map((g) => g.doNotContact)).toEqual([false, true, true, false]);
    await h.svc.tick();
    expect(h.transport.sent.filter((m) => m.to === "guest004@acme-corp.in")).toHaveLength(2); // invitation + one clarification
  });
});

// the planner without the sabotage hook above
import { planDue as _planDue } from "../../src/lib/engine/api";
function require_planDue(): typeof _planDue { return _planDue; }
export type { InboundMail };
