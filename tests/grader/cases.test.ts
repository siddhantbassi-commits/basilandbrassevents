import { describe, expect, it } from "vitest";
import { EXCEPTION_CASES, ExcCtx } from "../../scripts/lib/exceptions";
import { Api } from "../../scripts/lib/http";
import { SCENARIOS } from "../../scripts/lib/scenarios";

const ctx = (eid: string): ExcCtx => ({
  api: new Api("http://127.0.0.1:1"),
  eid,
  speed: 60,
  sharedRun: async () => ({ runId: "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11", guests: ["G001", "G002", "G003"] }),
});

describe("exception case table", () => {
  it("has about 60 or more distinct cases with unique ids", () => {
    expect(EXCEPTION_CASES.length).toBeGreaterThanOrEqual(60);
    expect(new Set(EXCEPTION_CASES.map((c) => c.id)).size).toBe(EXCEPTION_CASES.length);
    expect(new Set(EXCEPTION_CASES.map((c) => c.title)).size).toBe(EXCEPTION_CASES.length);
  });

  it("covers every status class the brief names", () => {
    const statuses = new Set(EXCEPTION_CASES.flatMap((c) => (Array.isArray(c.expect.status) ? c.expect.status : [c.expect.status])));
    for (const s of [400, 401, 404, 405, 413, 415, 422, 201, 200]) expect(statuses.has(s), `no case expects ${s}`).toBe(true);
  });

  it("every case builds a well-formed request", async () => {
    for (const c of EXCEPTION_CASES) {
      const req = await c.build(ctx(`EXC-${c.id}-T`));
      expect(req.method, c.id).toMatch(/^(GET|POST|PUT|PATCH|DELETE)$/);
      expect(req.path.startsWith("/api/"), c.id).toBe(true);
    }
  });

  it("every rejected roster case states what it expects to see in the message", () => {
    for (const c of EXCEPTION_CASES.filter((x) => x.expect.status === 422)) {
      expect(c.expect.issues?.length ?? 0, `${c.id} should name the problem`).toBeGreaterThan(0);
    }
  });

  it("creating cases are the E-free X cases only", () => {
    for (const c of EXCEPTION_CASES) expect(c.expect.creates === true, c.id).toBe(c.id.startsWith("X"));
  });
});

describe("valid scenarios", () => {
  it("has at least a dozen uniquely named scenarios", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(12);
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
  });

  it("covers the brief's rules by title", () => {
    const titles = SCENARIOS.map((s) => s.title.toLowerCase()).join(" | ");
    for (const word of ["plus-one", "maybe", "unclear", "over capacity", "vip", "escalat", "opt-out", "reminder", "dietary", "same event id", "after the window closed", "override", "auto-reply", "quoted"]) {
      expect(titles, `no scenario mentions "${word}"`).toContain(word);
    }
  });
});
