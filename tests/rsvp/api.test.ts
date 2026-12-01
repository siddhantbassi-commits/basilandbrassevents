import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/app/service", () => ({
  getRsvpState: vi.fn(),
  submitRsvp: vi.fn(),
}));

import * as service from "@/lib/app/service";
import * as route from "@/app/api/rsvp/[token]/route";
import { RSVP_TOKEN_MAX_CHARS } from "@/lib/rsvp/token";
import { buildOpenApiDocument } from "@/lib/api/openapi";

const svc = vi.mocked(service);
const BASE = "http://localhost:3000";
const TOKEN = "abc.def";
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const get = (token = TOKEN) => route.GET(new Request(`${BASE}/api/rsvp/${encodeURIComponent(token)}`), ctx(token));
const post = (body: unknown, token = TOKEN, headers: Record<string, string> = {}) =>
  route.POST(new Request(`${BASE}/api/rsvp/${encodeURIComponent(token)}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(token));
const json = async (res: Response) => (await res.json()) as Record<string, unknown>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

function expectCommon(res: Response) {
  expect(res.headers.get("content-type")).toMatch(/application\/json/);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("access-control-allow-origin")).toBe("*");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
}

const OPEN = { ok: true, state: "open" as const, eventName: "Autumn Gala", eventId: "EV-01", guestName: "Meera Iyer", closesAt: 1_795_002_700_000, closesAtLabel: "5:45 pm IST on 29 Nov" };

describe("GET /api/rsvp/[token]", () => {
  it("200 with the page state, no-store and CORS", async () => {
    svc.getRsvpState.mockResolvedValue({ ...OPEN, currentAnswer: { coming: "yes", extraSeats: 1, dietary: [], optedOut: false } });
    const res = await get();
    expect(res.status).toBe(200);
    expectCommon(res);
    expect(await json(res)).toMatchObject({ ok: true, state: "open", guestName: "Meera Iyer", currentAnswer: { coming: "yes", extraSeats: 1 } });
  });

  it("closed and cancelled runs answer 200 with the state in the body", async () => {
    svc.getRsvpState.mockResolvedValue({ ok: true, state: "closed", eventName: "Autumn Gala", lateMessage: "The RSVP window has closed." });
    const res = await get();
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ ok: true, state: "closed" });
  });

  it("404 for an invalid token, with the same body whatever the reason, and no internals", async () => {
    svc.getRsvpState.mockResolvedValue({ ok: false, state: "invalid", message: "x" });
    const a = await get("forged.token");
    const b = await get("x".repeat(RSVP_TOKEN_MAX_CHARS + 50)); // never even reaches the service
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    expectCommon(a);
    expect(await json(a)).toEqual(await json(b));
    expect(svc.getRsvpState).toHaveBeenCalledTimes(1);
  });

  it("503 with state unavailable when the feature is off", async () => {
    svc.getRsvpState.mockResolvedValue({ ok: false, state: "unavailable", message: "off" });
    const res = await get();
    expect(res.status).toBe(503);
    expect(await json(res)).toMatchObject({ ok: false, state: "unavailable" });
  });

  it("a failure inside is a clean 500 (or 503 for the database) and never leaks the cause", async () => {
    svc.getRsvpState.mockRejectedValue(new Error("password=hunter2 at /srv/app/secret.ts"));
    const res = await get();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await json(res))).not.toMatch(/hunter2|secret\.ts/);
    svc.getRsvpState.mockRejectedValue(Object.assign(new Error("db down"), { name: "DbUnavailableError" }));
    expect((await get()).status).toBe(503);
  });
});

describe("POST /api/rsvp/[token]", () => {
  const form = { coming: "yes", extraSeats: 1, dietary: ["vegetarian"] };
  it("passes the JSON form and a hashed client key to the service and returns 200", async () => {
    svc.submitRsvp.mockResolvedValue({ ok: true, state: "open", message: "Thank you.", answer: { coming: "yes", extraSeats: 1, dietary: [], optedOut: false }, closesAt: 1, closesAtLabel: "x" });
    const res = await post(form, TOKEN, { "x-forwarded-for": "203.0.113.9" });
    expect(res.status).toBe(200);
    expectCommon(res);
    expect(svc.submitRsvp).toHaveBeenCalledTimes(1);
    const [tok, body, opts] = svc.submitRsvp.mock.calls[0]!;
    expect(tok).toBe(TOKEN);
    expect(body).toEqual(form);
    expect(opts?.clientKey).toMatch(/^[0-9a-f]{64}$/);
    expect(opts?.clientKey).not.toContain("203.0.113.9");
  });

  it("410 with state closed for a closed run, 422 with field errors, 429 with Retry-After", async () => {
    svc.submitRsvp.mockResolvedValueOnce({ ok: false, status: 410, state: "closed", message: "closed", errors: [{ severity: "error", code: "CLOSED", message: "closed" }], lateMessage: "closed" });
    const closed = await post(form);
    expect(closed.status).toBe(410);
    expect(await json(closed)).toMatchObject({ ok: false, state: "closed", lateMessage: "closed" });
    svc.submitRsvp.mockResolvedValueOnce({ ok: false, status: 422, state: "open", message: "bad", errors: [{ severity: "error", code: "BAD_FIELD", column: "extraSeats", message: "bad" }] });
    const bad = await post({ ...form, extraSeats: 9 });
    expect(bad.status).toBe(422);
    expect((await json(bad)).errors).toEqual([{ severity: "error", code: "BAD_FIELD", column: "extraSeats", message: "bad" }]);
    svc.submitRsvp.mockResolvedValueOnce({ ok: false, status: 429, state: "open", message: "slow", errors: [{ severity: "error", code: "RATE_LIMITED", message: "slow" }] });
    const slow = await post(form);
    expect(slow.status).toBe(429);
    expect(slow.headers.get("retry-after")).toBe("30");
  });

  it("404 for a token the service does not accept, identical to the GET body", async () => {
    svc.submitRsvp.mockResolvedValue({ ok: false, status: 404, state: "invalid", message: "internal detail", errors: [] });
    svc.getRsvpState.mockResolvedValue({ ok: false, state: "invalid" });
    const res = await post(form, "forged.token");
    expect(res.status).toBe(404);
    expect(await json(res)).toEqual(await json(await get("forged.token")));
  });

  it("rejects non-JSON, non-object and oversized bodies before the service is called", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post("[1,2]")).status).toBe(400);
    expect((await post("null")).status).toBe(400);
    expect((await post("")).status).toBe(400);
    expect((await post({ coming: "yes", pad: "x".repeat(9000) })).status).toBe(413);
    expect((await post(form, "x".repeat(RSVP_TOKEN_MAX_CHARS + 1))).status).toBe(404);
    expect(svc.submitRsvp).not.toHaveBeenCalled();
  });

  it("other methods are 405 with an Allow header; OPTIONS is the CORS preflight", async () => {
    const put = await route.PUT(new Request(`${BASE}/api/rsvp/${TOKEN}`, { method: "PUT" }));
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toContain("POST");
    const opt = route.OPTIONS();
    expect(opt.status).toBe(204);
  });
});

describe("OpenAPI", () => {
  it("documents GET and POST /api/rsvp/{token} with their error statuses", () => {
    const doc = buildOpenApiDocument(BASE) as unknown as { paths: Record<string, Record<string, { responses: Record<string, unknown> }>> };
    const p = doc.paths["/api/rsvp/{token}"]!;
    for (const s of ["200", "404", "503"]) expect(p.get!.responses[s], `GET ${s}`).toBeDefined();
    for (const s of ["200", "400", "404", "410", "413", "422", "429", "503"]) expect(p.post!.responses[s], `POST ${s}`).toBeDefined();
  });
});
