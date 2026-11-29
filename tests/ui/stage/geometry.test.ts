import { describe, expect, it } from "vitest";
import { METRICS, boxesOverlap, layoutRoom, pickDensity, rowLabel } from "@/components/stage/geometry";

describe("layoutRoom: one chair per unit of capacity", () => {
  for (const mode of ["tables", "rows"] as const) {
    for (const n of [0, 1, 7, 8, 9, 40, 64, 96, 97, 150, 200, 333]) {
      it(`${mode}: ${n} chairs`, () => {
        const density = pickDensity(n);
        const l = layoutRoom(n, mode, density, 1100);
        expect(l.chairs).toHaveLength(n);
        expect(new Set(l.chairs.map((c) => c.index)).size).toBe(n);
        for (const c of l.chairs) {
          expect(c.x).toBeGreaterThan(0);
          expect(c.y).toBeGreaterThan(0);
          expect(c.x).toBeLessThan(l.width);
          expect(c.y).toBeLessThan(l.height);
        }
      });
    }
  }
});

describe("no two seated cards collide", () => {
  for (const [n, mode, w] of [[64, "tables", 1100], [64, "tables", 328], [120, "tables", 1400], [200, "tables", 360], [200, "tables", 1100], [150, "rows", 1100], [200, "rows", 360], [60, "rows", 700]] as const) {
    it(`${n} chairs, ${mode}, ${w}px wide`, () => {
      const density = pickDensity(n);
      const m = METRICS[density];
      const l = layoutRoom(n, mode, density, w);
      for (let i = 0; i < l.chairs.length; i++)
        for (let j = i + 1; j < l.chairs.length; j++) {
          const a = l.chairs[i];
          const b = l.chairs[j];
          // Compact seats are round badges (their diameter is cardW); full seats are cardW x cardH boxes.
          if (density === "compact") expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(m.cardW - 0.5);
          else expect(boxesOverlap(a, b, m.cardW, m.cardH)).toBe(false);
        }
    });
  }
});

describe("responsive columns", () => {
  it("uses one column of tables on a phone and several on a desktop", () => {
    expect(layoutRoom(64, "tables", "full", 328).columns).toBe(1);
    expect(layoutRoom(64, "tables", "full", 1100).columns).toBe(3);
    expect(layoutRoom(64, "tables", "full", 1500).columns).toBeGreaterThanOrEqual(4);
  });
  it("never draws wider than the width it was given by more than the fit slack", () => {
    for (const w of [328, 600, 900, 1100, 1400]) {
      const l = layoutRoom(120, "tables", "full", w);
      // columns are chosen so that the natural width shrinks at most ~20%, except a single column which may exceed a very narrow screen
      if (l.columns > 1) expect(l.width * 0.8).toBeLessThanOrEqual(w + 1);
    }
  });
  it("puts table 1 and row A nearest the stage (the bottom)", () => {
    const t = layoutRoom(24, "tables", "full", 1100);
    const g0 = t.groups[0] as { cy: number };
    const g2 = t.groups[2] as { cy: number };
    expect(t.chairs.find((c) => c.index === 0)!.y).toBeGreaterThan(g2.cy - 1000);
    const bottom = Math.max(...t.chairs.map((c) => c.y));
    expect(t.chairs[0].y).toBeGreaterThan(bottom - 300);
    expect(g0.cy).toBeGreaterThanOrEqual(g2.cy);
    const r = layoutRoom(60, "rows", "full", 1100);
    const rowA = r.chairs.filter((c) => c.group === 0)[0].y;
    const rowLast = r.chairs.filter((c) => c.group === r.groups.length - 1)[0].y;
    expect(rowA).toBeGreaterThan(rowLast);
  });
  it("balances rows (no row of 10 over a row of 1)", () => {
    const l = layoutRoom(45, "rows", "full", 1100);
    const sizes = new Map<number, number>();
    l.chairs.forEach((c) => sizes.set(c.group, (sizes.get(c.group) ?? 0) + 1));
    const counts = [...sizes.values()];
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });
  it("labels chairs for screen readers", () => {
    const l = layoutRoom(10, "tables", "full", 1100);
    expect(l.chairs[0].label).toBe("Table 1, seat 1");
    expect(l.chairs[9].label).toBe("Table 2, seat 2");
    expect(layoutRoom(10, "rows", "full", 1100).chairs[0].label).toBe("Row A, seat 1");
  });
});

describe("helpers", () => {
  it("rowLabel counts A..Z then AA", () => {
    expect(rowLabel(0)).toBe("A");
    expect(rowLabel(25)).toBe("Z");
    expect(rowLabel(26)).toBe("AA");
  });
  it("switches to compact seats past 96 chairs", () => {
    expect(pickDensity(96)).toBe("full");
    expect(pickDensity(97)).toBe("compact");
  });
  it("survives nonsense input", () => {
    expect(layoutRoom(-5, "tables", "full", NaN).chairs).toHaveLength(0);
    expect(layoutRoom(10.7, "rows", "compact", 0).chairs).toHaveLength(10);
  });
});
