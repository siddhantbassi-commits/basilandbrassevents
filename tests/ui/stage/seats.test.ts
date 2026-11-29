import { describe, expect, it } from "vitest";
import { assignSeats, heldChairs, ownersOf, packedPositions, type PartyInput } from "@/components/stage/seats";

const P = (guestId: string, seats: number, extra: Partial<PartyInput> = {}): PartyInput => ({ guestId, seats, vip: false, decidedAt: 1, idx: Number(guestId.replace(/\D/g, "")) || 0, ...extra });

describe("assignSeats", () => {
  it("seats everyone on distinct chairs inside capacity", () => {
    const parties = Array.from({ length: 40 }, (_, i) => P(`G${i + 1}`, 1 + (i % 3), { decidedAt: i }));
    const total = parties.reduce((a, p) => a + p.seats, 0);
    const pl = assignSeats(null, parties, total);
    const all = [...pl.values()].flat();
    expect(all).toHaveLength(total);
    expect(new Set(all).size).toBe(total);
    expect(Math.max(...all)).toBeLessThan(total);
  });
  it("keeps a party together at one table when it fits", () => {
    const pl = assignSeats(null, [P("G1", 3), P("G2", 3), P("G3", 3)], 24);
    for (const chairs of pl.values()) expect(new Set(chairs.map((c) => Math.floor(c / 8))).size).toBe(1);
  });
  it("seats VIPs first, then by reply time", () => {
    const pl = assignSeats(null, [P("G1", 1, { decidedAt: 5 }), P("G2", 1, { decidedAt: 1 }), P("G3", 1, { vip: true, decidedAt: 9 })], 8);
    expect(pl.get("G3")).toEqual([0]);
    expect(pl.get("G2")).toEqual([1]);
    expect(pl.get("G1")).toEqual([2]);
  });
  it("is stable: an existing guest keeps their chair when someone new arrives", () => {
    const first = assignSeats(null, [P("G1", 2, { decidedAt: 1 }), P("G2", 1, { decidedAt: 2 })], 16);
    const second = assignSeats(first, [P("G1", 2, { decidedAt: 1 }), P("G2", 1, { decidedAt: 2 }), P("G3", 1, { vip: true, decidedAt: 3 })], 16);
    expect(second.get("G1")).toEqual(first.get("G1"));
    expect(second.get("G2")).toEqual(first.get("G2"));
    expect(second.get("G3")).toBeDefined();
  });
  it("frees a chair when a guest leaves, and re-uses it", () => {
    const a = assignSeats(null, [P("G1", 1), P("G2", 1)], 8);
    const b = assignSeats(a, [P("G2", 1)], 8);
    expect(b.get("G2")).toEqual(a.get("G2"));
    const c = assignSeats(b, [P("G2", 1), P("G3", 1, { decidedAt: 9 })], 8);
    expect(c.get("G3")).toEqual([a.get("G1")![0]]);
  });
  it("re-seats a party whose size changed", () => {
    const a = assignSeats(null, [P("G1", 1)], 8);
    const b = assignSeats(a, [P("G1", 3)], 8);
    expect(b.get("G1")).toHaveLength(3);
  });
  it("never exceeds capacity even if given too many parties", () => {
    const pl = assignSeats(null, [P("G1", 3), P("G2", 3)], 4);
    expect([...pl.values()].flat().length).toBeLessThanOrEqual(4);
  });
  it("splits a party across tables only when no table has room", () => {
    const parties = [P("G1", 5, { decidedAt: 1 }), P("G2", 5, { decidedAt: 2 }), P("G3", 6, { decidedAt: 3 })];
    const pl = assignSeats(null, parties, 16);
    expect(pl.get("G1")).toEqual([0, 1, 2, 3, 4]);
    expect(new Set(pl.get("G2")!.map((c) => Math.floor(c / 8))).size).toBeLessThanOrEqual(2);
    expect(pl.get("G3")).toHaveLength(6);
  });
});

describe("owners, held chairs and packing", () => {
  it("numbers plus-ones after the guest", () => {
    const o = ownersOf(assignSeats(null, [P("G1", 3)], 8));
    expect(o.get(0)).toEqual({ guestId: "G1", slot: 0 });
    expect(o.get(2)).toEqual({ guestId: "G1", slot: 2 });
  });
  it("holds the lowest free chairs", () => {
    const o = ownersOf(assignSeats(null, [P("G1", 2)], 8));
    expect(heldChairs(o, 8, 2)).toEqual([2, 3]);
    expect(heldChairs(o, 3, 5)).toEqual([2]);
  });
  it("packs occupied chairs together for the headcount view", () => {
    const o = new Map([[3, { guestId: "a", slot: 0 }], [9, { guestId: "b", slot: 0 }], [4, { guestId: "c", slot: 0 }]]);
    const p = packedPositions(o);
    expect([p.get(3), p.get(4), p.get(9)]).toEqual([0, 1, 2]);
  });
});
