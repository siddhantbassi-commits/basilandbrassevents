import { describe, expect, it, vi } from "vitest";
import { gatherAttention, type GatherDeps } from "@/lib/attention/gather";
import { headline, filterItems, ago } from "@/components/console/NeedsYou";
import type { AttentionItem, AttentionMessage } from "@/lib/attention/rules";
import { BASE_NOW, RUN_A, gRow, makeView } from "./builders";

const RUN_B = "22222222-2222-4222-8222-222222222222";
const vip = gRow("G1", { vip: true, silentVip: true, status: "NO_REPLY", phase: "AWAITING" });

function deps(over: Partial<GatherDeps> = {}): GatherDeps {
  return {
    now: () => BASE_NOW,
    listRuns: async () => [{ runId: RUN_A, phase: "OPEN" }, { runId: RUN_B, phase: "OPEN" }],
    buildView: async (id) => makeView({ runId: id, rows: [vip] }),
    outboundTrouble: async () => [],
    unmatched: async () => [],
    ...over,
  };
}

describe("gatherAttention", () => {
  it("derives items across runs with counts", async () => {
    const r = await gatherAttention(deps());
    expect(r.ok).toBe(true);
    expect(r.items.filter((i) => i.kind === "SILENT_VIP")).toHaveLength(2);
    expect(r.counts.soon + r.counts.urgent + r.counts.headsUp).toBe(r.items.length);
    expect(r.partial).toBe(false);
    expect(r.generatedAt).toBe(BASE_NOW);
  });
  it("skips cancelled runs, and a run that fails to load does not fail the rest", async () => {
    const r = await gatherAttention(deps({
      listRuns: async () => [{ runId: RUN_A, phase: "OPEN" }, { runId: RUN_B, phase: "CANCELLED" }, { runId: "33333333-3333-4333-8333-333333333333", phase: "OPEN" }],
      buildView: async (id) => { if (id.startsWith("3333")) throw new Error("bad run"); return makeView({ runId: id, rows: [vip] }); },
    }));
    expect(new Set(r.items.map((i) => i.runId))).toEqual(new Set([RUN_A]));
    expect(r.partial).toBe(true);
  });
  it("hands stuck messages to the right run and unmatched mail to the inbox", async () => {
    const msg: AttentionMessage = { id: "m", runId: RUN_A, guestId: null, direction: "OUT", kind: "FINAL_HEADCOUNT", status: "failed", at: BASE_NOW - 600_000 };
    const um: AttentionMessage = { id: "u", runId: null, guestId: null, direction: "IN", kind: "REPLY", status: "received", at: BASE_NOW - 1000 };
    const r = await gatherAttention(deps({ outboundTrouble: async () => [msg], unmatched: async () => [um] }));
    expect(r.items.some((i) => i.id === `SEND_FAILED:${RUN_A}:FINAL_HEADCOUNT` && i.severity === "urgent")).toBe(true);
    expect(r.items.some((i) => i.id === "UNMATCHED_REPLY:u")).toBe(true);
  });
  it("a failing tick never fails the read; a database error does propagate", async () => {
    const r = await gatherAttention(deps({ tick: async () => { throw new Error("tick"); } }));
    expect(r.ok).toBe(true);
    await expect(gatherAttention(deps({ listRuns: async () => { throw Object.assign(new Error("db"), { name: "DbUnavailableError" }); } }))).rejects.toThrow("db");
  });
  it("never blocks longer than its budget: a hung database gives a partial list", async () => {
    vi.useFakeTimers();
    try {
      const p = gatherAttention(deps({ buildView: () => new Promise(() => undefined) }), { budgetMs: 8000 });
      await vi.advanceTimersByTimeAsync(8100);
      const r = await p;
      expect(r.partial).toBe(true);
      expect(r.items).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("caps the number of runs it reads", async () => {
    const seen: number[] = [];
    await gatherAttention(deps({ listRuns: async (n) => { seen.push(n); return []; } }), { limit: 500 });
    await gatherAttention(deps({ listRuns: async (n) => { seen.push(n); return []; } }), { limit: 0 });
    expect(seen).toEqual([60, 1]);
  });
});

describe("Needs-you page helpers", () => {
  const item = (id: string, severity: AttentionItem["severity"], runId: string | null): AttentionItem => ({ id, severity, kind: "SILENT_VIP", runId, eventId: null, eventName: null, title: "t", detail: "d.", createdAt: 0, href: "/" });
  it("the headline reads naturally", () => {
    expect(headline(0, 0)).toBe("Nothing needs you");
    expect(headline(1, 0)).toBe("1 thing needs you");
    expect(headline(3, 1)).toBe("3 things need you, 1 is urgent");
    expect(headline(5, 2)).toBe("5 things need you, 2 are urgent");
  });
  it("filters by severity and by event, and 'unmatched' means no run", () => {
    const items = [item("a", "urgent", "r1"), item("b", "soon", "r1"), item("c", "soon", "r2"), item("d", "heads-up", null)];
    expect(filterItems(items, "ALL", "ALL")).toHaveLength(4);
    expect(filterItems(items, "soon", "ALL").map((i) => i.id)).toEqual(["b", "c"]);
    expect(filterItems(items, "ALL", "r1").map((i) => i.id)).toEqual(["a", "b"]);
    expect(filterItems(items, "soon", "r2").map((i) => i.id)).toEqual(["c"]);
    expect(filterItems(items, "ALL", "__unmatched__").map((i) => i.id)).toEqual(["d"]);
  });
  it("ago", () => {
    expect(ago(12_000)).toBe("12s ago");
    expect(ago(130_000)).toBe("2m ago");
  });
});
