import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/app/service", () => ({
  getRsvpCalendar: vi.fn(),
  getRsvpState: vi.fn(),
  submitRsvp: vi.fn(),
  validateOnly: vi.fn(),
}));

import * as service from "@/lib/app/service";
import * as route from "@/app/api/rsvp/[token]/calendar/route";
import { validateRoster } from "@/lib/api/handlers/events";
import { buildOpenApiDocument } from "@/lib/api/openapi";
import { RSVP_TOKEN_MAX_CHARS } from "@/lib/rsvp/token";
import { FAKE_XLSX, XLSX_TYPE, post } from "../api/helpers";

const svc = vi.mocked(service);
const BASE = "http://localhost:3000";
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const get = (token = "abc.def", method = "GET") => route.GET(new Request(`${BASE}/api/rsvp/${encodeURIComponent(token)}/calendar`, { method }), ctx(token));

beforeEach(() => { vi.resetAllMocks(); vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("GET /api/rsvp/[token]/calendar", () => {
  it("200 text/calendar as an attachment, no-store, with the file as the body", async () => {
    svc.getRsvpCalendar.mockResolvedValue({ ok: true, filename: "invite.ics", content: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n" });
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/calendar/);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="invite.ics"');
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
    expect(svc.getRsvpCalendar).toHaveBeenCalledWith("abc.def");
  });

  it("404 JSON for an invalid token, a missing date or a cancelled event (all the same answer)", async () => {
    svc.getRsvpCalendar.mockResolvedValue({ ok: false, status: 404 });
    const res = await get();
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const body = (await res.json()) as { ok: boolean; state: string };
    expect(body).toMatchObject({ ok: false, state: "invalid" });
  });

  it("an empty or oversize token is a 404 without calling the service", async () => {
    expect((await get("")).status).toBe(404);
    expect((await get("x".repeat(RSVP_TOKEN_MAX_CHARS + 1))).status).toBe(404);
    expect(svc.getRsvpCalendar).not.toHaveBeenCalled();
  });

  it("503 when the feature is off", async () => {
    svc.getRsvpCalendar.mockResolvedValue({ ok: false, status: 503 });
    expect((await get()).status).toBe(503);
  });

  it("only GET (and OPTIONS) are allowed", async () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const res = await (route[m] as (r: Request) => Response)(new Request(`${BASE}/x`, { method: m }));
      expect(res.status).toBe(405);
    }
  });

  it("an unexpected failure is a plain 500 with no internals", async () => {
    svc.getRsvpCalendar.mockRejectedValue(new Error("secret db password in here"));
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("secret db password");
  });
});

describe("POST /api/validate carries the details found", () => {
  it("adds `details` only when present", async () => {
    svc.validateOnly.mockResolvedValue({ ok: true, errors: [], warnings: [], eventId: "EV-01", guestCount: 3, details: { startMs: 1, venueName: "Hall" } });
    const withD = (await (await validateRoster(post("/api/validate", { body: FAKE_XLSX as BodyInit, type: XLSX_TYPE }))).json()) as Record<string, unknown>;
    expect(withD.details).toEqual({ startMs: 1, venueName: "Hall" });
    svc.validateOnly.mockResolvedValue({ ok: true, errors: [], warnings: [], eventId: "EV-01", guestCount: 3 });
    const without = (await (await validateRoster(post("/api/validate", { body: FAKE_XLSX as BodyInit, type: XLSX_TYPE }))).json()) as Record<string, unknown>;
    expect("details" in without).toBe(false);
  });
});

describe("OpenAPI", () => {
  it("documents the calendar route and the EventDetails schema", () => {
    const doc = buildOpenApiDocument("http://x") as unknown as { paths: Record<string, Record<string, { responses: Record<string, unknown> }>>; components: { schemas: Record<string, unknown> } };
    const op = doc.paths["/api/rsvp/{token}/calendar"]?.get;
    expect(op).toBeDefined();
    expect(Object.keys(op!.responses)).toEqual(expect.arrayContaining(["200", "404", "503"]));
    expect(doc.components.schemas.EventDetails).toBeDefined();
    const rs = doc.components.schemas.RsvpState as { properties: Record<string, unknown> };
    expect(rs.properties.calendarUrl).toBeDefined();
    expect(rs.properties.detailLines).toBeDefined();
  });
});
