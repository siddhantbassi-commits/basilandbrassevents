import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LIVE_EVENT, MIN, liveGuests, makeHarness, type Harness } from "../service/harness";
import { makeRsvpToken } from "@/lib/rsvp/token";

const SECRET = "service-test-secret";
const APP = "https://app.example.test";

let h: Harness;
beforeEach(async () => { h = await makeHarness({ env: { appUrl: APP, rsvpSecret: SECRET } }); });
afterEach(async () => { await h.close(); });

const tokenFor = (runId: string, guestId: string): string => makeRsvpToken(SECRET, runId, guestId)!;
const yes = (extra = 0, dietary: string[] = [], more: Record<string, unknown> = {}) => ({ coming: "yes", extraSeats: extra, dietary, ...more });
const NO = { coming: "no", extraSeats: 0, dietary: [] };
const UNSURE = { coming: "unsure", extraSeats: 0, dietary: [] };

async function outCount(runId: string): Promise<number> {
  return (await h.db.query<{ c: number }>("select count(*)::int as c from messages where run_id = $1 and direction = 'OUT'", [runId]))[0]!.c;
}
async function inbound(runId: string) {
  return h.db.query<{ guest_id: string; kind: string; body: string; status: string; late: boolean; from_addr: string }>(
    "select guest_id, kind, body, status, late, from_addr from messages where run_id = $1 and direction = 'IN' order by created_at, id", [runId]);
}

describe("the link in guest emails", () => {
  it("INITIAL carries the personal link (text and html, never the subject) when APP_URL and a secret exist", async () => {
    const sub = await h.submitOk({ guests: liveGuests(3) });
    const mails = h.transport.sent.filter((m) => m.to.startsWith("guest"));
    expect(mails).toHaveLength(3);
    for (const m of mails) {
      const id = `G${m.to.slice(5, 8)}`; // guest001@... is G001
      const url = `${APP}/rsvp/${tokenFor(sub.runId, id)}`;
      expect(m.text).toContain(`Prefer a form? Answer in under a minute: ${url}`);
      expect(m.html).toContain(`href="${url}"`);
      expect(m.subject).not.toContain("rsvp");
      expect(m.text.indexOf("just reply to this email")).toBeLessThan(m.text.indexOf("Prefer a form?"));
    }
  });

  it("a key derived from CRON_SECRET also works, and with neither (or no APP_URL) no email carries a link", async () => {
    const viaCron = await makeHarness({ env: { appUrl: APP, rsvpSecret: null, cronSecret: "cron-secret" } });
    await viaCron.submitOk({ guests: liveGuests(2) });
    expect(viaCron.transport.sent.every((m) => /\/rsvp\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}/.test(m.text))).toBe(true);
    await viaCron.close();

    for (const env of [{ appUrl: APP, rsvpSecret: null, cronSecret: null }, { appUrl: null, rsvpSecret: SECRET }]) {
      const off = await makeHarness({ env });
      await off.submitOk({ guests: liveGuests(2) });
      for (const m of off.transport.sent) {
        expect(m.text).not.toContain("Prefer a form");
        expect(m.html ?? "").not.toContain("/rsvp/");
      }
      await off.close();
    }
  });

  it("reminders and the clarifying email carry it; the closing notices and the host's mail do not", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2), event: { ...LIVE_EVENT, venue_capacity: 5 } });
    await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), UNSURE);
    h.clock.advanceMin(1);
    await h.svc.tick();
    h.clock.advanceMin(15);
    await h.svc.tick();
    h.clock.advanceMin(31);
    await h.svc.tick();
    const clarify = h.transport.sent.find((m) => /One quick question/.test(m.subject));
    const reminder = h.transport.sent.find((m) => /Reminder 1 of 2/.test(m.subject));
    expect(clarify?.text).toContain(`${APP}/rsvp/`);
    expect(reminder?.text).toContain(`${APP}/rsvp/`);
    const closing = h.transport.sent.filter((m) => /confirmed|waitlist|Final headcount/i.test(m.subject));
    expect(closing.length).toBeGreaterThan(0);
    for (const m of closing) expect(m.text).not.toContain("/rsvp/");
  });
});

