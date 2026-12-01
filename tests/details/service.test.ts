import { afterEach, beforeEach, describe, expect, it } from "vitest";
import nodemailer from "nodemailer";
import { LIVE_EVENT, MIN, liveGuests, makeHarness, type Harness } from "../service/harness";
import { buildRosterXlsx } from "../helpers/xlsx";
import { makeRsvpToken } from "@/lib/rsvp/token";
import { createSmtpTransport } from "@/lib/mail/smtp";
import { createSender } from "@/lib/mail/sender";
import { getEnv } from "@/lib/env";
import type { OutboundMail } from "@/lib/mail/types";

const SECRET = "details-test-secret";
const EXTRA = [
  { header: "event_date_time", values: ["2026-12-12 19:30"] }, { header: "duration_minutes", values: [120] },
  { header: "venue_name", values: ["Taj Hall"] }, { header: "venue_address", values: ["12 MG Road, Pune"] },
  { header: "dress_code", values: ["Smart casual"] }, { header: "notes", values: ["Valet at the gate"] },
];
const IST = 330 * 60_000;
const START = Date.UTC(2026, 11, 12, 19, 30) - IST;

let h: Harness;
beforeEach(async () => { h = await makeHarness({ env: { appUrl: "https://app.example.test", rsvpSecret: SECRET } }); });
afterEach(async () => { await h.close(); });

const withDetails = (n = 3, extra = EXTRA, capacity = 20) => buildRosterXlsx({ guests: liveGuests(n), event: { ...LIVE_EVENT, venue_capacity: capacity }, extraColumns: { Event: extra } });
const without = (n = 3) => buildRosterXlsx({ guests: liveGuests(n), event: { ...LIVE_EVENT, venue_capacity: 20 } });
const tokenFor = (runId: string, guestId: string): string => makeRsvpToken(SECRET, runId, guestId)!;

/** Everyone says yes, then the window closes. */
async function closeWithYes(runId: string, n: number): Promise<void> {
  for (let i = 1; i <= n; i++) await h.mail(runId, i, "YES");
  await h.svc.tick();
  h.clock.advanceMin(46);
  await h.svc.tick();
}

describe("persistence", () => {
  it("the details are stored on the run and come back in RunView.run.details", async () => {
    const sub = await h.submitOk({ bytes: await withDetails() });
    const run = await h.store.getRun(sub.runId);
    expect(run?.details).toEqual({ startMs: START, dateOnly: false, durationMinutes: 120, venueName: "Taj Hall", venueAddress: "12 MG Road, Pune", dressCode: "Smart casual", notes: "Valet at the gate" });
    const view = await h.svc.getRunView(sub.runId, { tick: false });
    expect(view?.run.details).toEqual(run?.details);
    const row = (await h.db.query<{ event_start: Date; event_date_only: boolean; event_duration_minutes: number; venue_name: string }>("select event_start, event_date_only, event_duration_minutes, venue_name from runs where id = $1", [sub.runId]))[0]!;
    expect(new Date(row.event_start).getTime()).toBe(START);
    expect(row.event_date_only).toBe(false);
    expect(row.event_duration_minutes).toBe(120);
  });

  it("a date-only event is stored as date-only", async () => {
    const sub = await h.submitOk({ bytes: await withDetails(2, [{ header: "event_date", values: ["12 Dec 2026"] }]) });
    expect((await h.store.getRun(sub.runId))?.details).toEqual({ startMs: Date.UTC(2026, 11, 12) - IST, dateOnly: true });
  });

  it("without the columns the run has no details at all (the key is absent) and every column is null", async () => {
    const sub = await h.submitOk({ bytes: await without() });
    const run = await h.store.getRun(sub.runId);
    expect(run && "details" in run).toBe(false);
    const view = await h.svc.getRunView(sub.runId, { tick: false });
    expect(view && "details" in view.run).toBe(false);
    const row = (await h.db.query<Record<string, unknown>>("select event_start, event_date_only, event_duration_minutes, venue_name, venue_address, dress_code, event_notes from runs where id = $1", [sub.runId]))[0]!;
    expect(Object.values(row).every((v) => v === null)).toBe(true);
  });

  it("a bad optional field still creates the run, and the warning is kept", async () => {
    const sub = await h.submitOk({ bytes: await withDetails(2, [{ header: "event_date_time", values: ["whenever"] }, { header: "venue_name", values: ["Hall"] }]) });
    expect(sub.firstEmailsSent).toBe(2);
    const run = await h.store.getRun(sub.runId);
    expect(run?.details).toEqual({ venueName: "Hall" });
    expect(run?.warnings.some((w) => w.code === "BAD_OPTIONAL_FIELD")).toBe(true);
  });

  it("validateOnly reports the details found and sends nothing", async () => {
    const report = await h.svc.validateOnly(await withDetails());
    expect(report.ok).toBe(true);
    expect(report.details?.venueName).toBe("Taj Hall");
    expect(h.transport.sent).toHaveLength(0);
    const plain = await h.svc.validateOnly(await without());
    expect("details" in plain).toBe(false);
  });
});

