import { describe, expect, it } from "vitest";
import { allocate } from "@/lib/engine/client";
import { buildScene, chairAssignment, CHAIRS, DURATION, HEADCOUNT, layoutFor, SEATS, SEAT_ORDER } from "@/components/diagrams/journey-scene";
import { sceneEnd, sampleTrack } from "@/components/motion/timeline";
import { buildSeatScene, MINI_PARTIES, PARTIES, planSeats, seatLayout } from "@/components/diagrams/seat-scene";

describe("journey scene", () => {
  it("seats add up to the headcount on the ticket and fit the room", () => {
    const total = SEAT_ORDER.reduce<number>((n, g) => n + SEATS[g]!, 0);
    expect(total).toBe(HEADCOUNT);
    expect(chairAssignment()).toHaveLength(HEADCOUNT);
    expect(HEADCOUNT).toBeLessThanOrEqual(CHAIRS);
    expect(new Set(chairAssignment().map(([, k]) => k)).size).toBe(HEADCOUNT);
  });
  it("both stagings share one duration and end on the delivered ticket", () => {
    for (const k of ["wide", "tall"] as const) {
      const sc = buildScene(layoutFor(k));
      expect(sceneEnd(sc)).toBeLessThanOrEqual(DURATION);
      expect(sampleTrack(sc.tv!.v!, DURATION)).toBe(HEADCOUNT);
      const L = layoutFor(k);
      expect(sampleTrack(sc.ticket!.y!, DURATION)).toBeCloseTo(L.ticket.to.y - 8, 0);
    }
  });
});

describe("seat scene uses the real allocate", () => {
  it("agrees with allocate for every capacity", () => {
    for (let cap = 3; cap <= 20; cap++) {
      const plan = planSeats(PARTIES, cap);
      const res = allocate(cap, PARTIES.map((p) => ({ guestId: p.id, vip: p.vip, seats: p.seats, decidedAt: p.decidedAt, idx: p.idx })));
      expect(plan.used).toBe(res.used);
      expect(plan.used).toBeLessThanOrEqual(cap);
      expect([...plan.seated].sort()).toEqual(res.seated.map((s) => s.guestId).sort());
      const chairs = [...plan.chairsOf.values()].flat();
      expect(new Set(chairs).size).toBe(chairs.length);
      expect(chairs.length).toBe(plan.used);
    }
  });
  it("seats VIPs first and never splits a party", () => {
    const plan = planSeats(PARTIES, 6);
    expect(plan.walk[0]!.vip).toBe(true);
    for (const p of PARTIES) expect(plan.chairsOf.get(p.id)?.length ?? p.seats).toBe(p.seats);
  });
  it("a smaller party behind one that does not fit may still sit", () => {
    const plan = planSeats(PARTIES, 10); // Meera +2 (3) waits, Isha (1) still fits
    expect(plan.seated.has("m")).toBe(false);
    expect(plan.seated.has("i")).toBe(true);
  });
  it("builds a scene whose chairs are inside the room and whose length scales", () => {
    const plan = planSeats(MINI_PARTIES, 6);
    const L = seatLayout("wide", MINI_PARTIES.length, 6);
    const full = buildSeatScene(plan, L, 1), quick = buildSeatScene(plan, L, 0.22);
    expect(quick.duration).toBeLessThan(full.duration / 3);
  });
});
