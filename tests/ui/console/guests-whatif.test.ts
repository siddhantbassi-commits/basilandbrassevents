import { describe, expect, it } from "vitest";
import { filterRows, sortRows } from "@/components/console/GuestsTable";
import { simulate } from "@/components/console/WhatIf";
import { row } from "./helpers";

const rows = [
  row({ guestId: "G001", name: "Zed", seats: 2, requestedSeats: 2, dietary: [{ label: "vegan", count: 1 }], decidedAt: 10 }),
  row({ guestId: "G002", name: "Amy", vip: true, seats: 3, requestedSeats: 3, decidedAt: 30 }),
  row({ guestId: "G010", name: "Bob", status: "DECLINED", phase: "DECLINED", seats: 0, requestedSeats: 0, decidedAt: 5 }),
  row({ guestId: "G003", name: "Cy", status: "WAITLISTED", seats: 0, requestedSeats: 4, decidedAt: 20 }),
];

describe("guests table", () => {
  it("filters by text, status, vip and dietary", () => {
    expect(filterRows(rows, { q: "amy", status: "ALL", vip: false, dietary: "ALL" })).toHaveLength(1);
    expect(filterRows(rows, { q: "", status: "DECLINED", vip: false, dietary: "ALL" }).map((r) => r.guestId)).toEqual(["G010"]);
    expect(filterRows(rows, { q: "", status: "ALL", vip: true, dietary: "ALL" }).map((r) => r.guestId)).toEqual(["G002"]);
    expect(filterRows(rows, { q: "", status: "ALL", vip: false, dietary: "vegan" }).map((r) => r.guestId)).toEqual(["G001"]);
    expect(filterRows(rows, { q: "", status: "ALL", vip: false, dietary: "ANY" })).toHaveLength(1);
  });
  it("sorts naturally by id and by name, both ways", () => {
    expect(sortRows(rows, "guestId", "asc").map((r) => r.guestId)).toEqual(["G001", "G002", "G003", "G010"]);
    expect(sortRows(rows, "name", "desc").map((r) => r.name)).toEqual(["Zed", "Cy", "Bob", "Amy"]);
    expect(sortRows(rows, "seats", "desc")[0]!.guestId).toBe("G002");
  });
});

describe("what-if", () => {
  it("matches the real rule at the real capacity: VIP first, whole parties, waitlist in walk order", () => {
    const s = simulate(rows, 5);
    expect(s.seated.map((p) => p.guestId)).toEqual(["G002", "G001"]);
    expect(s.waitlisted.map((p) => p.guestId)).toEqual(["G003"]);
  });
  it("a bigger room seats the waitlist; a smaller one waitlists more; never over capacity", () => {
    expect(simulate(rows, 9).waitlisted).toHaveLength(0);
    expect(simulate(rows, 3).seated.map((p) => p.guestId)).toEqual(["G002"]);
    for (const cap of [0, 1, 2, 3, 4, 5, 8, 9, 20]) expect(simulate(rows, cap).used).toBeLessThanOrEqual(cap);
  });
});
