import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/app/service", () => ({
  submitRoster: vi.fn(),
  validateOnly: vi.fn(),
  getRunView: vi.fn(),
  listRuns: vi.fn(),
  getFinal: vi.fn(),
  getMessages: vi.fn(),
  ingestReply: vi.fn(),
  closeRunNow: vi.fn(),
  cancelRun: vi.fn(),
  hostOverride: vi.fn(),
  tick: vi.fn(),
  health: vi.fn(),
}));

import * as service from "@/lib/app/service";
import * as events from "@/app/api/events/route";
import * as validate from "@/app/api/validate/route";
import * as upload from "@/app/api/upload/route";
import * as rosters from "@/app/api/rosters/route";
import * as eventById from "@/app/api/events/[id]/route";
import * as finalRoute from "@/app/api/events/[id]/final/route";
import * as messagesRoute from "@/app/api/events/[id]/messages/route";
import * as repliesRoute from "@/app/api/events/[id]/replies/route";
import * as closeRoute from "@/app/api/events/[id]/close/route";
import * as cancelRoute from "@/app/api/events/[id]/cancel/route";
import * as overrideRoute from "@/app/api/events/[id]/override/route";
import * as tickRoute from "@/app/api/worker/tick/route";
import * as healthRoute from "@/app/api/health/route";
import * as openapiRoute from "@/app/api/openapi.json/route";
import { BASE, FAKE_XLSX, RUN_ID, XLSX_TYPE, bodyOf, ctx, finalOutcome, get, message, multipartWith, post, view } from "./helpers";

const svc = vi.mocked(service);

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  delete process.env.CRON_SECRET;
  delete process.env.VERCEL_GIT_COMMIT_SHA;
});

function expectJsonNoStore(res: Response) {
  expect(res.headers.get("content-type")).toMatch(/application\/json/);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("access-control-allow-origin")).toBe("*");
}

const submitOk = { ok: true as const, runId: RUN_ID, eventId: "EV-01", guestCount: 3, warnings: [], firstEmailsSent: 3, mailMode: "sandbox" as const };