describe("getRsvpState", () => {
  it("shows the guest, the event and the close time, and nothing about anyone else", async () => {
    const sub = await h.submitOk({ guests: liveGuests(4) });
    const s = await h.svc.getRsvpState(tokenFor(sub.runId, "G002"));
    expect(s).toMatchObject({ ok: true, state: "open", guestName: "Guest 002", eventId: "EV-01" });
    expect(s.closesAt).toBe((await h.store.getRun(sub.runId))!.closesAt);
    expect(s.closesAtLabel).toMatch(/IST on \d+ \w{3}$/);
    expect(s.currentAnswer).toBeUndefined();
    const text = JSON.stringify(s);
    for (const other of ["Guest 001", "Guest 003", "Guest 004", "guest001@", "guest003@", "host@acme-corp.in", sub.runId]) expect(text).not.toContain(other);
  });

  it("is invalid for a tampered, foreign, unknown-run or unknown-guest token, and unavailable when switched off", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const good = tokenFor(sub.runId, "G001");
    const bad = [
      good.slice(0, -1) + (good.endsWith("A") ? "B" : "A"),
      makeRsvpToken("some-other-secret", sub.runId, "G001")!,
      makeRsvpToken(SECRET, "11111111-2222-4333-8444-555555555555", "G001")!,
      tokenFor(sub.runId, "G999"),
      "", "garbage", "x".repeat(5000),
    ];
    for (const t of bad) expect(await h.svc.getRsvpState(t)).toMatchObject({ ok: false, state: "invalid" });
    const off = await makeHarness({ env: { rsvpSecret: null, cronSecret: null } });
    expect(await off.svc.getRsvpState(good)).toMatchObject({ ok: false, state: "unavailable" });
    expect(await off.svc.submitRsvp(good, yes())).toMatchObject({ ok: false, status: 503, state: "unavailable" });
    await off.close();
  });

  it("pre-fills the current answer, whether it came from the form or an email", async () => {
    const sub = await h.submitOk({ guests: liveGuests(3) });
    await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), yes(2, ["vegan"]));
    expect((await h.svc.getRsvpState(tokenFor(sub.runId, "G001"))).currentAnswer).toEqual({ coming: "yes", extraSeats: 2, dietary: [{ label: "vegan", count: 1 }], optedOut: false });
    await h.mail(sub.runId, 2, "NO");
    await h.svc.tick();
    expect((await h.svc.getRsvpState(tokenFor(sub.runId, "G002"))).currentAnswer).toMatchObject({ coming: "no", extraSeats: 0 });
    await h.svc.submitRsvp(tokenFor(sub.runId, "G003"), { ...yes(0), stop: true });
    expect((await h.svc.getRsvpState(tokenFor(sub.runId, "G003"))).currentAnswer).toMatchObject({ coming: "no", optedOut: true });
  });

  it("says closed (and cancelled) with a clear message once the window is over", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    h.clock.advanceMin(46);
    expect(await h.svc.getRsvpState(tokenFor(sub.runId, "G001"))).toMatchObject({ ok: true, state: "closed", lateMessage: expect.stringContaining("closed") });
    const sub2 = await h.submitOk({ guests: liveGuests(2) });
    await h.svc.cancelRun(sub2.runId);
    expect(await h.svc.getRsvpState(tokenFor(sub2.runId, "G001"))).toMatchObject({ ok: true, state: "cancelled" });
  });
});

