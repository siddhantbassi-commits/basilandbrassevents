import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/app/service", () => ({ getRunView: vi.fn(), listRuns: vi.fn() }));

import * as service from "@/lib/app/service";
import * as viewRoute from "@/app/api/view/[token]/route";
import * as shareRoute from "@/app/api/events/[id]/share/route";
import { makeRsvpToken } from "@/lib/rsvp/token";
import { makeViewToken } from "@/lib/share/token";
import { RUN_ID, bodyOf, ctx, get, post, view as baseView, row } from "./helpers";

const svc = vi.mocked(service);
const SECRET = "api-test-secret";
const tokenCtx = (token: string) => ({ params: Promise.resolve({ token }) });
const saved = { r: process.env.RSVP_SECRET, c: process.env.CRON_SECRET, a: process.env.APP_URL };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  process.env.RSVP_SECRET = SECRET;
  delete process.env.CRON_SECRET;
  delete process.env.APP_URL;
});
afterEach(() => {
  for (const [k, v] of [["RSVP_SECRET", saved.r], ["CRON_SECRET", saved.c], ["APP_URL", saved.a]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function privateView() {
  const v = baseView();
  v.outcome.rows[0] = row("G001", "ATTENDING", 2, { name: "Meera Iyer", email: "meera@private.test", reason: "TOP-SECRET-REASON" });
  v.run.hostEmail = "boss@private.test";
  return v;
}

describe("GET /api/view/[token]", () => {
  it("returns the redacted view with privacy headers", async () => {
    svc.getRunView.mockResolvedValue(privateView());
    const res = await viewRoute.GET(get("/x"), tokenCtx(makeViewToken(SECRET, RUN_ID)!));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toMatch(/noindex/);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const text = await res.text();
    expect(text).not.toContain("@");
    expect(text).not.toContain("TOP-SECRET-REASON");
    expect(text).not.toContain("private.test");
    const body = JSON.parse(text) as { ok: boolean; eventName: string; guests: { name: string }[] };
    expect(body.ok).toBe(true);
    expect(body.eventName).toBe("Autumn Gala");
    expect(body.guests[0]!.name).toBe("Meera I.");
  });
  it("every invalid token is the same 404 and never touches the service", async () => {
    const rsvp = makeRsvpToken(SECRET, RUN_ID, "G001")!;
    const forged = makeViewToken("another-secret", RUN_ID)!;
    const bodies: string[] = [];
    for (const t of ["", "abc", "x".repeat(500), rsvp, forged, `${forged}x`, "a.b"]) {
      const res = await viewRoute.GET(get("/x"), tokenCtx(t));
      expect(res.status, t).toBe(404);
      bodies.push(JSON.stringify(await bodyOf(res)));
    }
    expect(new Set(bodies).size).toBe(1);
    expect(svc.getRunView).not.toHaveBeenCalled();
  });
  it("a valid token for a run that does not exist is the identical 404", async () => {
    svc.getRunView.mockResolvedValue(null);
    const res = await viewRoute.GET(get("/x"), tokenCtx(makeViewToken(SECRET, RUN_ID)!));
    expect(res.status).toBe(404);
    const unknown = await viewRoute.GET(get("/x"), tokenCtx("abc"));
    expect(await bodyOf(res)).toEqual(await bodyOf(unknown));
  });
  it("with no secret configured nothing opens (404)", async () => {
    const t = makeViewToken(SECRET, RUN_ID)!;
    delete process.env.RSVP_SECRET;
    expect((await viewRoute.GET(get("/x"), tokenCtx(t))).status).toBe(404);
    expect(svc.getRunView).not.toHaveBeenCalled();
  });
  it("a cancelled event is 410 and says nothing else", async () => {
    svc.getRunView.mockResolvedValue(privateView());
    const v = privateView();
    v.run.phase = "CANCELLED";
    svc.getRunView.mockResolvedValue(v);
    const res = await viewRoute.GET(get("/x"), tokenCtx(makeViewToken(SECRET, RUN_ID)!));
    expect(res.status).toBe(410);
    const text = JSON.stringify(await bodyOf(res));
    expect(text).not.toContain("@");
    expect(text).toContain("cancelled");
  });
  it("a database outage is a 503", async () => {
    svc.getRunView.mockRejectedValue(Object.assign(new Error("down"), { name: "DbUnavailableError", status: 503 }));
    expect((await viewRoute.GET(get("/x"), tokenCtx(makeViewToken(SECRET, RUN_ID)!))).status).toBe(503);
  });
  it("only GET is allowed", () => {
    expect(viewRoute.POST(new Request("http://localhost:3000/x", { method: "POST" })).status).toBe(405);
  });
});

describe("POST /api/events/[id]/share", () => {
  it("returns a url built from APP_URL that opens the view", async () => {
    process.env.APP_URL = "https://events.example.app/";
    svc.getRunView.mockResolvedValue(privateView());
    const res = await shareRoute.POST(post("/x"), ctx(RUN_ID));
    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.url).toBe(`https://events.example.app/view/${makeViewToken(SECRET, RUN_ID)}`);
    expect(svc.getRunView).toHaveBeenCalledWith(RUN_ID, { tick: false });
  });
  it("falls back to the request origin", async () => {
    svc.getRunView.mockResolvedValue(privateView());
    const body = await bodyOf(await shareRoute.POST(post("/x"), ctx(RUN_ID)));
    expect(String(body.url)).toMatch(/^http:\/\/localhost:3000\/view\//);
  });
  it("503 when the feature is off, 404 for an unknown event, 409 for a cancelled one", async () => {
    delete process.env.RSVP_SECRET;
    expect((await shareRoute.POST(post("/x"), ctx(RUN_ID))).status).toBe(503);
    process.env.RSVP_SECRET = SECRET;
    svc.getRunView.mockResolvedValue(null);
    expect((await shareRoute.POST(post("/x"), ctx(RUN_ID))).status).toBe(404);
    expect((await shareRoute.POST(post("/x"), ctx("../etc/passwd"))).status).toBe(404);
    const v = privateView();
    v.run.phase = "CANCELLED";
    svc.getRunView.mockResolvedValue(v);
    expect((await shareRoute.POST(post("/x"), ctx(RUN_ID))).status).toBe(409);
  });
  it("only POST is allowed", () => {
    expect(shareRoute.GET(new Request("http://localhost:3000/x")).status).toBe(405);
  });
});
