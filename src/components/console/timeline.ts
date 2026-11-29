/** Pure maths for the Run of Show: time to x position, markers, and swim-lane events. */
import type { GuestRow, MessageRecord, RunConfig } from "@/lib/types";
import { toRunTime } from "./fmt";

export interface Scale { x: (t: number) => number; t0: number; t1: number; width: number }

export function makeScale(t0: number, t1: number, left: number, right: number): Scale {
  const span = Math.max(1, t1 - t0);
  const width = Math.max(1, right - left);
  return { t0, t1, width, x: (t) => left + Math.min(1, Math.max(0, (t - t0) / span)) * width };
}

export interface Marker { key: string; label: string; at: number; kind: "first" | "reminder" | "close" }

/** First email, reminder slots (only those before close, A7) and the close. */
export function markersFor(run: Pick<RunConfig, "startedAt" | "closesAt" | "reminderGapMs">): Marker[] {
  const m: Marker[] = [{ key: "first", label: "First email", at: run.startedAt, kind: "first" }];
  for (const k of [1, 2]) {
    const at = run.startedAt + k * run.reminderGapMs;
    if (run.reminderGapMs > 0 && at < run.closesAt) m.push({ key: `r${k}`, label: `Reminder ${k}`, at, kind: "reminder" });
  }
  m.push({ key: "close", label: "Window closes", at: run.closesAt, kind: "close" });
  return m;
}

/** Position of "now" as a clamped fraction of the window (view.now is already the run's own clock). */
export function nowFraction(run: Pick<RunConfig, "startedAt" | "closesAt">, now: number): number {
  return Math.min(1, Math.max(0, (now - run.startedAt) / Math.max(1, run.closesAt - run.startedAt)));
}

/** Real seconds until the window closes, given the run's clock speed. */
export function realSecondsLeft(run: Pick<RunConfig, "closesAt" | "clockSpeed">, now: number): number {
  return Math.max(0, (run.closesAt - now) / Math.max(1, run.clockSpeed) / 1000);
}

export interface LaneEvent { at: number; dir: "OUT" | "IN"; kind: MessageRecord["kind"]; id: string; late: boolean }
export interface Lane { guestId: string; name: string; vip: boolean; status: GuestRow["status"]; events: LaneEvent[] }

const GUEST_OUT = new Set(["INITIAL", "REMINDER", "CLARIFY", "CONFIRMED", "WAITLISTED_NOTICE"]);

export function buildLanes(run: Pick<RunConfig, "startedAt" | "clockSpeed" | "closesAt">, rows: GuestRow[], messages: MessageRecord[]): Lane[] {
  const byGuest = new Map<string, LaneEvent[]>();
  for (const m of messages) {
    if (!m.guestId) continue;
    if (m.direction === "OUT" && !GUEST_OUT.has(m.kind)) continue;
    if (m.direction === "OUT" && (m.status === "queued" || m.status === "failed")) continue;
    const at = toRunTime(run, m.at);
    const list = byGuest.get(m.guestId) ?? [];
    list.push({ at, dir: m.direction, kind: m.kind, id: m.id, late: m.direction === "IN" && at >= run.closesAt });
    byGuest.set(m.guestId, list);
  }
  return rows.map((r) => ({ guestId: r.guestId, name: r.name, vip: r.vip, status: r.status, events: (byGuest.get(r.guestId) ?? []).sort((a, b) => a.at - b.at) }));
}

/** Order lanes: VIPs and the most active first would hide the quiet ones, so keep roster order but allow a filter. */
export function activeLanes(lanes: Lane[]): Lane[] {
  return lanes.filter((l) => l.events.some((e) => e.dir === "IN"));
}