describe("migration CHECKs on PGlite", () => {
  const bad = (sql: string, ...params: unknown[]) => expect(h.db.query(sql, params as never[])).rejects.toThrow();
  it("refuse multi-line text, absurd durations, date-only without a start and over-long values", async () => {
    const sub = await h.submitOk({ bytes: await without(1) });
    await bad("update runs set venue_name = E'a\\nb' where id = $1", sub.runId);
    await bad("update runs set venue_address = E'a\\r\\nBcc: x' where id = $1", sub.runId);
    await bad("update runs set dress_code = E'a\\tb' where id = $1", sub.runId);
    await bad("update runs set event_notes = E'a\\u0007' where id = $1", sub.runId);
    await bad("update runs set event_duration_minutes = 14 where id = $1", sub.runId);
    await bad("update runs set event_duration_minutes = 1441 where id = $1", sub.runId);
    await bad("update runs set event_date_only = true where id = $1", sub.runId);
    await bad("update runs set venue_name = $2 where id = $1", sub.runId, "x".repeat(121));
    await bad("update runs set venue_address = $2 where id = $1", sub.runId, "x".repeat(241));
    await bad("update runs set dress_code = $2 where id = $1", sub.runId, "x".repeat(81));
    await bad("update runs set event_notes = $2 where id = $1", sub.runId, "x".repeat(501));
    await bad("update runs set venue_name = '' where id = $1", sub.runId);
    await h.db.query("update runs set event_start = now(), event_date_only = false, event_duration_minutes = 15, venue_name = $2, event_notes = $3 where id = $1", [sub.runId, "x".repeat(120), "y".repeat(500)]);
  });
});

describe("guest emails", () => {
  it("INITIAL carries the when-and-where block and no attachment; the subject is unchanged", async () => {
    const withD = await h.submitOk({ bytes: await withDetails() });
    const plainH = await makeHarness({ env: { appUrl: "https://app.example.test", rsvpSecret: SECRET } });
    await plainH.submitOk({ bytes: await without() });
    const a = h.transport.sent.filter((m) => m.to.startsWith("guest"));
    const b = plainH.transport.sent.filter((m) => m.to.startsWith("guest"));
    expect(a).toHaveLength(3);
    for (let i = 0; i < 3; i++) {
      expect(a[i]!.subject).toBe(b[i]!.subject);
      expect(a[i]!.text).toContain("When and where");
      expect(a[i]!.text).toContain("When: Saturday 12 December 2026, 7:30 pm IST");
      expect(a[i]!.text).toContain("Where: Taj Hall, 12 MG Road, Pune");
      expect(a[i]!.attachments).toBeUndefined();
      expect(b[i]!.text).not.toContain("When and where");
    }
    expect(withD.runId).toBeTruthy();
    await plainH.close();
  });

  it("reminders carry it, and the host's mail does not mention the venue", async () => {
    await h.submitOk({ bytes: await withDetails(2) });
    h.clock.advanceMin(15);
    await h.svc.tick();
    const reminders = h.transport.sent.filter((m) => /Reminder 1 of 2/.test(m.subject));
    expect(reminders).toHaveLength(2);
    for (const m of reminders) expect(m.text).toContain("Where: Taj Hall");
    h.clock.advanceMin(40);
    await h.svc.tick();
    const host = h.transport.sent.filter((m) => m.to === "host@acme-corp.in");
    expect(host.map((m) => m.subject)).toEqual(["[EV-01] Final headcount"]);
    for (const m of host) { expect(m.text).not.toContain("Taj Hall"); expect(m.attachments).toBeUndefined(); }
  });

  it("the clarifying email carries it", async () => {
    const sub = await h.submitOk({ bytes: await withDetails(2) });
    await h.mail(sub.runId, 1, "MAYBE");
    await h.svc.tick();
    const clarify = h.transport.sent.filter((m) => m.subject.includes("One quick question"));
    expect(clarify).toHaveLength(1);
    expect(clarify[0]!.text).toContain("Where: Taj Hall");
  });
});