describe("POST /api/events", () => {
  it("201 with the documented body, links and Location, for every content type", async () => {
    svc.submitRoster.mockResolvedValue(submitOk);
    const variants: Request[] = [
      post("/api/events", { body: multipartWith("anything", FAKE_XLSX) }),
      post("/api/events", { body: FAKE_XLSX, type: XLSX_TYPE }),
      post("/api/events", { body: FAKE_XLSX, type: "application/octet-stream" }),
      post("/api/events", { body: JSON.stringify({ file_base64: Buffer.from(FAKE_XLSX).toString("base64") }), type: "application/json" }),
    ];
    for (const req of variants) {
      const res = await events.POST(req);
      expect(res.status).toBe(201);
      expectJsonNoStore(res);
      const b = await bodyOf(res);
      expect(b).toMatchObject({ ok: true, runId: RUN_ID, eventId: "EV-01", guestCount: 3, warnings: [], firstEmailsSent: 3, mailMode: "sandbox" });
      expect(b.links).toEqual({
        view: `${BASE}/api/events/${RUN_ID}`,
        final: `${BASE}/api/events/${RUN_ID}/final`,
        messages: `${BASE}/api/events/${RUN_ID}/messages`,
      });
      expect(res.headers.get("location")).toBe(`${BASE}/api/events/${RUN_ID}`);
    }
    expect(svc.submitRoster).toHaveBeenCalledTimes(4);
  });

  it("passes bytes, source, options and a hashed client key to the service", async () => {
    svc.submitRoster.mockResolvedValue(submitOk);
    await events.POST(post("/api/events?mail_mode=sandbox&clock_speed=60", { body: multipartWith("f", FAKE_XLSX, "r.xlsx"), headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" } }));
    const arg = svc.submitRoster.mock.calls[0]?.[0];
    expect(arg).toMatchObject({ source: "api", mailMode: "sandbox", clockSpeed: 60, filename: "r.xlsx" });
    expect(Array.from(arg?.bytes ?? [])).toEqual(Array.from(FAKE_XLSX));
    expect(arg?.clientKey).toMatch(/^[0-9a-f]{64}$/);
    expect(arg?.clientKey).not.toContain("203.0.113.9");
  });

  it("builds absolute links from proxy headers", async () => {
    svc.submitRoster.mockResolvedValue(submitOk);
    const res = await events.POST(post("/api/events", { body: FAKE_XLSX, type: "application/octet-stream", headers: { "x-forwarded-host": "curtain.example.app", "x-forwarded-proto": "https" } }));
    const b = await bodyOf(res);
    expect((b.links as { view: string }).view).toBe(`https://curtain.example.app/api/events/${RUN_ID}`);
  });

  it("returns the service's 422 with every error, warnings and hostNotified", async () => {
    const errors = [
      { severity: "error" as const, code: "BAD_NUMBER", sheet: "Event" as const, row: 2, column: "venue_capacity", message: "venue_capacity must be a positive whole number." },
      { severity: "error" as const, code: "GUEST_NO_EMAIL", sheet: "Guests" as const, row: 3, guestId: "G002", message: "Guest G002 has no email address." },
      { severity: "error" as const, code: "DUPLICATE_GUEST_ID", sheet: "Guests" as const, row: 4, guestId: "G002", message: "Guest id G002 appears twice." },
    ];
    svc.submitRoster.mockResolvedValue({ ok: false, status: 422, message: "The roster has 3 problems.", errors, warnings: [], hostNotified: true });
    const res = await events.POST(post("/api/events", { body: FAKE_XLSX, type: "application/octet-stream" }));
    expect(res.status).toBe(422);
    expectJsonNoStore(res);
    const b = await bodyOf(res);
    expect(b).toMatchObject({ ok: false, message: "The roster has 3 problems.", hostNotified: true });
    expect(b.errors).toEqual(errors);
  });

  it.each([400, 413, 415, 429, 503] as const)("passes the service status %s through", async (status) => {
    svc.submitRoster.mockResolvedValue({ ok: false, status, message: `service said ${status}`, errors: [], warnings: [], hostNotified: false });
    const res = await events.POST(post("/api/events", { body: FAKE_XLSX, type: "application/octet-stream" }));
    expect(res.status).toBe(status);
    const b = await bodyOf(res);
    expect(b).toMatchObject({ ok: false, message: `service said ${status}` });
    expect(Array.isArray(b.errors) && b.errors.length > 0).toBe(true);
    if (status === 429) expect(res.headers.get("retry-after")).toBeTruthy();
  });

  it("rejects bad intake before calling the service: 400, 415, 413", async () => {
    const empty = await events.POST(post("/api/events", { body: new Uint8Array(0), type: "application/octet-stream" }));
    expect(empty.status).toBe(400);
    const wrong = await events.POST(post("/api/events", { body: "hi", type: "text/plain" }));
    expect(wrong.status).toBe(415);
    const big = await events.POST(post("/api/events", { body: new Uint8Array(2 * 1024 * 1024 + 1), type: "application/octet-stream" }));
    expect(big.status).toBe(413);
    for (const r of [empty, wrong, big]) {
      const b = await bodyOf(r);
      expect(b.ok).toBe(false);
      expect(typeof b.message).toBe("string");
      expect(Array.isArray(b.errors)).toBe(true);
    }
    expect(svc.submitRoster).not.toHaveBeenCalled();
  });

  it("a service exception is a plain JSON 500 with no internals", async () => {
    svc.submitRoster.mockRejectedValue(new Error("connect ECONNREFUSED 10.1.2.3:5432 at /srv/app/src/lib/db/pool.ts:41"));
    const res = await events.POST(post("/api/events", { body: FAKE_XLSX, type: "application/octet-stream" }));
    expect(res.status).toBe(500);
    expectJsonNoStore(res);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("Something went wrong on our side");
    expect(text).not.toMatch(/ECONNREFUSED|10\.1\.2\.3|\.ts|stack|at /);
  });

  it("aliases /api/upload and /api/rosters behave the same", async () => {
    svc.submitRoster.mockResolvedValue(submitOk);
    for (const mod of [upload, rosters]) {
      const res = await mod.POST(post("/api/upload", { body: multipartWith("file", FAKE_XLSX) }));
      expect(res.status).toBe(201);
      expect(await bodyOf(res)).toMatchObject({ ok: true, runId: RUN_ID });
    }
  });
});

describe("POST /api/validate", () => {
  it("200 for a valid roster and sends nothing", async () => {
    svc.validateOnly.mockResolvedValue({ ok: true, errors: [], warnings: [{ severity: "warning", code: "ROSTER_OVER_CAPACITY", message: "More guests than seats." }], eventId: "EV-01", guestCount: 3 });
    const res = await validate.POST(post("/api/validate", { body: FAKE_XLSX, type: "application/octet-stream" }));
    expect(res.status).toBe(200);
    expect(await bodyOf(res)).toMatchObject({ ok: true, valid: true, eventId: "EV-01", guestCount: 3 });
    expect(svc.submitRoster).not.toHaveBeenCalled();
  });

  it.each([
    ["NOT_XLSX", 415],
    ["TOO_LARGE", 413],
    ["EMPTY_FILE", 400],
    ["MISSING_SHEET", 422],
    ["CORRUPT_FILE", 422],
  ])("maps %s to %i", async (code, status) => {
    svc.validateOnly.mockResolvedValue({ ok: false, errors: [{ severity: "error", code, sheet: "File", message: `problem ${code}` }], warnings: [] });
    const res = await validate.POST(post("/api/validate", { body: FAKE_XLSX, type: "application/octet-stream" }));
    expect(res.status).toBe(status);
    expect(await bodyOf(res)).toMatchObject({ ok: false, valid: false });
  });
});

describe("GET /api/events", () => {
  it("lists runs and honours limit/tick", async () => {
    svc.listRuns.mockResolvedValue([{ runId: RUN_ID, eventId: "EV-01", eventName: "Gala", phase: "OPEN", startedAt: 1, closesAt: 2, capacity: 10, guests: 3, headcount: 1, mailMode: "sandbox" }]);
    const res = await events.GET(get("/api/events?limit=5&tick=0"));
    expect(res.status).toBe(200);
    expect(await bodyOf(res)).toMatchObject({ ok: true, count: 1 });
    expect(svc.listRuns).toHaveBeenCalledWith({ limit: 5, tick: false });
  });
  it("clamps silly limits", async () => {
    svc.listRuns.mockResolvedValue([]);
    await events.GET(get("/api/events?limit=99999"));
    expect(svc.listRuns).toHaveBeenCalledWith({ limit: 200, tick: true });
    await events.GET(get("/api/events?limit=abc"));
    expect(svc.listRuns).toHaveBeenLastCalledWith({ limit: 50, tick: true });
  });
});

describe("GET /api/events/[id]", () => {
  it("returns the RunView plus the flat block", async () => {
    svc.getRunView.mockResolvedValue(view({ now: 1_300_000 }));
    const res = await eventById.GET(get(`/api/events/${RUN_ID}`), ctx(RUN_ID));
    expect(res.status).toBe(200);
    const b = await bodyOf(res);
    expect(b).toMatchObject({
      ok: true, status: "OPEN", phase: "OPEN", open: true, closed: false, headcount: 2, capacity: 10, attending: 1, declined: 1, waitlisted: 1, noReply: 1,
      closesAt: 1_600_000, secondsRemaining: 300, runId: RUN_ID, eventId: "EV-01",
    });
    expect(b.run).toBeDefined();
    expect(b.outcome).toBeDefined();
    expect(b.counts).toBeDefined();
    expect((b.summary as { status: string }).status).toBe("OPEN");
    expect(b.guests).toEqual(expect.arrayContaining([expect.objectContaining({ guestId: "G001", status: "ATTENDING", seats: 2 })]));
    expect(b.dietary).toEqual({ vegan: 1 });
  });

  it("secondsRemaining is real seconds under a demo clock", async () => {
    svc.getRunView.mockResolvedValue(view({ now: 1_000_000, clockSpeed: 60 }));
    const b = await bodyOf(await eventById.GET(get(`/api/events/${RUN_ID}`), ctx(RUN_ID)));
    expect(b.secondsRemaining).toBe(10); // 600 virtual seconds / 60
  });

  it("closed run: open false, secondsRemaining 0", async () => {
    svc.getRunView.mockResolvedValue(view({ phase: "CLOSED", final: finalOutcome() }));
    const b = await bodyOf(await eventById.GET(get(`/api/events/${RUN_ID}`), ctx(RUN_ID)));
    expect(b).toMatchObject({ status: "CLOSED", open: false, closed: true, secondsRemaining: 0 });
  });

  it("tick=0 disables the lazy tick", async () => {
    svc.getRunView.mockResolvedValue(view());
    await eventById.GET(get(`/api/events/${RUN_ID}?tick=0`), ctx(RUN_ID));
    expect(svc.getRunView).toHaveBeenCalledWith(RUN_ID, { tick: false });
  });

  it("unknown run id is 404 JSON", async () => {
    svc.getRunView.mockResolvedValue(null);
    const res = await eventById.GET(get(`/api/events/${RUN_ID}`), ctx(RUN_ID));
    expect(res.status).toBe(404);
    expectJsonNoStore(res);
    expect(await bodyOf(res)).toMatchObject({ ok: false });
  });

  it.each(["../../etc/passwd", "a b", "x".repeat(300), "%00", "<script>", "'; drop table runs;--", "", "../", "a/b"])("malformed id %j is 404 and never reaches the database", async (id) => {
    for (const mod of [eventById.GET, finalRoute.GET, messagesRoute.GET]) {
      const res = await mod(get(`/api/events/x`), ctx(id));
      expect(res.status).toBe(404);
      expect((await bodyOf(res)).ok).toBe(false);
    }
    expect(svc.getRunView).not.toHaveBeenCalled();
    expect(svc.getFinal).not.toHaveBeenCalled();
    expect(svc.getMessages).not.toHaveBeenCalled();
    expect(svc.listRuns).not.toHaveBeenCalled(); // "../" etc. fail the shape check before any lookup
  });

  it("an event id (EV-01) resolves to the newest run of that event", async () => {
    const newer = "11111111-1111-4111-8111-111111111111";
    svc.listRuns.mockResolvedValue([
      { runId: RUN_ID, eventId: "EV-01", eventName: "A", phase: "CLOSED", startedAt: 100, closesAt: 200, capacity: 1, guests: 1, headcount: 0, mailMode: "sandbox" },
      { runId: newer, eventId: "EV-01", eventName: "B", phase: "OPEN", startedAt: 900, closesAt: 999, capacity: 1, guests: 1, headcount: 0, mailMode: "sandbox" },
    ]);
    svc.getRunView.mockResolvedValue(view());
    const res = await eventById.GET(get("/api/events/ev-01"), ctx("ev-01"));
    expect(res.status).toBe(200);
    expect(svc.getRunView).toHaveBeenCalledWith(newer, { tick: true });
  });

  it("an event id nobody uploaded is 404", async () => {
    svc.listRuns.mockResolvedValue([]);
    const res = await eventById.GET(get("/api/events/EV-99"), ctx("EV-99"));
    expect(res.status).toBe(404);
    expect(svc.getRunView).not.toHaveBeenCalled();
  });

  it("a database complaint about the key is 404, any other failure is a clean 500", async () => {
    svc.getRunView.mockRejectedValueOnce(new Error('invalid input syntax for type uuid: "x"'));
    expect((await eventById.GET(get("/x"), ctx(RUN_ID))).status).toBe(404);
    svc.getRunView.mockRejectedValueOnce(new Error("pool exhausted"));
    const res = await eventById.GET(get("/x"), ctx(RUN_ID));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("pool");
  });

  it("works when params is a rejected promise: still JSON 500", async () => {
    const res = await eventById.GET(get("/x"), { params: Promise.reject(new Error("boom")) });
    expect(res.status).toBe(500);
    expect((await bodyOf(res)).message).toBe("Something went wrong on our side");
  });
});

describe("GET /api/events/[id]/final", () => {
  it("open: closed=false with closesAt and secondsRemaining", async () => {
    svc.getFinal.mockResolvedValue({ closed: false });
    svc.getRunView.mockResolvedValue(view({ now: 1_300_000 }));
    const res = await finalRoute.GET(get(`/api/events/${RUN_ID}/final`), ctx(RUN_ID));
    expect(res.status).toBe(200);
    expect(await bodyOf(res)).toMatchObject({ ok: true, closed: false, closesAt: 1_600_000, secondsRemaining: 300 });
  });

  it("closed: parsed lines, total, dietary, escalations and the raw email", async () => {
    svc.getFinal.mockResolvedValue({ closed: true, final: finalOutcome() });
    const res = await finalRoute.GET(get(`/api/events/${RUN_ID}/final`), ctx(RUN_ID));
    expect(res.status).toBe(200);
    const b = await bodyOf(res);
    expect(b).toMatchObject({
      ok: true, closed: true, subject: "[EV-01] Final headcount", totalHeadcount: 2,
      dietary: { vegan: 1, vegetarian: 1 },
      escalations: [{ guestId: "G004", subject: "[EV-01] ESCALATION [G004]", body: "VIP G004 did not reply." }],
    });
    expect(b.lines).toEqual([
      { guestId: "G001", status: "ATTENDING", seats: 2 },
      { guestId: "G002", status: "DECLINED", seats: 0 },
      { guestId: "G003", status: "WAITLISTED", seats: 0 },
      { guestId: "G004", status: "NO_REPLY", seats: 0 },
    ]);
    expect(String(b.body)).toContain("Total headcount: 2");
  });

  it("unknown run is 404", async () => {
    svc.getFinal.mockResolvedValue(null);
    expect((await finalRoute.GET(get("/x"), ctx(RUN_ID))).status).toBe(404);
  });
});

describe("GET /api/events/[id]/messages", () => {
  it("returns the messages and forwards filters", async () => {
    svc.getMessages.mockResolvedValue([message(), message({ id: "m2", direction: "IN", kind: "REPLY" })]);
    const res = await messagesRoute.GET(get(`/api/events/${RUN_ID}/messages?direction=out&guest_id=G001`), ctx(RUN_ID));
    expect(res.status).toBe(200);
    expect(await bodyOf(res)).toMatchObject({ ok: true, count: 2, runId: RUN_ID });
    expect(svc.getMessages).toHaveBeenCalledWith(RUN_ID, { direction: "OUT", guestId: "G001", html: false });
  });
  it("adds the styled html only when asked (?html=1)", async () => {
    svc.getMessages.mockResolvedValue([message()]);
    await messagesRoute.GET(get(`/api/events/${RUN_ID}/messages?html=1`), ctx(RUN_ID));
    expect(svc.getMessages).toHaveBeenLastCalledWith(RUN_ID, { direction: undefined, guestId: undefined, html: true });
  });
  it("bad direction is 400; unknown run is 404", async () => {
    expect((await messagesRoute.GET(get(`/x?direction=sideways`), ctx(RUN_ID))).status).toBe(400);
    svc.getMessages.mockResolvedValue(null);
    expect((await messagesRoute.GET(get("/x"), ctx(RUN_ID))).status).toBe(404);
  });
});

describe("POST /api/events/[id]/replies", () => {
  const matched = { ok: true as const, matched: true as const, guestId: "G001", intent: "COMING", late: false, duplicate: false };

  it("tolerates field naming: guest_id/guestId, body/text/message, message_id/messageId", async () => {
    svc.ingestReply.mockResolvedValue(matched);
    const variants = [
      { guest_id: "G001", body: "Yes!", message_id: "m-1" },
      { guestId: "G001", text: "Yes!", messageId: "m-1" },
      { guest_id: "G001", message: "Yes!", message_id: "m-1" },
    ];
    for (const v of variants) {
      const res = await repliesRoute.POST(post(`/api/events/${RUN_ID}/replies`, { type: "application/json", body: JSON.stringify(v) }), ctx(RUN_ID));
      expect(res.status).toBe(200);
      expect(await bodyOf(res)).toEqual(matched);
    }
    for (const call of svc.ingestReply.mock.calls) {
      expect(call[1]).toMatchObject({ guestId: "G001", body: "Yes!", messageId: "m-1" });
    }
  });

  it("accepts from/subject/to and an ISO or numeric time", async () => {
    svc.ingestReply.mockResolvedValue(matched);
    await repliesRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ from: "g@example.com", subject: "Re: [EV-01]", to: "rsvp+abc123.1@example.com", body: "yes", at: "2026-11-29T10:00:00Z" }) }), ctx(RUN_ID));
    expect(svc.ingestReply.mock.calls[0]?.[1]).toMatchObject({ from: "g@example.com", subject: "Re: [EV-01]", to: "rsvp+abc123.1@example.com", at: Date.parse("2026-11-29T10:00:00Z") });
    await repliesRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G1", body: "yes", at: 1234567890123 }) }), ctx(RUN_ID));
    expect(svc.ingestReply.mock.calls[1]?.[1]).toMatchObject({ at: 1234567890123 });
  });

  it("form-urlencoded and plain-text bodies work", async () => {
    svc.ingestReply.mockResolvedValue(matched);
    await repliesRoute.POST(post("/x", { type: "application/x-www-form-urlencoded", body: "guest_id=G001&body=Yes+please" }), ctx(RUN_ID));
    expect(svc.ingestReply.mock.calls[0]?.[1]).toMatchObject({ guestId: "G001", body: "Yes please" });
    await repliesRoute.POST(post(`/x?guest_id=G002`, { type: "text/plain", body: "I will come" }), ctx(RUN_ID));
    expect(svc.ingestReply.mock.calls[1]?.[1]).toMatchObject({ guestId: "G002", body: "I will come" });
  });

  it("400 for no body, garbage JSON, missing guest, missing text", async () => {
    const bad = [
      post("/x"),
      post("/x", { type: "application/json", body: "{oops" }),
      post("/x", { type: "application/json", body: JSON.stringify({ body: "yes" }) }),
      post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G001" }) }),
      post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G001", body: "   " }) }),
      post("/x", { type: "application/json", body: "[1]" }),
    ];
    for (const req of bad) {
      const res = await repliesRoute.POST(req, ctx(RUN_ID));
      expect(res.status).toBe(400);
      expect((await bodyOf(res)).ok).toBe(false);
    }
    expect(svc.ingestReply).not.toHaveBeenCalled();
  });

  it("413 for an oversized reply", async () => {
    const res = await repliesRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G001", body: "y".repeat(60_000) }) }), ctx(RUN_ID));
    expect(res.status).toBe(413);
  });

  it("unmatched results are returned as is; service failures keep their status", async () => {
    svc.ingestReply.mockResolvedValueOnce({ ok: true, matched: false, reason: "RUN_CLOSED" });
    const r1 = await repliesRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G001", body: "yes" }) }), ctx(RUN_ID));
    expect(await bodyOf(r1)).toEqual({ ok: true, matched: false, reason: "RUN_CLOSED" });
    svc.ingestReply.mockResolvedValueOnce({ ok: false, status: 404, message: "No guest G099 in this run." });
    const r2 = await repliesRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G099", body: "yes" }) }), ctx(RUN_ID));
    expect(r2.status).toBe(404);
    expect(await bodyOf(r2)).toMatchObject({ ok: false, message: "No guest G099 in this run." });
  });

  it("unknown or malformed run is 404 before reading the body", async () => {
    const res = await repliesRoute.POST(post("/x", { type: "application/json", body: "{}" }), ctx("not a run!"));
    expect(res.status).toBe(404);
  });
});

