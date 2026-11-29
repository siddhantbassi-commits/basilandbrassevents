/**
 * The service is built from injected pieces. This test drives it with tiny fakes of the engine and the reader (no real
 * engine, no real reader), to show the seams hold and the service adds no rules of its own to the engine's decisions.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createMigratedPglite } from "../../src/lib/db";
import { createStore } from "../../src/lib/db/store";
import { createService } from "../../src/lib/app/service";
import type { EngineApi, ReaderApi } from "../../src/lib/app/deps";
import { getEnv } from "../../src/lib/env";
import type { Db } from "../../src/lib/db/port";
import type { GuestState, Reading, Outcome, FinalOutcome } from "../../src/lib/types";
import { FakeInbox, FakeTransport, SMTP_USER, Clock } from "./harness";

let db: Db;
afterEach(async () => { await db.close(); });

const state = (guestId: string, over: Partial<GuestState> = {}): GuestState => ({
  guestId, phase: "NOT_CONTACTED", initialSent: false, remindersSent: 0, clarificationsSent: 0, seats: 0, plusOneUnknown: false, decidedAt: null, dietary: [],
  lastReplyAt: null, everReplied: false, bounced: false, doNotContact: false, hostOverride: null, ...over,
});

const outcome = (states: Record<string, GuestState>, cap: number): Outcome => {
  const rows = Object.values(states).map((s) => ({
    guestId: s.guestId, name: s.guestId, email: "", vip: false, status: s.phase === "COMING" ? ("ATTENDING" as const) : ("NO_REPLY" as const), seats: s.phase === "COMING" ? s.seats : 0,
    requestedSeats: s.seats, phase: s.phase, reason: "fake", silentVip: false, dietary: [], decidedAt: s.decidedAt, plusOneUnknown: false, bounced: false,
  }));
  const total = rows.reduce((n, r) => n + r.seats, 0);
  return { rows, capacity: cap, totalHeadcount: total, seatsFree: cap - total, dietary: [], waitlist: [], projectedMin: total, projectedMax: total, silentVips: [] };
};

const fakeEngine: EngineApi = {
  parseAndValidateRoster: async (bytes) => {
    const j = JSON.parse(new TextDecoder().decode(bytes)) as { guests: string[]; host: string };
    if (!j.host) return { ok: false, errors: [{ severity: "error", code: "NO_HOST_EMAIL", message: "no host" }], warnings: [] };
    return {
      ok: true, warnings: [],
      roster: {
        event: { eventId: "FAKE-1", eventName: "Fake", venueCapacity: 5, hostEmail: j.host, reminderGapMinutes: 10, rsvpWindowMinutes: 30 },
        guests: j.guests.map((e, i) => ({ guestId: `F${i + 1}`, name: `Fake ${i + 1}`, email: e, vip: false })),
      },
    };
  },
  foldGuest: (_run, g, events) => {
    let s = state(g.guestId);
    for (const e of events) {
      if (e.type === "SENT" && e.kind === "INITIAL") s = { ...s, initialSent: true, phase: "AWAITING" };
      if (e.type === "REPLY" && e.reading.intent === "COMING") s = { ...s, phase: "COMING", seats: 1 + (e.reading.extraSeats ?? 0), everReplied: true, decidedAt: e.at };
    }
    return s;
  },
  planDue: (run, guests, states, now) => ({
    shouldClose: now >= run.closesAt,
    sends: now >= run.closesAt ? [] : guests.filter((g) => !(states[g.guestId]?.initialSent)).map((g) => ({ guestId: g.guestId, kind: "INITIAL" as const, seq: 1 })),
  }),
  computeOutcome: (run, _g, states) => outcome(states, run.capacity),
  computeFinal: (run, _g, states): FinalOutcome => {
    const o = outcome(states, run.capacity);
    return { ...o, finalEmail: { subject: `[${run.eventId}] Final headcount`, body: `Total headcount: ${o.totalHeadcount}` }, escalations: [], guestNotices: [] };
  },
  renderGuestEmail: (kind, ctx) => ({ subject: `[${ctx.run.eventId}] ${kind}`, text: `fake ${kind} for ${ctx.guest.guestId}`, html: "<p>fake</p>" }),
  renderRosterProblemEmail: (id) => ({ subject: `[${id ?? "NO-EVENT-ID"}] problem`, text: "problem", html: "<p>problem</p>" }),
  makeReplyAddress: (base, code, idx) => base.replace("@", `+${code}-${idx}@`),
  parseReplyToken: (t) => { const m = /\+([a-z0-9]{6})-(\d+)@/.exec(t); return m ? { shortCode: m[1]!, guestIdx: Number(m[2]) } : null; },
};

const fakeReader: ReaderApi = {
  readReply: async (i): Promise<Reading> => ({ intent: /yes/i.test(i.replyText) ? "COMING" : "UNCLEAR", extraSeats: 0, extraSeatsAmbiguous: false, dietary: [], confidence: 0.9, source: "rules", rationale: "fake" }),
  readWithRules: () => { throw new Error("not used"); },
  stripQuotedText: (t) => t,
  detectAutoReply: () => null,
};

describe("the service over fake engine and reader", () => {
  it("submit, reply, close: the service only moves data between the seams", async () => {
    db = await createMigratedPglite();
    const clock = new Clock();
    const transport = new FakeTransport();
    const svc = createService({
      getStore: async () => createStore(db), engine: fakeEngine, reader: fakeReader, transport, inbox: new FakeInbox(), now: clock.now,
      env: () => ({ ...getEnv({}), smtpUser: SMTP_USER, smtpPassword: "x" }), lazyThrottleMs: 0, imapMinIntervalMs: 0, tickAfterIngest: false,
    });
    const bytes = new TextEncoder().encode(JSON.stringify({ host: "host@acme.in", guests: ["a@acme.in", "b@acme.in"] }));
    const r = await svc.submitRoster({ bytes, source: "api" });
    expect(r).toMatchObject({ ok: true, eventId: "FAKE-1", guestCount: 2, firstEmailsSent: 2 });
    if (!r.ok) return;
    expect(transport.sent.map((m) => m.subject)).toEqual(["[FAKE-1] INITIAL", "[FAKE-1] INITIAL"]);
    expect(transport.sent.find((m) => m.to === "a@acme.in")!.replyTo).toMatch(/^basilbrass\+[a-z0-9]{6}-1@gmail\.com$/);
    expect(await svc.ingestReply(r.runId, { guestId: "F1", body: "yes please" })).toMatchObject({ matched: true, intent: "COMING" });
    expect((await svc.getRunView(r.runId, { tick: false }))!.outcome.totalHeadcount).toBe(1);
    clock.advanceMin(30);
    const t = await svc.tick();
    expect(t.closed).toBe(1);
    const f = await svc.getFinal(r.runId, { tick: false });
    expect(f).toMatchObject({ closed: true, final: { finalEmail: { body: "Total headcount: 1" } } });
    expect(transport.sent.at(-1)).toMatchObject({ subject: "[FAKE-1] Final headcount", to: "host@acme.in" });
    // a bad file: host told, no run
    const bad = await svc.submitRoster({ bytes: new TextEncoder().encode(JSON.stringify({ host: "", guests: [] })), source: "api" });
    expect(bad).toMatchObject({ ok: false, status: 422, hostNotified: false });
  });
});