describe("the calendar invite goes on the CONFIRMED email only", () => {
  it("attaches a valid invite.ics to CONFIRMED, none to anything else, and keeps a visible line in the stored body", async () => {
    const sub = await h.submitOk({ bytes: await withDetails(4, EXTRA, 3) });
    // 4 guests, capacity 3 with one party of 1 each: G004 is waitlisted (replies last)
    await closeWithYes(sub.runId, 4);
    const sent = h.transport.sent;
    const confirmed = sent.filter((m) => m.subject.includes("Your place is confirmed"));
    const waitlisted = sent.filter((m) => m.subject.includes("waitlist"));
    expect(confirmed).toHaveLength(3);
    expect(waitlisted).toHaveLength(1);
    for (const m of confirmed) {
      expect(m.attachments).toHaveLength(1);
      const a = m.attachments![0]!;
      expect(a.filename).toBe("invite.ics");
      expect(a.contentType).toBe("text/calendar; charset=utf-8; method=PUBLISH");
      expect(a.content.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
      expect(a.content).toContain("DTSTART;TZID=Asia/Kolkata:20261212T193000");
      expect(a.content).toContain("DTEND;TZID=Asia/Kolkata:20261212T213000");
      expect(a.content).toContain("LOCATION:Taj Hall\\, 12 MG Road\\, Pune");
      expect(a.content).not.toContain("host@acme-corp.in");
      expect(m.text).toContain("Your calendar invite is attached.");
      expect(m.text).toContain("When: Saturday 12 December 2026, 7:30 pm IST");
      expect(m.text).not.toContain("[attachment: invite.ics]"); // the real file is attached, the marker is only for the Mail Room
    }
    // distinct, stable UIDs per guest
    const uids = confirmed.map((m) => /UID:(.*)\r\n/.exec(m.attachments![0]!.content)![1]);
    expect(new Set(uids).size).toBe(3);
    for (const u of uids) expect(u).toMatch(/^[a-z0-9]{6}-G00[1-3]@basilandbrassevents$/);
    // no attachment anywhere else
    for (const m of sent.filter((x) => !x.subject.includes("Your place is confirmed"))) expect(m.attachments, m.subject).toBeUndefined();
    expect(waitlisted[0]!.text).not.toContain("Taj Hall");
    expect(waitlisted[0]!.text).not.toContain("calendar");
    // the stored message shows the attachment line (Mail Room)
    const stored = await h.db.query<{ kind: string; body: string }>("select kind, body from messages where run_id = $1 and direction = 'OUT' and kind in ('CONFIRMED','WAITLISTED_NOTICE')", [sub.runId]);
    for (const s of stored) {
      if (s.kind === "CONFIRMED") expect(s.body).toContain("[attachment: invite.ics]");
      else expect(s.body).not.toContain("attachment");
    }
  });

  it("the brief's rules do not move: one Final headcount, one email per guest and kind, nothing to the caterer", async () => {
    const sub = await h.submitOk({ bytes: await withDetails(3) });
    await closeWithYes(sub.runId, 3);
    await h.svc.tick();
    const rows = await h.messages(sub.runId);
    expect(rows.filter((r) => r.kind === "FINAL_HEADCOUNT")).toHaveLength(1);
    expect(rows.filter((r) => r.kind === "INITIAL")).toHaveLength(3);
    expect(rows.filter((r) => r.kind === "CONFIRMED")).toHaveLength(3);
    const allowed = new Set(["host@acme-corp.in", "guest001@acme-corp.in", "guest002@acme-corp.in", "guest003@acme-corp.in"]);
    for (const m of h.transport.sent) expect(allowed.has(m.to)).toBe(true);
    // the Final headcount is byte-identical to the same run without details
    const other = await makeHarness({});
    const s2 = await other.submitOk({ bytes: await without(3) });
    for (let i = 1; i <= 3; i++) await other.mail(s2.runId, i, "YES");
    await other.svc.tick();
    other.clock.advanceMin(46);
    await other.svc.tick();
    const a = await h.svc.getFinal(sub.runId, { tick: false });
    const b = await other.svc.getFinal(s2.runId, { tick: false });
    expect(a && a.closed && a.final.finalEmail).toEqual(b && b.closed && b.final.finalEmail);
    await other.close();
  });

  it("without details, CONFIRMED has no attachment and no marker line (as before)", async () => {
    const sub = await h.submitOk({ bytes: await without(2) });
    await closeWithYes(sub.runId, 2);
    const confirmed = h.transport.sent.filter((m) => m.subject.includes("Your place is confirmed"));
    expect(confirmed).toHaveLength(2);
    for (const m of confirmed) {
      expect(m.attachments).toBeUndefined();
      expect(m.text).not.toContain("calendar");
    }
    const stored = await h.db.query<{ body: string }>("select body from messages where run_id = $1 and kind = 'CONFIRMED'", [sub.runId]);
    for (const s of stored) expect(s.body).not.toContain("attachment");
  });

  it("with a venue but no date: details in the email, no invite and no marker", async () => {
    const sub = await h.submitOk({ bytes: await withDetails(2, [{ header: "venue_name", values: ["Taj Hall"] }]) });
    await closeWithYes(sub.runId, 2);
    const confirmed = h.transport.sent.filter((m) => m.subject.includes("Your place is confirmed"));
    for (const m of confirmed) {
      expect(m.text).toContain("Where: Taj Hall");
      expect(m.attachments).toBeUndefined();
      expect(m.text).not.toContain("calendar invite");
    }
  });

  it("a sandbox run stores the CONFIRMED email with the visible attachment line and sends nothing", async () => {
    const sb = await makeHarness({ env: { mailMode: "sandbox", appUrl: null, rsvpSecret: null } });
    const sub = await sb.submitOk({ bytes: await withDetails(2) });
    for (let i = 1; i <= 2; i++) await sb.mail(sub.runId, i, "YES");
    await sb.svc.tick();
    sb.clock.advanceMin(46);
    await sb.svc.tick();
    expect(sb.transport.sent).toHaveLength(0);
    const msgs = await sb.svc.getMessages(sub.runId);
    const confirmed = msgs!.filter((m) => m.kind === "CONFIRMED");
    expect(confirmed).toHaveLength(2);
    for (const m of confirmed) {
      expect(m.status).toBe("sandboxed");
      expect(m.body).toContain("Your calendar invite is attached.");
      expect(m.body).toContain("[attachment: invite.ics]");
    }
    await sb.close();
  });
});

describe("the guest RSVP page state and calendar file", () => {
  const yes = { coming: "yes", extraSeats: 0, dietary: [] };
  const no = { coming: "no", extraSeats: 0, dietary: [] };

  it("shows the details (and a calendar link) to a guest who has not declined; hides them from one who did", async () => {
    const sub = await h.submitOk({ bytes: await withDetails() });
    const t1 = tokenFor(sub.runId, "G001");
    const s = await h.svc.getRsvpState(t1);
    expect(s.state).toBe("open");
    expect(s.detailLines).toEqual([
      { label: "When", value: "Saturday 12 December 2026, 7:30 pm IST" }, { label: "Where", value: "Taj Hall, 12 MG Road, Pune" },
      { label: "Dress code", value: "Smart casual" }, { label: "Note", value: "Valet at the gate" },
    ]);
    expect(s.calendarUrl).toBe(`/api/rsvp/${encodeURIComponent(t1)}/calendar`);
    await h.svc.submitRsvp(t1, yes);
    expect((await h.svc.getRsvpState(t1)).detailLines).toHaveLength(4);
    const t2 = tokenFor(sub.runId, "G002");
    await h.svc.submitRsvp(t2, no);
    const declined = await h.svc.getRsvpState(t2);
    expect(declined.state).toBe("open");
    expect(declined.details).toBeUndefined();
    expect(declined.detailLines).toBeUndefined();
    expect(declined.calendarUrl).toBeUndefined();
  });

  it("an event without details exposes nothing new on the page state", async () => {
    const sub = await h.submitOk({ bytes: await without() });
    const s = await h.svc.getRsvpState(tokenFor(sub.runId, "G001"));
    expect(s.details).toBeUndefined();
    expect("detailLines" in s).toBe(false);
    expect("calendarUrl" in s).toBe(false);
  });

  it("once closed, only a seated guest sees the details", async () => {
    const sub = await h.submitOk({ bytes: await withDetails(2) });
    await h.mail(sub.runId, 1, "YES");
    await h.mail(sub.runId, 2, "NO");
    await h.svc.tick();
    h.clock.advanceMin(46);
    await h.svc.tick();
    expect((await h.svc.getRsvpState(tokenFor(sub.runId, "G001"))).state).toBe("closed");
    expect((await h.svc.getRsvpState(tokenFor(sub.runId, "G001"))).detailLines).toHaveLength(4);
    expect((await h.svc.getRsvpState(tokenFor(sub.runId, "G002"))).detailLines).toBeUndefined();
  });

  it("the calendar file: valid ics for the guest; 404 for a forged token, no date, or a cancelled event", async () => {
    const sub = await h.submitOk({ bytes: await withDetails() });
    const ok = await h.svc.getRsvpCalendar(tokenFor(sub.runId, "G002"));
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.filename).toBe("invite.ics");
      expect(ok.content).toContain("BEGIN:VCALENDAR");
      expect(ok.content).toMatch(/UID:[a-z0-9]{6}-G002@basilandbrassevents/);
    }
    expect(await h.svc.getRsvpCalendar("nope.nope")).toEqual({ ok: false, status: 404 });
    expect(await h.svc.getRsvpCalendar(`${tokenFor(sub.runId, "G002").slice(0, -3)}AAA`)).toEqual({ ok: false, status: 404 });
    expect(await h.svc.getRsvpCalendar(tokenFor(sub.runId, "G999"))).toEqual({ ok: false, status: 404 });

    const venueOnly = await h.submitOk({ bytes: await withDetails(2, [{ header: "venue_name", values: ["Hall"] }]) });
    expect(await h.svc.getRsvpCalendar(tokenFor(venueOnly.runId, "G001"))).toEqual({ ok: false, status: 404 });
    const none = await h.submitOk({ bytes: await without(2) });
    expect(await h.svc.getRsvpCalendar(tokenFor(none.runId, "G001"))).toEqual({ ok: false, status: 404 });

    await h.svc.cancelRun(sub.runId);
    expect(await h.svc.getRsvpCalendar(tokenFor(sub.runId, "G002"))).toEqual({ ok: false, status: 404 });
  });

  it("feature off (no secret): 503", async () => {
    const off = await makeHarness({ env: { rsvpSecret: null, cronSecret: null } });
    expect(await off.svc.getRsvpCalendar("a.b")).toEqual({ ok: false, status: 503 });
    await off.close();
  });
});

