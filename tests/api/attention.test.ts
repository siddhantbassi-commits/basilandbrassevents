import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/app/service", () => ({ getAttention: vi.fn(), listRuns: vi.fn() }));

import * as service from "@/lib/app/service";
import * as route from "@/app/api/attention/route";
import { bodyOf, get } from "./helpers";

const svc = vi.mocked(service);
const RESULT = { ok: true as const, items: [], counts: { urgent: 0, soon: 0, headsUp: 0 }, generatedAt: 1, partial: false };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("GET /api/attention", () => {
  it("200 with the documented body and the common headers", async () => {
    svc.getAttention.mockResolvedValue(RESULT);
    const res = await route.GET(get("/api/attention"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await bodyOf(res)).toEqual(RESULT);
    expect(svc.getAttention).toHaveBeenCalledWith({ tick: true, limit: 60 });
  });
  it("tick=0 and limit are passed through, clamped", async () => {
    svc.getAttention.mockResolvedValue(RESULT);
    await route.GET(get("/api/attention?tick=0&limit=5"));
    expect(svc.getAttention).toHaveBeenLastCalledWith({ tick: false, limit: 5 });
    await route.GET(get("/api/attention?limit=9999"));
    expect(svc.getAttention).toHaveBeenLastCalledWith({ tick: true, limit: 60 });
    await route.GET(get("/api/attention?limit=abc"));
    expect(svc.getAttention).toHaveBeenLastCalledWith({ tick: true, limit: 60 });
  });
  it("a database that is down is a clear 503, any other failure a plain 500", async () => {
    svc.getAttention.mockRejectedValue(Object.assign(new Error("no db"), { name: "DbUnavailableError", status: 503 }));
    expect((await route.GET(get("/api/attention"))).status).toBe(503);
    svc.getAttention.mockRejectedValue(new Error("boom secret internals"));
    const res = await route.GET(get("/api/attention"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await bodyOf(res))).not.toContain("secret internals");
  });
  it("other methods are 405 with an Allow header; OPTIONS answers", async () => {
    const res = route.POST(new Request("http://localhost:3000/api/attention", { method: "POST" }));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toContain("GET");
    expect(route.OPTIONS().status).toBe(204);
  });
});
