import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeTransport, LIVE_EVENT, MIN, T0, liveGuests, makeHarness, type Harness } from "./harness";

let h: Harness;
beforeEach(async () => { h = await makeHarness(); });
afterEach(async () => { await h.close(); });

describe("full lifecycle (real engine, scripted reader, fake SMTP and IMAP)", () => {
  it("runs upload -> reminders -> replies -> clarification -> close with exactly one Final headcount", async () => {
    // 10 guests, capacity 20. G006 is a silent VIP.
    const sub = await h.submitOk({ guests: liveGuests(10, { vip: [6] }), event: { ...LIVE_EVENT, venue_capacity: 20 } });
    expect(sub.firstEmailsSent).toBe(10);
    expect(h.transport.sent).toHaveLength(10);
    const first = h.transport.sent[0]!;
    expect(first.subject.startsWith("[EV-01] ")).toBe(true);
    expect(first.replyTo).toMatch(/^basilbrass\+k[a-z0-9]{6}-\d+@gmail\.com$/);
    expect(first.listUnsubscribe).toContain("mailto:");
    expect(first.messageId).toMatch(/^<cc\..+@gmail\.com>$/);
    expect(first.html).toContain("<");

    // before the reminder is due: nothing more
    h.clock.advanceMin(14);
    let t = await h.svc.tick();
    expect(t.sent).toBe(0);

    // replies at +5.. (the clock is at +14): G001 yes with wife + vegetarian, G002 no, G003 maybe, G004 stop, G007 out of office, G008 bounce
    await h.mail(sub.runId, 1, "YES 1 VEG");
    await h.mail(sub.runId, 2, "NO");
    await h.mail(sub.runId, 3, "MAYBE");
    await h.mail(sub.runId, 4, "STOP");
    await h.mail(sub.runId, 7, "OOO", { headers: { "auto-submitted": "auto-replied" } });
    h.inbox.add({ from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", text: "550 5.1.1 user unknown", headers: { "x-failed-recipients": "guest008@acme-corp.in" }, to: [h.env.smtpUser ?? ""] });
    t = await h.svc.tick();
    expect(t.repliesRead).toBe(4); // yes, no, maybe, stop (the auto reply and the bounce are not read)
    // the maybe got its one clarification straight away
    expect(h.transport.sent.filter((m) => m.to === "guest003@acme-corp.in")).toHaveLength(2);
    expect(h.transport.sent.at(-1)!.subject).toContain("[EV-01]");

    // reminder 1 due at +15
    h.clock.advanceMin(1);
    t = await h.svc.tick();
    const reminded = h.transport.sent.filter((m) => /remind/i.test(m.subject) || /remind/i.test(m.text));
    const reminderTo = new Set(reminded.map((m) => m.to));
    // silent guests (5, 6, 7 [auto-reply is no reply], 9, 10) are reminded; replied/declined/opted-out/bounced/clarifying are not
    for (const n of [5, 6, 7, 9, 10]) expect(reminderTo.has(`guest${String(n).padStart(3, "0")}@acme-corp.in`)).toBe(true);
    for (const n of [1, 2, 3, 4, 8]) expect(reminderTo.has(`guest${String(n).padStart(3, "0")}@acme-corp.in`)).toBe(false);

    // reminder 2 at +30, never a third
    h.clock.advanceMin(15);
    await h.svc.tick();
    h.clock.advanceMin(10);
    await h.svc.tick();
    const rem = await h.db.query<{ guest_id: string; c: number }>("select guest_id, count(*)::int as c from messages where kind = 'REMINDER' group by guest_id");
    expect(rem.length).toBe(5);
    for (const r of rem) expect(r.c).toBe(2);

    // G003 answers the clarification with a yes
    await h.mail(sub.runId, 3, "YES 0");
    // close at +45 (the clock is at +40)
    h.clock.advanceMin(4);
    await h.svc.tick();
    expect((await h.svc.getFinal(sub.runId, { tick: false }))).toEqual({ closed: false });
    h.clock.advanceMin(1);
    t = await h.svc.tick();
    expect(t.closed).toBe(1);

    const final = await h.svc.getFinal(sub.runId, { tick: false });
    expect(final && final.closed).toBe(true);
    const lines = await h.finalLines(sub.runId);
    expect(lines).not.toBeNull();
    const by = Object.fromEntries(lines!.lines.map((l) => [l.guestId, l]));
    expect(by["G001"]).toMatchObject({ status: "ATTENDING", seats: 2 });
    expect(by["G002"]).toMatchObject({ status: "DECLINED", seats: 0 });
    expect(by["G003"]).toMatchObject({ status: "ATTENDING", seats: 1 });
    expect(by["G004"]).toMatchObject({ status: "DECLINED", seats: 0 });
    expect(by["G006"]).toMatchObject({ status: "NO_REPLY", seats: 0 });
    expect(lines!.totalHeadcount).toBe(3);
    expect(lines!.dietary).toEqual([{ label: "vegetarian", count: 1 }]);

    // exactly one Final headcount, one ESCALATION (silent VIP G006), escalation sent BEFORE the final
    const subjects = h.transport.subjects();
    expect(subjects.filter((s) => s === "[EV-01] Final headcount")).toHaveLength(1);
    expect(subjects.filter((s) => s.startsWith("[EV-01] ESCALATION"))).toEqual(["[EV-01] ESCALATION [G006]"]);
    expect(subjects.indexOf("[EV-01] ESCALATION [G006]")).toBeLessThan(subjects.indexOf("[EV-01] Final headcount"));
    const finalMail = h.transport.sent.find((m) => m.subject === "[EV-01] Final headcount")!;
    expect(finalMail.to).toBe("host@acme-corp.in");
    expect(finalMail.replyTo).toBeUndefined();
    // confirmations to G001 and G003 only; nothing to decliners, opt-outs or no-repliers
    const guestNotices = await h.db.query<{ guest_id: string; kind: string }>("select guest_id, kind from messages where kind in ('CONFIRMED','WAITLISTED_NOTICE') order by guest_id");
    expect(guestNotices.map((x) => `${x.guest_id}:${x.kind}`)).toEqual(["G001:CONFIRMED", "G003:CONFIRMED"]);

    // nobody who declined or opted out was emailed after they replied; nobody got more than 2 reminders or 1 clarification
    const all = await h.db.query<{ guest_id: string; kind: string; c: number }>("select guest_id, kind, count(*)::int as c from messages where direction = 'OUT' group by guest_id, kind");
    for (const r of all) {
      if (r.kind === "REMINDER") expect(r.c).toBeLessThanOrEqual(2);
      if (r.kind === "CLARIFY") expect(r.c).toBeLessThanOrEqual(1);
    }
    for (const id of ["G002", "G004"]) expect(all.filter((x) => x.guest_id === id).map((x) => x.kind)).toEqual(["INITIAL"]);

    // more ticks change nothing
    const before = h.transport.sent.length;
    h.clock.advanceMin(120);
    await h.svc.tick();
    await h.svc.tick();
    expect(h.transport.sent.length).toBe(before);

    // the bounce is recorded and visible
    const view = await h.svc.getRunView(sub.runId, { tick: false });
    expect(view!.counts.bounced).toBe(1);
    expect(view!.run.phase).toBe("CLOSED");
    expect(view!.final).not.toBeNull();
    expect(view!.counts.emailsSent).toBe(h.transport.sent.length);
  });

  it("closeRunNow closes exactly once, sends the Final headcount and refuses a second close", async () => {
    const sub = await h.submitOk({ guests: liveGuests(4) });
    await h.mail(sub.runId, 1, "YES 2");
    h.clock.advanceMin(5);
    const r = await h.svc.closeRunNow(sub.runId);
    expect(r.ok).toBe(true);
    const lines = await h.finalLines(sub.runId);
    expect(lines!.totalHeadcount).toBe(3);
    expect(h.transport.subjects().filter((s) => s.endsWith("Final headcount"))).toHaveLength(1);
    expect((await h.svc.closeRunNow(sub.runId)).ok).toBe(false);
    expect((await h.svc.cancelRun(sub.runId)).ok).toBe(false);
  });

  it("cancelRun stops everything: queued mail is never sent, later replies are stored as late", async () => {
    h.env.liveMailDailyCap = 2; // 4 guests: 2 sent, 2 stay queued
    const sub = await h.submitOk({ guests: liveGuests(4) });
    expect(h.transport.sent).toHaveLength(2);
    expect((await h.svc.cancelRun(sub.runId)).ok).toBe(true);
    h.env.liveMailDailyCap = 350;
    h.clock.advanceMin(30);
    await h.svc.tick();
    expect(h.transport.sent).toHaveLength(2);
    const r = await h.svc.ingestReply(sub.runId, { guestId: "G001", body: "YES 0" });
    expect(r).toMatchObject({ ok: true, matched: false, reason: "RUN_CLOSED" });
  });

  it("a guest who declines and later says yes inside the window is counted again and gets only the closing notice", async () => {
    const sub = await h.submitOk({ guests: liveGuests(3) });
    await h.mail(sub.runId, 1, "NO");
    await h.svc.tick();
    expect((await h.store.getGuests(sub.runId))[0]!.doNotContact).toBe(true);
    h.clock.advanceMin(2);
    await h.mail(sub.runId, 1, "YES 0");
    await h.svc.tick();
    expect((await h.store.getGuests(sub.runId))[0]!.doNotContact).toBe(false);
    // not reminded (they replied), but told at close
    h.clock.advanceMin(43);
    await h.svc.tick();
    const lines = await h.finalLines(sub.runId);
    expect(lines!.lines.find((l) => l.guestId === "G001")).toMatchObject({ status: "ATTENDING", seats: 1 });
    expect(h.transport.to("guest001@acme-corp.in").map((m) => m.subject.replace(/^\[EV-01\] /, "")).length).toBe(2); // invitation + confirmation
  });

  it("over capacity: VIPs first, the rest in reply order, the others are told they are waitlisted", async () => {
    const guests = liveGuests(4, { vip: [4] });
    const sub = await h.submitOk({ guests, event: { ...LIVE_EVENT, venue_capacity: 3 } });
    await h.mail(sub.runId, 1, "YES 0");
    h.clock.advanceMin(1);
    await h.mail(sub.runId, 2, "YES 1"); // party of 2
    h.clock.advanceMin(1);
    await h.mail(sub.runId, 4, "YES 0"); // VIP, replied last
    h.clock.advanceMin(1);
    await h.mail(sub.runId, 3, "YES 0");
    await h.svc.tick();
    h.clock.advanceMin(45);
    await h.svc.tick();
    const lines = await h.finalLines(sub.runId);
    const by = Object.fromEntries(lines!.lines.map((l) => [l.guestId, l]));
    expect(by["G004"]).toMatchObject({ status: "ATTENDING", seats: 1 }); // VIP first
    expect(by["G001"]).toMatchObject({ status: "ATTENDING", seats: 1 });
    expect(by["G002"]).toMatchObject({ status: "WAITLISTED", seats: 0 }); // party of 2 does not fit whole
    expect(by["G003"]).toMatchObject({ status: "ATTENDING", seats: 1 });
    expect(lines!.totalHeadcount).toBeLessThanOrEqual(3);
    const notices = await h.db.query<{ guest_id: string; kind: string }>("select guest_id, kind from messages where kind in ('CONFIRMED','WAITLISTED_NOTICE')");
    expect(notices.find((n) => n.guest_id === "G002")?.kind).toBe("WAITLISTED_NOTICE");
  });
});

describe("the three guest questions are asked once, in one email, and it never exceeds the brief", () => {
  it("INITIAL goes to every guest exactly once even when submit is followed by many ticks", async () => {
    const sub = await h.submitOk({ guests: liveGuests(6) });
    for (let i = 0; i < 5; i++) await h.svc.tick();
    const initials = h.transport.sent.filter((m) => !/remind/i.test(m.text));
    expect(initials).toHaveLength(6);
    expect(new Set(initials.map((m) => m.to)).size).toBe(6);
    const rows = await h.db.query<{ c: number }>("select count(*)::int as c from messages where kind = 'INITIAL'");
    expect(rows[0]!.c).toBe(6);
    expect(sub.guestCount).toBe(6);
  });

  it("T0 sanity: the clock starts where the tests expect", () => {
    expect(h.clock.now()).toBe(T0);
    expect(MIN).toBe(60_000);
    expect(new FakeTransport().configured).toBe(true);
  });
});
