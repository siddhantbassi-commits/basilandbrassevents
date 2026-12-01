import { describe, expect, it } from "vitest";
import { actor, chapterAt, fade, frameTransform, move, sampleActor, sampleTrack, sceneEnd, Timeline, type Scene } from "@/components/motion/timeline";

describe("sampleTrack", () => {
  const keys = [[0, 0], [1000, 100, "linear"], [2000, 100, "linear"], [3000, 0, "hold"]] as const;
  it("holds the first value before the start and the last after the end", () => {
    expect(sampleTrack(keys, -50)).toBe(0);
    expect(sampleTrack(keys, 9999)).toBe(0);
  });
  it("interpolates between keys", () => {
    expect(sampleTrack(keys, 500)).toBe(50);
    expect(sampleTrack(keys, 1500)).toBe(100);
  });
  it("hold keeps the previous value until the key time", () => {
    expect(sampleTrack(keys, 2999)).toBe(100);
    expect(sampleTrack(keys, 3000)).toBe(100);
    expect(sampleTrack(keys, 3001)).toBe(0);
  });
  it("eases by default (fast first)", () => {
    expect(sampleTrack([[0, 0], [1000, 100]], 250)).toBeGreaterThan(25);
  });
  it("handles empty and zero-length spans", () => {
    expect(sampleTrack([], 5)).toBe(0);
    expect(sampleTrack([[10, 1], [10, 7]], 10)).toBe(1);
    expect(sampleTrack([[10, 1], [10, 7]], 11)).toBe(7);
  });
});

describe("actors and frames", () => {
  it("samples every declared track", () => {
    const f = sampleActor({ ...move([0, 0], [100, 50], 0, 1000, "linear"), o: fade(0, 1000) }, 500);
    expect(f).toEqual({ x: 50, y: 25, o: 0.5 });
  });
  it("builds an SVG transform and omits identity scale", () => {
    expect(frameTransform({ x: 10, y: 20 })).toBe("translate(10 20)");
    expect(frameTransform({ x: 1, y: 2, s: 1, r: 0 })).toBe("translate(1 2)");
    expect(frameTransform({ x: 1, y: 2, s: 1.5, r: 90 })).toBe("translate(1 2) rotate(90) scale(1.5)");
    expect(frameTransform({ o: 1 })).toBeNull();
  });
  it("merges parts and sorts keys by time", () => {
    const a = actor({ o: [[500, 1]] }, { o: [[0, 0]] });
    expect(a.o).toEqual([[0, 0], [500, 1]]);
  });
  it("finds the scene end and the chapter at a time", () => {
    const scene: Scene = { a: { x: [[0, 0], [1200, 1]] }, b: { o: [[0, 0], [4000, 1]] } };
    expect(sceneEnd(scene)).toBe(4000);
    expect(chapterAt([0, 1000, 2500], 0)).toBe(0);
    expect(chapterAt([0, 1000, 2500], 1000)).toBe(1);
    expect(chapterAt([0, 1000, 2500], 2499)).toBe(1);
    expect(chapterAt([0, 1000, 2500], 99999)).toBe(2);
  });
});

describe("Timeline.seek", () => {
  function fakeEl() {
    const attrs: Record<string, string> = {};
    const style: Record<string, string> = {};
    return { attrs, style, setAttribute: (k: string, v: string) => { attrs[k] = v; }, textContent: "" } as unknown as Element & { attrs: Record<string, string>; style: Record<string, string> };
  }
  it("writes the frame onto bound elements and only when it changes", () => {
    const el = fakeEl();
    let writes = 0;
    const orig = el.setAttribute.bind(el);
    (el as unknown as { setAttribute: typeof el.setAttribute }).setAttribute = (k, v) => { writes++; orig(k, v); };
    (el as unknown as { style: Record<string, string> }).style = {};
    const tl = new Timeline({ a: { ...move([0, 0], [10, 0], 0, 1000, "linear"), o: fade(0, 1000), v: [[0, 0], [1000, 10, "linear"]] } });
    tl.bind("a", el);
    tl.seek(500);
    expect(el.getAttribute?.("transform") ?? (el as unknown as { attrs: Record<string, string> }).attrs.transform).toBe("translate(5 0)");
    expect(el.textContent).toBe("5");
    expect((el as unknown as { style: Record<string, string> }).style.opacity).toBe("0.5");
    const n = writes;
    tl.seek(500);
    expect(writes).toBe(n);
    tl.seek(1000);
    expect(el.textContent).toBe("10");
  });
  it("ignores actors with no element and elements with no actor", () => {
    const tl = new Timeline({ a: { o: [[0, 1]] } });
    tl.bind("ghost", fakeEl());
    expect(() => tl.seek(10)).not.toThrow();
  });
});
