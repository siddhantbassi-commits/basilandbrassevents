/** The RSVP window as a score: one sweep of the clock hand, with the guarantees lighting up as it passes. Pure data. */
import { actor, type Scene } from "@/components/motion/timeline";
import type { Chapter } from "@/components/motion/useTimelinePlayer";

export const SWEEP = 12000;
export const DURATION = 13400;
/** marker times (ms) and the share of the window they sit at */
export const MARKS = [
  { id: "inv", label: "Invitation", sub: "the start", frac: 0, t: 300 },
  { id: "r1", label: "Reminder 1", sub: "one gap later", frac: 1 / 3, t: 4000 },
  { id: "r2", label: "Reminder 2", sub: "two gaps later", frac: 2 / 3, t: 8000 },
  { id: "close", label: "The close", sub: "the final headcount", frac: 1, t: SWEEP },
] as const;

export const GUARANTEES = [
  { id: "g0", t: 4300, text: "Reminders go only to people who have not replied." },
  { id: "g1", t: 5700, text: "Nobody is emailed after they decline." },
  { id: "g2", t: 8300, text: "Never more than two reminders." },
  { id: "g3", t: 12000, text: "One final email, once, when the window closes." },
] as const;

export const LANES = [
  { id: "A", name: "Asha", note: "replies at once", events: [{ k: "inv", s: "sent" }, { k: "reply", s: "yes", t: 2000 }, { k: "r1", s: "skip" }, { k: "r2", s: "skip" }] },
  { id: "B", name: "Dev", note: "declines after the first reminder", events: [{ k: "inv", s: "sent" }, { k: "r1", s: "sent" }, { k: "reply", s: "no", t: 5200 }, { k: "r2", s: "never" }] },
  { id: "C", name: "Isha", note: "stays silent", events: [{ k: "inv", s: "sent" }, { k: "r1", s: "sent" }, { k: "r2", s: "sent" }, { k: "close", s: "silent" }] },
] as const;

export type Kind = "wide" | "tall";
export interface WinLayout {
  kind: Kind; W: number; H: number;
  ring: { cx: number; cy: number; r: number };
  laneX0: number; laneX1: number; laneY: (i: number) => number; laneLabelX: number; axisY: number;
}
export function winLayout(kind: Kind): WinLayout {
  if (kind === "wide") return { kind, W: 900, H: 380, ring: { cx: 190, cy: 190, r: 118 }, laneX0: 450, laneX1: 860, laneY: (i) => 140 + i * 92, laneLabelX: 438, axisY: 64 };
  return { kind, W: 400, H: 640, ring: { cx: 200, cy: 170, r: 100 }, laneX0: 36, laneX1: 366, laneY: (i) => 416 + i * 80, laneLabelX: 24, axisY: 352 };
}
export const ringPoint = (L: WinLayout, frac: number, rr = L.ring.r) => {
  const a = (frac * 360 - 90) * (Math.PI / 180);
  return { x: L.ring.cx + Math.cos(a) * rr, y: L.ring.cy + Math.sin(a) * rr };
};
export const laneXOf = (L: WinLayout, frac: number) => L.laneX0 + (L.laneX1 - L.laneX0) * frac;

export const CHAPTERS: readonly Chapter[] = [
  { id: "start", at: 0, end: 3600, title: "The first email", text: "Everyone on the roster gets one invitation. The window starts, and the clock begins to run." },
  { id: "r1", at: 3600, end: 7600, title: "Reminder 1, only to the silent", text: "One gap later, the people who have not replied get a nudge. Anyone who has answered, or who says no, is left alone." },
  { id: "r2", at: 7600, end: 11600, title: "Reminder 2, and that is all", text: "Two gaps in, one last nudge. Never a third, and never to someone who declined." },
  { id: "close", at: 11600, end: DURATION, title: "The close", text: "When the window closes there is one final headcount email to the host, sent once. Late replies are kept but change nothing." },
];

export function buildWindowScene(L: WinLayout): Scene {
  const sc: Scene = {};
  sc.arc = { d: [[0, 0], [SWEEP, 1, "linear"]] };
  sc.hand = actor({ x: [[0, L.ring.cx]], y: [[0, L.ring.cy]], r: [[0, 0], [SWEEP, 360, "linear"]] });
  MARKS.forEach((m) => {
    const p = ringPoint(L, m.frac);
    sc[`m_${m.id}`] = actor({ x: [[0, p.x]], y: [[0, p.y]], s: [[m.t === SWEEP ? SWEEP - 100 : m.t, 0.2], [(m.t === SWEEP ? SWEEP - 100 : m.t) + 420, 1, "back"]], o: [[m.t === SWEEP ? SWEEP - 100 : m.t, 0.0], [(m.t === SWEEP ? SWEEP - 100 : m.t) + 120, 1, "linear"]] });
  });
  const timeOf = (k: string) => (MARKS.find((m) => m.id === k)?.t ?? 0);
  LANES.forEach((ln, li) => {
    ln.events.forEach((e) => {
      const frac = e.k === "reply" ? Math.min(1, (e as { t: number }).t / SWEEP) : (MARKS.find((m) => m.id === e.k)?.frac ?? 0);
      const t = e.k === "reply" ? (e as { t: number }).t : timeOf(e.k);
      const at = Math.max(0, t + (e.k === "inv" ? 80 : 0));
      sc[`l${ln.id}_${e.k}`] = actor({ x: [[0, laneXOf(L, frac)]], y: [[0, L.laneY(li)]], s: [[at, 0.2], [at + 420, 1, "back"]], o: [[at, 0], [at + 120, 1, "linear"]] });
    });
  });
  GUARANTEES.forEach((g) => { sc[g.id] = { o: [[0, 0.12], [g.t, 0.12], [g.t + 380, 1, "linear"]] }; });
  sc.stop = { o: [[SWEEP, 0], [SWEEP + 400, 1, "linear"]] };
  sc.end = { o: [[DURATION - 10, 1]] };
  return sc;
}