describe("close, cancel, override", () => {
  it("close and cancel: 200 on success, 409 when refused, 404 when unknown", async () => {
    svc.closeRunNow.mockResolvedValueOnce({ ok: true });
    const ok = await closeRoute.POST(post("/x"), ctx(RUN_ID));
    expect(ok.status).toBe(200);
    expect(await bodyOf(ok)).toMatchObject({ ok: true, runId: RUN_ID });
    svc.closeRunNow.mockResolvedValueOnce({ ok: false, message: "The run is already closed." });
    expect((await closeRoute.POST(post("/x"), ctx(RUN_ID))).status).toBe(409);
    svc.cancelRun.mockResolvedValueOnce({ ok: false, message: "Run not found." });
    expect((await cancelRoute.POST(post("/x"), ctx(RUN_ID))).status).toBe(404);
    svc.cancelRun.mockResolvedValueOnce({ ok: true, message: "Cancelled." });
    const c = await cancelRoute.POST(post("/x"), ctx(RUN_ID));
    expect(await bodyOf(c)).toMatchObject({ ok: true, message: "Cancelled." });
    expect((await closeRoute.POST(post("/x"), ctx("../../x"))).status).toBe(404);
  });

  it("override validates guest_id and seats, defaults the reason", async () => {
    svc.hostOverride.mockResolvedValue({ ok: true });
    const ok = await overrideRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G004", seats: 2, reason: "Phoned" }) }), ctx(RUN_ID));
    expect(ok.status).toBe(200);
    expect(svc.hostOverride).toHaveBeenCalledWith(RUN_ID, "G004", 2, "Phoned");
    await overrideRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guestId: "G004", seats: "3" }) }), ctx(RUN_ID));
    expect(svc.hostOverride).toHaveBeenLastCalledWith(RUN_ID, "G004", 3, expect.any(String));
    for (const body of [{ seats: 2 }, { guest_id: "G004" }, { guest_id: "G004", seats: -1 }, { guest_id: "G004", seats: 1.5 }, { guest_id: "G004", seats: "many" }, { guest_id: "G004", seats: 5000 }]) {
      const res = await overrideRoute.POST(post("/x", { type: "application/json", body: JSON.stringify(body) }), ctx(RUN_ID));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await overrideRoute.POST(post("/x"), ctx(RUN_ID))).status).toBe(400);
  });

  it("override refused by the service is 409/404", async () => {
    svc.hostOverride.mockResolvedValueOnce({ ok: false, message: "Guest G009 not found in this run." });
    const res = await overrideRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G009", seats: 1 }) }), ctx(RUN_ID));
    expect(res.status).toBe(404);
    svc.hostOverride.mockResolvedValueOnce({ ok: false, message: "The window has closed." });
    const res2 = await overrideRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G001", seats: 1 }) }), ctx(RUN_ID));
    expect(res2.status).toBe(409);
  });
});

