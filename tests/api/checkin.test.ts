import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/app/service", () => ({
  checkIn: vi.fn(),
  listRuns: vi.fn(),
}));

import * as service from "@/lib/app/service";
import * as checkinRoute from "@/app/api/events/[id]/checkin/route";
import { buildOpenApiDocument } from "@/lib/api/openapi";
import { RUN_ID, bodyOf, ctx, get, post } from "./helpers";

const svc = vi.mocked(service);

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

const json = (body: unknown) => post("/x", { type: "application/json", body: JSON.stringify(body) });
const okResult = { ok: true as const, guestId: "G004", name: "Meera Iyer", arrived: 2, before: 0, seats: 3, changed: true, totalArrived: 34, totalExpected: 57 };

describe("POST /api/events/[id]/checkin", () => {
  it("200 with the documented body; passes the count straight through", async () => {
    svc.checkIn.mockResolvedValue(okResult);
    const res = await checkinRoute.POST(json({ guest_id: "G004", arrived: 2 }), ctx(RUN_ID));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await bodyOf(res)).toEqual({ ok: true, guestId: "G004", name: "Meera Iyer", arrived: 2, seats: 3, changed: true, totalArrived: 34, totalExpected: 57 });
    expect(svc.checkIn).toHaveBeenCalledWith(RUN_ID, "G004", 2, { reason: undefined });
  });

  it("tolerates guestId, numeric strings, a reason, and form bodies", async () => {
    svc.checkIn.mockResolvedValue(okResult);
    await checkinRoute.POST(json({ guestId: " G004 ", arrived: "2", reason: "At the door" }), ctx(RUN_ID));
    expect(svc.checkIn).toHaveBeenLastCalledWith(RUN_ID, "G004", 2, { reason: "At the door" });
    await checkinRoute.POST(post("/x", { type: "application/x-www-form-urlencoded", body: "guest_id=G004&arrived=1" }), ctx(RUN_ID));
    expect(svc.checkIn).toHaveBeenLastCalledWith(RUN_ID, "G004", 1, { reason: undefined });
    await checkinRoute.POST(post("/x?guest_id=G004&arrived=0", { type: "application/json", body: "{}" }), ctx(RUN_ID));
    expect(svc.checkIn).toHaveBeenLastCalledWith(RUN_ID, "G004", 0, { reason: undefined });
  });

  it("present: true means every seat, false means 0 (booleans and their string forms)", async () => {
    svc.checkIn.mockResolvedValue(okResult);
    await checkinRoute.POST(json({ guest_id: "G004", present: true }), ctx(RUN_ID));
    expect(svc.checkIn).toHaveBeenLastCalledWith(RUN_ID, "G004", "all", { reason: undefined });
    await checkinRoute.POST(json({ guest_id: "G004", present: false }), ctx(RUN_ID));
    expect(svc.checkIn).toHaveBeenLastCalledWith(RUN_ID, "G004", 0, { reason: undefined });
    await checkinRoute.POST(json({ guest_id: "G004", present: "true" }), ctx(RUN_ID));
    expect(svc.checkIn).toHaveBeenLastCalledWith(RUN_ID, "G004", "all", { reason: undefined });
    await checkinRoute.POST(json({ guest_id: "G004", present: "no" }), ctx(RUN_ID));
    expect(svc.checkIn).toHaveBeenLastCalledWith(RUN_ID, "G004", 0, { reason: undefined });
    // an explicit count wins over present
    await checkinRoute.POST(json({ guest_id: "G004", arrived: 1, present: true }), ctx(RUN_ID));
    expect(svc.checkIn).toHaveBeenLastCalledWith(RUN_ID, "G004", 1, { reason: undefined });
  });

  it("400 for a missing guest_id or a body that is empty or not JSON", async () => {
    for (const req of [json({ arrived: 1 }), post("/x"), post("/x", { type: "application/json", body: "{nope" })]) {
      const res = await checkinRoute.POST(req, ctx(RUN_ID));
      expect(res.status).toBe(400);
      expect(await bodyOf(res)).toMatchObject({ ok: false });
    }
    expect(svc.checkIn).not.toHaveBeenCalled();
  });

  it("422 for a missing or bad count, before the service is called", async () => {
    for (const body of [{ guest_id: "G004" }, { guest_id: "G004", arrived: -1 }, { guest_id: "G004", arrived: 1.5 }, { guest_id: "G004", arrived: "many" }, { guest_id: "G004", arrived: 5000 }, { guest_id: "G004", present: "maybe" }]) {
      const res = await checkinRoute.POST(json(body), ctx(RUN_ID));
      expect(res.status, JSON.stringify(body)).toBe(422);
      const b = await bodyOf(res);
      expect(b).toMatchObject({ ok: false });
      expect(Array.isArray(b.errors) && b.errors.length > 0).toBe(true);
    }
    expect(svc.checkIn).not.toHaveBeenCalled();
  });

  it("maps the service's refusals: 404, 409, 422", async () => {
    const refuse = (status: 404 | 409 | 422, code: "GUEST_NOT_FOUND" | "NOT_CLOSED" | "NOT_ATTENDING" | "BAD_COUNT", message: string) =>
      svc.checkIn.mockResolvedValueOnce({ ok: false, status, code, message });
    refuse(404, "GUEST_NOT_FOUND", 'This event has no guest "G9".');
    expect((await checkinRoute.POST(json({ guest_id: "G9", arrived: 1 }), ctx(RUN_ID))).status).toBe(404);
    refuse(409, "NOT_CLOSED", "Check-in opens once the RSVP window has closed.");
    const open = await checkinRoute.POST(json({ guest_id: "G1", arrived: 1 }), ctx(RUN_ID));
    expect(open.status).toBe(409);
    expect(await bodyOf(open)).toMatchObject({ ok: false, message: "Check-in opens once the RSVP window has closed." });
    refuse(409, "NOT_ATTENDING", "Guest G3 is not attending.");
    expect((await checkinRoute.POST(json({ guest_id: "G3", arrived: 1 }), ctx(RUN_ID))).status).toBe(409);
    refuse(422, "BAD_COUNT", "arrived must be a whole number from 0 to 3.");
    expect((await checkinRoute.POST(json({ guest_id: "G2", arrived: 4 }), ctx(RUN_ID))).status).toBe(422);
  });

  it("404 for a malformed or unknown event id, without calling the service", async () => {
    expect((await checkinRoute.POST(json({ guest_id: "G1", arrived: 1 }), ctx("../../x"))).status).toBe(404);
    svc.listRuns.mockResolvedValue([]);
    expect((await checkinRoute.POST(json({ guest_id: "G1", arrived: 1 }), ctx("EV-NOPE"))).status).toBe(404);
    expect(svc.checkIn).not.toHaveBeenCalled();
  });

  it("503 with Retry-After and no internals when the database is down; 500 stays generic", async () => {
    class DbUnavailableError extends Error {
      readonly status = 503;
      readonly code = "DB_UNAVAILABLE";
      constructor() { super("postgres://u:p@host is down"); this.name = "DbUnavailableError"; }
    }
    svc.checkIn.mockRejectedValueOnce(new DbUnavailableError());
    const res = await checkinRoute.POST(json({ guest_id: "G1", arrived: 1 }), ctx(RUN_ID));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(JSON.stringify(await bodyOf(res))).not.toMatch(/postgres:/);
    svc.checkIn.mockRejectedValueOnce(new Error("boom: secret"));
    const err = await checkinRoute.POST(json({ guest_id: "G1", arrived: 1 }), ctx(RUN_ID));
    expect(err.status).toBe(500);
    expect(JSON.stringify(await bodyOf(err))).not.toMatch(/secret/);
  });

  it("OPTIONS is 204 with open CORS; other methods are a JSON 405 with Allow", async () => {
    const opt = await checkinRoute.OPTIONS();
    expect(opt.status).toBe(204);
    expect(opt.headers.get("access-control-allow-origin")).toBe("*");
    expect(opt.headers.get("access-control-allow-methods")).toMatch(/POST/);
    const g = await checkinRoute.GET(get("/x"));
    expect(g.status).toBe(405);
    expect(g.headers.get("allow")).toBe("POST, OPTIONS");
    expect(await bodyOf(g)).toMatchObject({ ok: false });
    expect(checkinRoute.maxDuration).toBe(30);
  });
});

describe("OpenAPI entry for the check-in route", () => {
  const doc = buildOpenApiDocument("http://localhost:3000") as unknown as {
    paths: Record<string, Record<string, { operationId: string; responses: Record<string, unknown>; requestBody?: unknown }>>;
    components: { schemas: Record<string, { required?: string[]; properties?: Record<string, unknown> }> };
  };
  it("documents the operation, its statuses and its schemas", () => {
    const op = doc.paths["/api/events/{id}/checkin"]?.post;
    expect(op?.operationId).toBe("checkInGuest");
    for (const s of ["200", "400", "404", "409", "422", "503", "500"]) expect(op?.responses[s], s).toBeDefined();
    expect(op?.requestBody).toBeDefined();
    expect(doc.components.schemas.CheckInRequest?.required).toEqual(["guest_id"]);
    expect(doc.components.schemas.CheckInResult?.required).toEqual(expect.arrayContaining(["guestId", "arrived", "seats", "totalArrived", "totalExpected"]));
    expect(Object.keys(doc.components.schemas.CheckInRequest?.properties ?? {})).toEqual(expect.arrayContaining(["guest_id", "guestId", "arrived", "present"]));
  });
});
