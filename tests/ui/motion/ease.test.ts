import { describe, expect, it } from "vitest";
import { clamp01, countAt, cubicBezier, easeBack, easeInOut, easeOut, formatCount, lerp, linear, progressAt, seeded, sparkParticles, staggerDelay } from "@/components/motion/ease";

describe("cubicBezier", () => {
  it("starts at 0 and ends at 1 for every house curve", () => {
    for (const e of [easeOut, easeInOut, easeBack, linear]) {
      expect(e(0)).toBe(0);
      expect(e(1)).toBe(1);
    }
  });
  it("is the identity for the linear bezier", () => {
    const l = cubicBezier(0, 0, 1, 1);
    for (const t of [0.1, 0.25, 0.5, 0.9]) expect(l(t)).toBeCloseTo(t, 4);
  });
  it("easeOut is fast first, slow last (the site's --ease)", () => {
    expect(easeOut(0.2)).toBeGreaterThan(0.2);
    expect(easeOut(0.5)).toBeGreaterThan(0.75);
    expect(easeOut(0.5)).toBeCloseTo(0.961, 2);
  });
  it("easeInOut is symmetric-ish about the middle and monotone", () => {
    let prev = -1;
    for (let i = 0; i <= 40; i++) {
      const v = easeInOut(i / 40);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
    expect(easeInOut(0.5)).toBeGreaterThan(0.45);
  });
  it("easeBack overshoots 1 before settling", () => {
    expect(Math.max(...Array.from({ length: 50 }, (_, i) => easeBack(i / 50)))).toBeGreaterThan(1);
  });
  it("clamps out-of-range input", () => {
    expect(easeOut(-3)).toBe(0);
    expect(easeOut(9)).toBe(1);
    expect(clamp01(2)).toBe(1);
    expect(lerp(10, 20, 0.5)).toBe(15);
  });
});

describe("staggerDelay", () => {
  it("is 0 for the first child and grows by the step", () => {
    expect(staggerDelay(0)).toBe(0);
    expect(staggerDelay(1, 60)).toBe(60);
    expect(staggerDelay(3, 60)).toBe(180);
  });
  it("is capped so a long list never makes the last row wait", () => {
    expect(staggerDelay(500, 70, 700)).toBe(700);
  });
  it("ignores nonsense", () => {
    expect(staggerDelay(-2)).toBe(0);
    expect(staggerDelay(Number.NaN)).toBe(0);
  });
});

describe("progressAt", () => {
  it("honours delay and clamps", () => {
    expect(progressAt(0, 400, 100)).toBe(0);
    expect(progressAt(300, 400, 100)).toBe(0.5);
    expect(progressAt(9999, 400)).toBe(1);
    expect(progressAt(5, 0, 10)).toBe(0);
    expect(progressAt(10, 0, 10)).toBe(1);
  });
});

describe("count-up", () => {
  it("lands exactly on the target at the end", () => {
    expect(countAt(0, 57, 1)).toBe(57);
    expect(countAt(0, 57, 0)).toBe(0);
  });
  it("never overshoots and rises monotonically", () => {
    let prev = 0;
    for (let i = 0; i <= 20; i++) {
      const v = countAt(0, 57, i / 20);
      expect(v).toBeLessThanOrEqual(57);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
  it("rounds to the requested decimals", () => {
    expect(countAt(0, 1, 0.5, linear, 1)).toBe(0.5);
    expect(Number.isInteger(countAt(0, 99, 0.37))).toBe(true);
  });
  it("formats with a fixed locale, prefix and suffix", () => {
    expect(formatCount(1234567)).toBe("12,34,567");
    expect(formatCount(40000, { prefix: "₹" })).toBe("₹40,000");
    expect(formatCount(0.5, { decimals: 1, suffix: "%" })).toBe("0.5%");
    expect(formatCount(Number.NaN)).toBe("0");
  });
});

describe("sparkParticles", () => {
  it("is deterministic for a seed", () => {
    expect(sparkParticles(10, 40, 3)).toEqual(sparkParticles(10, 40, 3));
    expect(sparkParticles(10, 40, 3)).not.toEqual(sparkParticles(10, 40, 4));
  });
  it("makes the requested number, all within reach and fanned upwards", () => {
    const p = sparkParticles(12, 50);
    expect(p).toHaveLength(12);
    for (const s of p) {
      expect(Math.hypot(s.dx, s.dy)).toBeLessThanOrEqual(50 * 1.1 + 1);
      expect(s.dy).toBeLessThanOrEqual(1);
      expect([0, 1, 2]).toContain(s.tone);
    }
  });
  it("seeded rng stays in [0,1)", () => {
    const r = seeded(42);
    for (let i = 0; i < 100; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
