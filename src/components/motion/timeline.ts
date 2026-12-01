/**
 * A tiny deterministic timeline for the hand-drawn diagrams.
 *
 * A scene is a set of named actors; each actor has keyframed numeric tracks (x, y, scale, rotation, opacity, text value,
 * stroke draw). `sampleTrack` is pure maths (unit-tested). `Timeline` applies a sampled frame straight to SVG elements
 * (setAttribute on a transform, opacity, text), so scrubbing, pausing, stepping and a static "reduced motion" frame are all
 * the same call: seek(t). Nothing here re-renders React.
 *
 * Authoring rule: an actor is a <g> drawn around its own origin (0,0); x and y place that origin in diagram coordinates.
 */
import { EASES, clamp01, lerp, type EaseName } from "./ease";

/** [time in ms, value, easing used to arrive at this key from the previous one] */
export type Key = readonly [t: number, v: number, e?: EaseName];

export interface ActorTracks {
  x?: readonly Key[];
  y?: readonly Key[];
  /** uniform scale */
  s?: readonly Key[];
  /** rotation in degrees */
  r?: readonly Key[];
  /** opacity 0..1 */
  o?: readonly Key[];
  /** a number written into the element's text, rounded */
  v?: readonly Key[];
  /** stroke draw fraction 0..1 (the path needs pathLength="1") */
  d?: readonly Key[];
}
export type Scene = Record<string, ActorTracks>;

/** Value of a keyframed track at time t. Before the first key it holds the first value, after the last it holds the last. */
export function sampleTrack(keys: readonly Key[], t: number): number {
  if (keys.length === 0) return 0;
  const first = keys[0]!;
  if (t <= first[0]) return first[1];
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (t <= b[0]) {
      const a = keys[i - 1]!;
      const span = b[0] - a[0];
      if (span <= 0) return b[1];
      const e = b[2] ?? "out";
      if (e === "hold") return a[1];
      return lerp(a[1], b[1], EASES[e](clamp01((t - a[0]) / span)));
    }
  }
  return keys[keys.length - 1]![1];
}

export interface ActorFrame { x?: number; y?: number; s?: number; r?: number; o?: number; v?: number; d?: number }

export function sampleActor(tr: ActorTracks, t: number): ActorFrame {
  const f: ActorFrame = {};
  if (tr.x) f.x = sampleTrack(tr.x, t);
  if (tr.y) f.y = sampleTrack(tr.y, t);
  if (tr.s) f.s = sampleTrack(tr.s, t);
  if (tr.r) f.r = sampleTrack(tr.r, t);
  if (tr.o) f.o = sampleTrack(tr.o, t);
  if (tr.v) f.v = sampleTrack(tr.v, t);
  if (tr.d) f.d = sampleTrack(tr.d, t);
  return f;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The SVG transform attribute for a frame, or null when the actor has no transform tracks. */
export function frameTransform(f: ActorFrame): string | null {
  if (f.x === undefined && f.y === undefined && f.s === undefined && f.r === undefined) return null;
  let s = `translate(${r2(f.x ?? 0)} ${r2(f.y ?? 0)})`;
  if (f.r) s += ` rotate(${r2(f.r)})`;
  if (f.s !== undefined && f.s !== 1) s += ` scale(${r2(f.s)})`;
  return s;
}

/** The last keyframe time in the scene (the natural duration). */
export function sceneEnd(scene: Scene): number {
  let end = 0;
  for (const tr of Object.values(scene)) for (const keys of Object.values(tr)) if (keys && keys.length) end = Math.max(end, keys[keys.length - 1]![0]);
  return end;
}

export class Timeline {
  private els = new Map<string, Element>();
  private last = new Map<string, string>();
  constructor(readonly scene: Scene) {}

  bind(id: string, el: Element | null): void {
    if (el) {
      this.els.set(id, el);
      this.last.delete(id);
    } else this.els.delete(id);
  }

  seek(t: number): void {
    for (const [id, el] of this.els) {
      const tr = this.scene[id];
      if (!tr) continue;
      const f = sampleActor(tr, t);
      const tf = frameTransform(f);
      const sig = `${tf ?? ""}|${f.o === undefined ? "" : r2(f.o)}|${f.v === undefined ? "" : Math.round(f.v)}|${f.d === undefined ? "" : r2(f.d)}`;
      if (this.last.get(id) === sig) continue;
      this.last.set(id, sig);
      if (tf !== null) el.setAttribute("transform", tf);
      if (f.o !== undefined) (el as SVGElement).style.opacity = String(r2(f.o));
      if (f.v !== undefined) el.textContent = String(Math.round(f.v));
      if (f.d !== undefined) (el as SVGElement).style.strokeDashoffset = String(r2(1 - f.d));
    }
  }
}

/** Shorthand builders so scenes read like a score. */
export const move = (from: readonly [number, number], to: readonly [number, number], t0: number, t1: number, e: EaseName = "inOut"): Pick<ActorTracks, "x" | "y"> => ({
  x: [[t0, from[0]], [t1, to[0], e]],
  y: [[t0, from[1]], [t1, to[1], e]],
});
export const fade = (t0: number, t1: number, from = 0, to = 1): readonly Key[] => [[t0, from], [t1, to, "linear"]];

/** Merge several partial tracks for one actor into one (keys concatenated per prop, sorted by time). */
export function actor(...parts: ActorTracks[]): ActorTracks {
  const out: Record<string, Key[]> = {};
  for (const p of parts) for (const [prop, keys] of Object.entries(p)) if (keys) out[prop] = [...(out[prop] ?? []), ...keys];
  for (const k of Object.keys(out)) out[k]!.sort((a, b) => a[0] - b[0]);
  return out as ActorTracks;
}

/** Index of the chapter active at time t (chapters sorted by start). */
export function chapterAt(starts: readonly number[], t: number): number {
  let idx = 0;
  for (let i = 0; i < starts.length; i++) if (t >= starts[i]!) idx = i;
  return idx;
}
