import { describe, expect, it } from "vitest";
import { buildCatererCsv, buildCatererText, csvCell, csvLine } from "@/components/console/csv";
import { dietaryWords, placeCards, planTables, seatedParties } from "@/components/console/tablePlan";
import { row } from "./helpers";

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(csvLine(["x", 2, null, true])).toBe("x,2,,true");
  });
  it("neutralises spreadsheet formulas", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("@evil")).toBe("'@evil");
    expect(csvCell("+1")).toBe("'+1");
  });
  it("builds the caterer brief with totals, dietary counts and one line per guest", () => {
    const rows = [row({ guestId: "G001", name: "Neha", seats: 2, dietary: [{ label: "vegan", count: 1 }] }), row({ guestId: "G002", status: "DECLINED", seats: 0 })];
    const tables = planTables(seatedParties(rows), 8);
    const csv = buildCatererCsv({ eventId: "EV-01", eventName: "Dinner", capacity: 60, totalHeadcount: 2, provisional: false, dietary: [{ label: "vegan", count: 1 }], rows, tables });
    const lines = csv.trim().split("\r\n");
    expect(lines).toContain("Total headcount (guests plus plus-ones),2");
    expect(lines).toContain("vegan,1");
    expect(lines).toContain("G001,Neha,ATTENDING,2,1,vegan");
    expect(lines).toContain("G002,G002,DECLINED,0,,");
    expect(lines).toContain("Status,FINAL");
  });
  it("says none when there are no dietary needs and marks provisional runs", () => {
    const csv = buildCatererCsv({ eventId: "E", eventName: "E", capacity: 10, totalHeadcount: 0, provisional: true, dietary: [], rows: [], tables: [] });
    expect(csv).toContain("none,0");
    expect(csv).toContain("PROVISIONAL");
    expect(buildCatererText({ eventId: "E", eventName: "E", capacity: 10, totalHeadcount: 0, provisional: true, dietary: [], rows: [], tables: [] })).toContain("PROVISIONAL");
  });
});

describe("table plan", () => {
  const rows = [
    row({ guestId: "A", vip: false, seats: 3 }), row({ guestId: "B", vip: true, seats: 2 }), row({ guestId: "C", seats: 4 }),
    row({ guestId: "D", seats: 1 }), row({ guestId: "E", status: "WAITLISTED", seats: 0, requestedSeats: 3 }), row({ guestId: "F", seats: 5 }),
  ];
  const parties = seatedParties(rows);
  it("seats only attending parties", () => expect(parties.map((p) => p.guestId).sort()).toEqual(["A", "B", "C", "D", "F"]));
  it("never splits a party, never overfills a table, keeps everyone", () => {
    const tables = planTables(parties, 8);
    for (const t of tables) { expect(t.used).toBeLessThanOrEqual(t.capacity); expect(t.used).toBe(t.parties.reduce((n, p) => n + p.seats, 0)); }
    expect(tables.flatMap((t) => t.parties.map((p) => p.guestId)).sort()).toEqual(["A", "B", "C", "D", "F"]);
    expect(tables.reduce((n, t) => n + t.used, 0)).toBe(15);
  });
  it("puts VIPs on table 1", () => expect(planTables(parties, 8)[0]!.parties.some((p) => p.vip)).toBe(true));
  it("gives an oversize party its own table", () => {
    const t = planTables(seatedParties([row({ guestId: "X", seats: 7 }), row({ guestId: "Y", seats: 1 })]), 6);
    expect(t.find((x) => x.parties.some((p) => p.guestId === "X"))!.capacity).toBe(7);
  });
  it("makes one card per seat, plus-ones named after their guest", () => {
    const cards = placeCards(planTables(seatedParties([row({ guestId: "A", name: "Asha", seats: 2, dietary: [{ label: "jain", count: 2 }] })]), 8));
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ name: "Asha", guestOf: null, table: 1, diet: "jain x2" });
    expect(cards[1]).toMatchObject({ name: "Plus one", guestOf: "Asha" });
  });
  it("words dietary needs, using the guest's own words for other", () => {
    expect(dietaryWords([{ label: "other", count: 1, note: "no onion" }, { label: "vegan", count: 3 }])).toBe("no onion, vegan x3");
  });
});