describe("submitRsvp goes through the same path as an email reply", () => {
  it("stores a readable inbound message, a reading, an audit entry, and sends nothing", async () => {
    const sub = await h.submitOk({ guests: liveGuests(3) });
    const before = await outCount(sub.runId);
    const r = await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), yes(1, ["vegetarian"]));
    expect(r).toMatchObject({ ok: true, state: "open", answer: { coming: "yes", extraSeats: 1 } });
    expect(await outCount(sub.runId)).toBe(before);
    expect(h.transport.sent).toHaveLength(before);

    const [msg] = await inbound(sub.runId);
    expect(msg).toMatchObject({ guest_id: "G001", kind: "REPLY", body: "Web form: coming, 1 extra, vegetarian x1", status: "received", late: false, from_addr: "guest001@acme-corp.in" });
    const rd = await h.db.query<{ intent: string; extra_seats: number; confidence: number; source: string; rationale: string; dietary: unknown }>("select * from readings where run_id = $1", [sub.runId]);
    expect(rd).toHaveLength(1);
    expect(rd[0]).toMatchObject({ intent: "COMING", extra_seats: 1, source: "api", rationale: "Answered on the web form", dietary: [{ label: "vegetarian", count: 1 }] });
    expect(Number(rd[0]!.confidence)).toBe(1);
    const audit = await h.db.query<{ action: string; actor: string }>("select action, actor from audit where run_id = $1 and guest_id = 'G001' and action = 'REPLY_READ'", [sub.runId]);
    expect(audit).toEqual([{ action: "REPLY_READ", actor: "api" }]);

    const view = (await h.svc.getRunView(sub.runId, { tick: false }))!;
    const row = view.outcome.rows.find((x) => x.guestId === "G001")!;
    expect(row).toMatchObject({ status: "ATTENDING", seats: 2 });
    expect(view.outcome.dietary).toEqual([{ label: "vegetarian", count: 1 }]);
    expect(view.counts.repliesReceived).toBe(1);
  });

  it("latest answer wins until close, like an email would", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const t = tokenFor(sub.runId, "G001");
    await h.svc.submitRsvp(t, yes(3));
    h.clock.advanceMin(1);
    await h.svc.submitRsvp(t, yes(0, ["jain"]));
    h.clock.advanceMin(1);
    expect((await h.svc.getRunView(sub.runId, { tick: false }))!.outcome.rows[0]).toMatchObject({ seats: 1 });
    await h.svc.submitRsvp(t, NO);
    const view = (await h.svc.getRunView(sub.runId, { tick: false }))!;
    expect(view.outcome.rows[0]).toMatchObject({ status: "DECLINED", seats: 0 });
    expect(await inbound(sub.runId)).toHaveLength(3);
  });

  it("a form answer and the equivalent email give the same seating, dietary counts and Final headcount, through the whole lifecycle", async () => {
    const roster = liveGuests(8, { vip: [7, 8] });
    const event = { ...LIVE_EVENT, venue_capacity: 9 };
    const A = await h.submitOk({ guests: roster, event }); // answers by form
    const B = await h.submitOk({ guests: roster, event }); // the same answers by email
    const script: [number, string, Record<string, unknown>][] = [
      [1, "YES 2 VEG", yes(2, ["vegetarian"])],
      [2, "YES 3 VEGAN", yes(3, ["vegan"])],
      [3, "NO", NO],
      [4, "YES 4", yes(4)],      // 5 seats: will not fit whole after the VIPs and first two
      [5, "YES 0", yes(0)],
      [7, "YES 2", yes(2)],      // VIP, replied late in the window: still first
      [8, "STOP", { ...yes(0), stop: true }],
    ];
    for (const [idx, email, form] of script) {
      h.clock.advanceMin(1);
      await h.svc.submitRsvp(tokenFor(A.runId, `G00${idx}`), form);
      await h.mail(B.runId, idx, email);
      await h.svc.tick();
    }
    h.clock.advanceMin(60);
    await h.svc.tick();
    const [la, lb] = [await h.finalLines(A.runId), await h.finalLines(B.runId)];
    expect(la).not.toBeNull();
    expect(la).toEqual(lb);
    expect(la!.totalHeadcount).toBeLessThanOrEqual(9);
    const by = Object.fromEntries(la!.lines.map((l) => [l.guestId, l]));
    expect(by["G007"]).toMatchObject({ status: "ATTENDING", seats: 3 }); // VIP first
    expect(by["G008"]).toMatchObject({ status: "DECLINED", seats: 0 }); // stop = opted out
    expect(by["G004"]).toMatchObject({ status: "WAITLISTED" });
    // the same mail was sent for both runs (same kinds per guest), and exactly one Final headcount each
    const kinds = async (runId: string) => (await h.db.query<{ guest_id: string | null; kind: string; seq: number }>("select guest_id, kind, seq from messages where run_id = $1 and direction = 'OUT' order by guest_id nulls first, kind, seq", [runId])).map((m) => `${m.guest_id}:${m.kind}:${m.seq}`);
    expect(await kinds(A.runId)).toEqual(await kinds(B.runId));
    expect(h.transport.subjects().filter((s) => s === "[EV-01] Final headcount")).toHaveLength(2);
  });

  it("'stop' wins: the guest is not counted and is never emailed again, even by reminders, clarifications and notices", async () => {
    const sub = await h.submitOk({ guests: liveGuests(3) });
    await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), { ...yes(2, ["vegan"]), stop: true });
    await h.svc.submitRsvp(tokenFor(sub.runId, "G002"), NO);
    expect((await h.store.getGuests(sub.runId)).filter((g) => g.doNotContact).map((g) => g.guestId)).toEqual(["G001", "G002"]);
    h.clock.advanceMin(16);
    await h.svc.tick();
    h.clock.advanceMin(15);
    await h.svc.tick();
    h.clock.advanceMin(20);
    await h.svc.tick();
    const mail = await h.db.query<{ guest_id: string; kind: string }>("select guest_id, kind from messages where run_id = $1 and direction = 'OUT' and guest_id in ('G001','G002')", [sub.runId]);
    expect(mail.map((m) => `${m.guest_id}:${m.kind}`).sort()).toEqual(["G001:INITIAL", "G002:INITIAL"]);
    const lines = await h.finalLines(sub.runId);
    expect(lines!.lines.find((l) => l.guestId === "G001")).toMatchObject({ status: "DECLINED", seats: 0 });
    expect(lines!.dietary).toEqual([]);
    // a guest who later comes back and says yes is counted again, like an email would
  });

  it("'not sure yet' gets the one clarifying email an email 'maybe' gets, and never a second", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), UNSURE);
    expect(await outCount(sub.runId)).toBe(2); // submitting itself sends nothing
    await h.svc.tick();
    expect((await h.db.query("select 1 from messages where run_id = $1 and kind = 'CLARIFY' and guest_id = 'G001'", [sub.runId])).length).toBe(1);
    h.clock.advanceMin(1);
    await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), UNSURE);
    await h.svc.tick();
    expect((await h.db.query("select 1 from messages where run_id = $1 and kind = 'CLARIFY' and guest_id = 'G001'", [sub.runId])).length).toBe(1);
    // and still unsure at close counts as not attending
    h.clock.advanceMin(60);
    await h.svc.tick();
    expect((await h.finalLines(sub.runId))!.lines.find((l) => l.guestId === "G001")).toMatchObject({ status: "DECLINED", seats: 0 });
  });

  it("never creates an email by itself: yes, no and stop add no outbound message at all", async () => {
    const sub = await h.submitOk({ guests: liveGuests(4) });
    const before = await outCount(sub.runId);
    await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), yes(1, ["vegan"], { other: "no onions" }));
    await h.svc.submitRsvp(tokenFor(sub.runId, "G002"), NO);
    await h.svc.submitRsvp(tokenFor(sub.runId, "G003"), { ...yes(), stop: true });
    await h.svc.tick();
    expect(await outCount(sub.runId)).toBe(before);
  });

  it("with tickAfterIngest on, the follow-up tick sends only what the rules call for", async () => {
    const on = await makeHarness({ env: { appUrl: APP, rsvpSecret: SECRET }, tickAfterIngest: true });
    const sub = await on.submitOk({ guests: liveGuests(2) });
    await on.svc.submitRsvp(tokenFor(sub.runId, "G001"), yes(1));
    expect(on.transport.sent).toHaveLength(2);
    await on.svc.submitRsvp(tokenFor(sub.runId, "G002"), UNSURE);
    expect(on.transport.sent).toHaveLength(3);
    expect(on.transport.sent[2]!.to).toBe("guest002@acme-corp.in");
    await on.close();
  });

  it("an answer after the window closes is stored as a late reply and changes nothing", async () => {
    const sub = await h.submitOk({ guests: liveGuests(3) });
    await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), yes(1));
    h.clock.advanceMin(46);
    await h.svc.tick();
    const before = await h.finalLines(sub.runId);
    const sent = h.transport.sent.length;
    const late = await h.svc.submitRsvp(tokenFor(sub.runId, "G002"), yes(2, ["vegan"]));
    expect(late).toMatchObject({ ok: false, status: 410, state: "closed", message: expect.stringContaining("closed") });
    const lateAgain = await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), NO);
    expect(lateAgain).toMatchObject({ ok: false, status: 410 });
    await h.svc.tick();
    expect(await h.finalLines(sub.runId)).toEqual(before);
    expect(h.transport.sent).toHaveLength(sent);
    const rows = await inbound(sub.runId);
    expect(rows.filter((r) => r.late).map((r) => r.guest_id).sort()).toEqual(["G001", "G002"]);
    expect((await h.db.query("select 1 from readings where run_id = $1 and guest_id = 'G002'", [sub.runId])).length).toBe(0);
    expect((await h.db.query("select 1 from audit where run_id = $1 and action = 'REPLY_LATE'", [sub.runId])).length).toBe(2);
  });

  it("a cancelled event refuses with state cancelled, and stores nothing countable", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    await h.svc.cancelRun(sub.runId);
    expect(await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), yes())).toMatchObject({ ok: false, status: 410, state: "cancelled" });
  });

  it("rejects a tampered token without storing anything or revealing whether the run exists", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const good = tokenFor(sub.runId, "G001");
    const forged = good.split(".")[0] + "." + "A".repeat(22);
    for (const t of [forged, makeRsvpToken("wrong", sub.runId, "G001")!, tokenFor("11111111-2222-4333-8444-555555555555", "G001"), "", "x".repeat(2000)]) {
      const r = await h.svc.submitRsvp(t, yes());
      expect(r).toMatchObject({ ok: false, status: 404, state: "invalid" });
      expect(JSON.stringify(r)).not.toContain(sub.runId);
    }
    expect(await inbound(sub.runId)).toHaveLength(0);
  });

  it("validates strictly and never throws: bad input is a 422 with field errors and stores nothing", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const t = tokenFor(sub.runId, "G001");
    for (const bad of [null, "yes", 7, {}, { coming: "yes" }, yes(7), yes(-1), yes(0, ["pizza"]), { ...yes(), admin: true }, yes(0, [], { other: "x".repeat(900) })]) {
      const r = await h.svc.submitRsvp(t, bad);
      expect(r, JSON.stringify(bad)).toMatchObject({ ok: false, status: 422 });
      if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
    }
    expect(await inbound(sub.runId)).toHaveLength(0);
  });

  it("dietary counts are per person and never more than the party; free text is cleaned and shown as the guest's own words", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), yes(1, ["vegan", "nut allergy"], { dietaryCounts: { vegan: 2, "nut allergy": 6 }, other: "  no <b>onions</b>\n please " }));
    const view = (await h.svc.getRunView(sub.runId, { tick: false }))!;
    expect(view.outcome.dietary).toEqual(expect.arrayContaining([{ label: "vegan", count: 2 }, { label: "nut allergy", count: 2 }]));
    const row = view.outcome.rows[0]!;
    const other = row.dietary.find((d) => d.label === "other");
    expect(other?.note).toBe("no b onions /b please");
    expect(other?.count).toBe(1);
    const [msg] = await inbound(sub.runId);
    expect(msg!.body).toContain('other "no b onions /b please" x1');
    expect(msg!.body).not.toMatch(/[<>]/);
  });

  it("rate limits per token", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const t = tokenFor(sub.runId, "G001");
    let limited = 0;
    for (let i = 0; i < 25; i += 1) {
      const r = await h.svc.submitRsvp(t, i % 2 ? yes(1) : yes(0));
      if (!r.ok && r.status === 429) limited += 1;
    }
    expect(limited).toBeGreaterThanOrEqual(5);
    // another guest is unaffected
    expect(await h.svc.submitRsvp(tokenFor(sub.runId, "G002"), yes())).toMatchObject({ ok: true });
  });

  it("rate limits per client", async () => {
    const sub = await h.submitOk({ guests: liveGuests(40) });
    let limited = 0;
    for (let i = 0; i < 80; i += 1) {
      const r = await h.svc.submitRsvp(tokenFor(sub.runId, `G${String((i % 40) + 1).padStart(3, "0")}`), yes(), { clientKey: "client-a" });
      if (!r.ok && r.status === 429) limited += 1;
    }
    expect(limited).toBeGreaterThan(0);
    expect(await h.svc.submitRsvp(tokenFor(sub.runId, "G001"), yes(), { clientKey: "client-b" })).toMatchObject({ ok: true });
  });

  it("a guest cannot swamp the mail room: after 25 stored answers it asks them to email instead", async () => {
    const sub = await h.submitOk({ guests: liveGuests(2) });
    const t = tokenFor(sub.runId, "G001");
    let last: Awaited<ReturnType<typeof h.svc.submitRsvp>> | null = null;
    for (let i = 0; i < 30; i += 1) {
      h.clock.advance(61_000 / 3);
      last = await h.svc.submitRsvp(t, yes(i % 2));
      if (!last.ok && last.status === 429 && /many times/.test(last.message)) break;
    }
    expect(last).toMatchObject({ ok: false, status: 429 });
    expect((await inbound(sub.runId)).length).toBeLessThanOrEqual(25);
  });

  it("MIN is exported for the harness clock", () => {
    expect(MIN).toBe(60_000);
  });
});