describe("the mail layer", () => {
  const sendable = (over: Partial<OutboundMail> = {}): OutboundMail => ({
    messageId: "<m1@gmail.com>", fromAddress: "basilbrass@gmail.com", fromName: "Basil & Brass Events", to: "guest001@acme-corp.in", subject: "[EV-01] Your place is confirmed", text: "hi\n", ...over,
  });

  it("nodemailer sends the attachment as text/calendar; method=PUBLISH", async () => {
    const mailer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    const t = createSmtpTransport({ ...getEnv({}), smtpUser: "basilbrass@gmail.com", smtpPassword: "x" }, mailer);
    await t.send(sendable({ attachments: [{ filename: "invite.ics", contentType: "text/calendar; charset=utf-8; method=PUBLISH", content: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n" }] }));
    // the stream transport returns the raw message on the info object of the underlying call; call it directly for the bytes
    const info = (await mailer.sendMail({
      from: "a@b.test", to: "c@d.test", subject: "s", text: "t",
      attachments: [{ filename: "invite.ics", contentType: "text/calendar; charset=utf-8; method=PUBLISH", content: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", contentDisposition: "attachment" }],
    })) as unknown as { message: Buffer };
    const raw = info.message.toString("utf8");
    expect(raw).toMatch(/Content-Type: text\/calendar; charset=utf-8; method=PUBLISH/i);
    expect(raw).toMatch(/filename=(")?invite\.ics/);
  });

  it("the transport passes attachments through, and a message without any sends exactly what it did before", async () => {
    const calls: Record<string, unknown>[] = [];
    const mailer = { sendMail: async (o: Record<string, unknown>) => { calls.push(o); return { messageId: "<x@y>", rejected: [] } as never; } };
    const t = createSmtpTransport({ ...getEnv({}), smtpUser: "basilbrass@gmail.com", smtpPassword: "x" }, mailer);
    await t.send(sendable());
    expect("attachments" in calls[0]!).toBe(false);
    await t.send(sendable({ attachments: [{ filename: "invite.ics", contentType: "text/calendar; method=PUBLISH", content: "X" }] }));
    expect(calls[1]!.attachments).toEqual([{ filename: "invite.ics", content: "X", contentType: "text/calendar; method=PUBLISH", contentDisposition: "attachment" }]);
  });

  it("the sender: the recipient guard and the sandbox rule still come first, and attachments reach a live transport", async () => {
    const got: OutboundMail[] = [];
    const sender = createSender({
      transport: { configured: true, send: async (m) => { got.push(m); return { messageId: m.messageId }; } },
      reserveLive: async () => true, releaseLive: async () => undefined,
      config: () => ({ mailMode: "live", killSwitch: false, fromAddress: "basilbrass@gmail.com", fromName: "B" }),
    });
    const att = [{ filename: "invite.ics", contentType: "text/calendar; method=PUBLISH", content: "X" }];
    const ctx = { hostEmail: "host@acme-corp.in", guestEmails: ["guest001@acme-corp.in"], runMailMode: "live" as const };
    await expect(sender.deliver({ to: "stranger@acme-corp.in", subject: "s", text: "t", providerMessageId: "<a@b>", attachments: att }, ctx)).rejects.toThrow(/Refusing/);
    expect(await sender.deliver({ to: "guest001@example.com", subject: "s", text: "t", providerMessageId: "<a@b>", attachments: att }, { ...ctx, guestEmails: ["guest001@example.com"] })).toEqual({ status: "sandboxed" });
    expect(got).toHaveLength(0);
    await sender.deliver({ to: "guest001@acme-corp.in", subject: "s", text: "t", providerMessageId: "<a@b>", attachments: att }, ctx);
    expect(got[0]!.attachments).toEqual(att);
    await sender.deliver({ to: "guest001@acme-corp.in", subject: "s", text: "t", providerMessageId: "<a@b>" }, ctx);
    expect("attachments" in got[1]!).toBe(false);
  });
});

void MIN;