describe("POST /api/worker/tick", () => {
  const summary = { runsChecked: 1, sent: 2, closed: 0, repliesRead: 0, errors: [] };

  it("401 without a secret, with a wrong secret, and when CRON_SECRET is not configured", async () => {
    svc.tick.mockResolvedValue(summary);
    process.env.CRON_SECRET = "s3cret-value";
    expect((await tickRoute.POST(post("/api/worker/tick"))).status).toBe(401);
    expect((await tickRoute.POST(post("/api/worker/tick", { headers: { "x-cron-secret": "nope" } }))).status).toBe(401);
    expect((await tickRoute.POST(post("/api/worker/tick", { headers: { authorization: "Bearer nope" } }))).status).toBe(401);
    expect((await tickRoute.POST(post("/api/worker/tick", { headers: { authorization: "Basic s3cret-value" } }))).status).toBe(401);
    delete process.env.CRON_SECRET;
    expect((await tickRoute.POST(post("/api/worker/tick", { headers: { "x-cron-secret": "" } }))).status).toBe(401);
    expect((await tickRoute.POST(post("/api/worker/tick", { headers: { "x-cron-secret": "undefined" } }))).status).toBe(401);
    expect(svc.tick).not.toHaveBeenCalled();
    const res = await tickRoute.POST(post("/api/worker/tick"));
    const b = await bodyOf(res);
    expect(b).toMatchObject({ ok: false });
    expectJsonNoStore(res);
  });

  it("200 with either header form and calls service.tick", async () => {
    svc.tick.mockResolvedValue(summary);
    process.env.CRON_SECRET = "s3cret-value";
    const a = await tickRoute.POST(post("/api/worker/tick", { headers: { "x-cron-secret": "s3cret-value" } }));
    expect(a.status).toBe(200);
    expect(await bodyOf(a)).toMatchObject({ ok: true, runsChecked: 1, sent: 2 });
    const b = await tickRoute.POST(post("/api/worker/tick", { headers: { authorization: "Bearer s3cret-value" } }));
    expect(b.status).toBe(200);
    const c = await tickRoute.GET(get("/api/worker/tick?runId=abc", { authorization: "bearer s3cret-value" }));
    expect(c.status).toBe(200);
    expect(svc.tick).toHaveBeenCalledTimes(3);
    expect(svc.tick).toHaveBeenLastCalledWith("abc");
  });

  it("a tick failure is a clean 500", async () => {
    process.env.CRON_SECRET = "s";
    svc.tick.mockRejectedValue(new Error("imap login failed for user@gmail.com"));
    const res = await tickRoute.POST(post("/api/worker/tick", { headers: { "x-cron-secret": "s" } }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("gmail");
  });

  it("exports a sensible maxDuration", () => {
    expect(tickRoute.maxDuration).toBeGreaterThanOrEqual(30);
    expect(tickRoute.maxDuration).toBeLessThanOrEqual(300);
  });
});

describe("GET /api/health", () => {
  it("passes the service fields through and adds the commit", async () => {
    process.env.VERCEL_GIT_COMMIT_SHA = "abc1234";
    svc.health.mockResolvedValue({ ok: true, db: true, ai: false, mail: { mode: "sandbox", smtp: false, imap: false }, commit: null });
    const res = await healthRoute.GET(get("/api/health"));
    expect(res.status).toBe(200);
    expect(await bodyOf(res)).toMatchObject({ ok: true, db: true, ai: false, mail: { mode: "sandbox", smtp: false, imap: false }, commit: "abc1234" });
  });

  it("is 200 even when the service throws, and says what is down", async () => {
    svc.health.mockRejectedValue(new Error("db down at postgres://user:pw@host/db"));
    const res = await healthRoute.GET(get("/api/health"));
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("\"db\":false");
    expect(text).not.toContain("postgres");
  });
});

describe("GET /api/openapi.json", () => {
  it("serves OpenAPI 3.1 with the request origin", async () => {
    const res = await openapiRoute.GET(get("/api/openapi.json"));
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { openapi: string; servers: { url: string }[]; paths: Record<string, unknown> };
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers[0]?.url).toBe(BASE);
    expect(Object.keys(doc.paths).length).toBeGreaterThan(10);
  });
});

describe("CORS, methods and headers on every route", () => {
  const allRoutes: [string, Record<string, unknown>][] = [
    ["events", events], ["validate", validate], ["upload", upload], ["rosters", rosters], ["events/[id]", eventById], ["final", finalRoute],
    ["messages", messagesRoute], ["replies", repliesRoute], ["close", closeRoute], ["cancel", cancelRoute], ["override", overrideRoute],
    ["tick", tickRoute], ["health", healthRoute], ["openapi", openapiRoute],
  ];

  it.each(allRoutes)("%s: OPTIONS is 204 with open CORS", async (_n, mod) => {
    const res = await (mod.OPTIONS as (r: Request) => Response)(new Request(`${BASE}/x`, { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toMatch(/GET/);
    expect(res.headers.get("access-control-allow-methods")).toMatch(/POST/);
    expect(res.headers.get("access-control-allow-headers")).toMatch(/Content-Type/i);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("unsupported methods are JSON 405 with an Allow header, never an empty body", async () => {
    const cases: [string, (r: Request, c?: unknown) => Response | Promise<Response>, string][] = [
      ["DELETE", events.DELETE, "GET, POST, OPTIONS"],
      ["PUT", events.PUT, "GET, POST, OPTIONS"],
      ["GET", validate.GET, "POST, OPTIONS"],
      ["PATCH", validate.PATCH, "POST, OPTIONS"],
      ["GET", closeRoute.GET, "POST, OPTIONS"],
      ["POST", eventById.POST, "GET, OPTIONS"],
      ["POST", healthRoute.POST, "GET, OPTIONS"],
      ["DELETE", tickRoute.DELETE, "GET, POST, OPTIONS"],
    ];
    for (const [method, handler, allow] of cases) {
      const res = await handler(new Request(`${BASE}/x`, { method }));
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe(allow);
      expectJsonNoStore(res);
      const b = await bodyOf(res);
      expect(b.ok).toBe(false);
      expect(String(b.message)).toMatch(/not allowed/i);
    }
  });
});

describe("database unavailable", () => {
  class DbUnavailableError extends Error {
    readonly status = 503 as const;
    readonly code = "DB_UNAVAILABLE" as const;
    constructor() { super("postgres://u:p@host is down"); this.name = "DbUnavailableError"; }
  }
  it("is a JSON 503 from every kind of route, without internals", async () => {
    svc.getRunView.mockRejectedValue(new DbUnavailableError());
    svc.listRuns.mockRejectedValue(new DbUnavailableError());
    svc.ingestReply.mockRejectedValue(new DbUnavailableError());
    process.env.CRON_SECRET = "k";
    svc.tick.mockRejectedValue(new DbUnavailableError());
    const rs = [
      await eventById.GET(get("/x"), ctx(RUN_ID)),
      await events.GET(get("/x")),
      await repliesRoute.POST(post("/x", { type: "application/json", body: JSON.stringify({ guest_id: "G1", body: "y" }) }), ctx(RUN_ID)),
      await tickRoute.POST(post("/x", { headers: { "x-cron-secret": "k" } })),
    ];
    for (const res of rs) {
      expect(res.status).toBe(503);
      const b = await bodyOf(res);
      expect(b.ok).toBe(false);
      expect(JSON.stringify(b)).not.toContain("postgres");
    }
  });
  it("passes clientKey and headers to ingestReply", async () => {
    svc.ingestReply.mockResolvedValue({ ok: true, matched: false, reason: "AUTO_REPLY" });
    await repliesRoute.POST(post("/x", { type: "application/json", headers: { "x-forwarded-for": "1.2.3.4" }, body: JSON.stringify({ guest_id: "G1", body: "away", headers: { "Auto-Submitted": "auto-replied", bad: 5 } }) }), ctx(RUN_ID));
    expect(svc.ingestReply.mock.calls[0]?.[1]).toMatchObject({ headers: { "Auto-Submitted": "auto-replied" }, clientKey: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
});

describe("no internals ever leak", () => {
  it("every failure path returns JSON without stack traces, file paths or SQL", async () => {
    const boom = new Error("relation \"runs\" does not exist\n    at Object.query (/srv/node_modules/pg/lib/client.js:526:17)");
    svc.submitRoster.mockRejectedValue(boom);
    svc.validateOnly.mockRejectedValue(boom);
    svc.listRuns.mockRejectedValue(boom);
    svc.getRunView.mockRejectedValue(boom);
    svc.getFinal.mockRejectedValue(boom);
    svc.getMessages.mockRejectedValue(boom);
    svc.ingestReply.mockRejectedValue(boom);
    svc.closeRunNow.mockRejectedValue(boom);
    svc.cancelRun.mockRejectedValue(boom);
    svc.hostOverride.mockRejectedValue(boom);
    svc.tick.mockRejectedValue(boom);
    process.env.CRON_SECRET = "k";
    const json = (o: unknown) => ({ type: "application/json", body: JSON.stringify(o) });
    const calls: Promise<Response>[] = [
      Promise.resolve(events.POST(post("/x", { body: FAKE_XLSX, type: "application/octet-stream" }))),
      Promise.resolve(validate.POST(post("/x", { body: FAKE_XLSX, type: "application/octet-stream" }))),
      Promise.resolve(events.GET(get("/x"))),
      Promise.resolve(eventById.GET(get("/x"), ctx(RUN_ID))),
      Promise.resolve(finalRoute.GET(get("/x"), ctx(RUN_ID))),
      Promise.resolve(messagesRoute.GET(get("/x"), ctx(RUN_ID))),
      Promise.resolve(repliesRoute.POST(post("/x", json({ guest_id: "G1", body: "y" })), ctx(RUN_ID))),
      Promise.resolve(closeRoute.POST(post("/x"), ctx(RUN_ID))),
      Promise.resolve(cancelRoute.POST(post("/x"), ctx(RUN_ID))),
      Promise.resolve(overrideRoute.POST(post("/x", json({ guest_id: "G1", seats: 1 })), ctx(RUN_ID))),
      Promise.resolve(tickRoute.POST(post("/x", { headers: { "x-cron-secret": "k" } }))),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(500);
      const text = JSON.stringify(await res.json());
      expect(text).toBe(JSON.stringify({ ok: false, message: "Something went wrong on our side", errors: [{ severity: "error", code: "INTERNAL_ERROR", message: "Something went wrong on our side" }] }));
      expect(text).not.toMatch(/runs|node_modules|client\.js|relation|\sat\s/);
    }
  });
});
