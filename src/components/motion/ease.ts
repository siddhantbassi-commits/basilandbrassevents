/**
 * Pure motion maths. No DOM, no React: everything here is unit-tested (tests/ui/motion/ease.test.ts).
 * The site's one curve, --ease: cubic-bezier(0.22, 1, 0.36, 1), is reproduced exactly so CSS and JS animations agree.
 */
export type Ease = (t: number) => number;

export const clamp = (n: number, lo: number, hi: number): number => (n < lo ? lo : n > hi ? hi : n);
export const clamp01 = (n: number): number => clamp(n, 0, 1);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** A CSS-style cubic-bezier easing function (Newton-Raphson with a bisection fallback). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (s: number) => ((ax * s + bx) * s + cx) * s;
  const Y = (s: number) => ((ay * s + by) * s + cy) * s;
  const dX = (s: number) => (3 * ax * s + 2 * bx) * s + cx;
  return (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let s = t;
    for (let i = 0; i < 8; i++) {
      const err = X(s) - t;
      if (Math.abs(err) < 1e-6) return Y(s);
      const d = dX(s);
      if (Math.abs(d) < 1e-6) break;
      s -= err / d;
    }
    let lo = 0, hi = 1;
    s = t;
    for (let i = 0; i < 30; i++) {
      const x = X(s);
      if (Math.abs(x - t) < 1e-6) break;
      if (x < t) lo = s; else hi = s;
      s = (lo + hi) / 2;
    }
    return Y(s);
  };
}

export const linear: Ease = (t) => clamp01(t);
/** The site's house curve (matches --ease). */
export const easeOut: Ease = cubicBezier(0.22, 1, 0.36, 1);
/** The curtain's curve (matches --ease-curtain): slow start, slow landing. */
export const easeInOut: Ease = cubicBezier(0.7, 0, 0.2, 1);
export const easeIn: Ease = cubicBezier(0.5, 0, 0.9, 0.4);
/** Slight overshoot, for stamps and pops. */
export const easeBack: Ease = cubicBezier(0.34, 1.56, 0.64, 1);

export type EaseName = "linear" | "out" | "in" | "inOut" | "back" | "hold";
export const EASES: Record<Exclude<EaseName, "hold">, Ease> = { linear, out: easeOut, in: easeIn, inOut: easeInOut, back: easeBack };

/** Delay for the i-th child of a staggered list, capped so a long list never makes the last row wait. */
export function staggerDelay(index: number, step = 70, max = 700): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  return Math.min(Math.round(index * step), max);
}

/** 0..1 progress of an animation that starts after `delay`, given elapsed milliseconds. */
export function progressAt(elapsed: number, duration: number, delay = 0): number {
  if (duration <= 0) return elapsed >= delay ? 1 : 0;
  return clamp01((elapsed - delay) / duration);
}

/** The value a count-up shows at progress p (eased), rounded to `decimals`. Always lands exactly on `to` at p = 1. */
export function countAt(from: number, to: number, p: number, ease: Ease = easeOut, decimals = 0): number {
  if (p >= 1) return to;
  const f = 10 ** decimals;
  return Math.round(lerp(from, to, ease(clamp01(p))) * f) / f;
}

export interface CountFormat { decimals?: number; prefix?: string; suffix?: string; locale?: string }

/** Deterministic number formatting (fixed locale, so the server and the browser print the same text). */
export function formatCount(n: number, { decimals = 0, prefix = "", suffix = "", locale = "en-IN" }: CountFormat = {}): string {
  const safe = Number.isFinite(n) ? n : 0;
  return `${prefix}${safe.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix}`;
}

/** Deterministic pseudo-random in [0,1) from an integer seed (mulberry32), so particle bursts are testable. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SparkParticle { dx: number; dy: number; size: number; delay: number; rotate: number; tone: 0 | 1 | 2 }

/** `count` particles fanned over an upward arc: where each travels (px), how big, and when it leaves. */
export function sparkParticles(count: number, radius = 44, seed = 7): SparkParticle[] {
  const rnd = seeded(seed);
  const out: SparkParticle[] = [];
  for (let i = 0; i < count; i++) {
    const a = (-Math.PI * 0.95) + (Math.PI * 0.9 * (i + rnd() * 0.6)) / Math.max(1, count - 1);
    const r = radius * (0.55 + rnd() * 0.55);
    out.push({ dx: Math.round(Math.cos(a) * r), dy: Math.round(Math.sin(a) * r), size: 3 + Math.round(rnd() * 3), delay: Math.round(rnd() * 90), rotate: Math.round(rnd() * 180), tone: (Math.floor(rnd() * 3) as 0 | 1 | 2) });
  }
  return out;
}
