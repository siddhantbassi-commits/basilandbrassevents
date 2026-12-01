/** Pure season-analytics maths for the Insights page. Every number comes from real runs; empty input gives empty output. */
import type { MessageRecord, RunConfig, RunView } from "@/lib/types";
import { toRunTime } from "./fmt";

export const WRONG_ONE_IN = 3;
export const COST_LOW = 40_000;
export const COST_HIGH = 60_000;

export interface Funnel { invited: number; answered: number; coming: number; seated: number; declined: number; silent: number; waitlisted: number }

const ANSWERED = new Set(["COMING", "DECLINED", "OPTED_OUT", "UNCLEAR_FINAL", "CLARIFYING"]);

export function funnelOf(views: Pick<RunView, "outcome">[]): Funnel {
  const f: Funnel = { invited: 0, answered: 0, coming: 0, seated: 0, declined: 0, silent: 0, waitlisted: 0 };
  for (const v of views) {
    for (const r of v.outcome.rows) {
      f.invited += 1;
      if (ANSWERED.has(r.phase)) f.answered += 1;
      else f.silent += 1;
      if (r.phase === "COMING") f.coming += 1;
      if (r.status === "ATTENDING") f.seated += 1;
      if (r.status === "WAITLISTED") f.waitlisted += 1;
      if (r.status === "DECLINED") f.declined += 1;
    }
  }
  return f;
}

/** Replies bucketed by how far through the RSVP window they arrived (0 to 1), `buckets` equal slices. */
export function replyHistogram(items: { run: Pick<RunConfig, "startedAt" | "closesAt" | "clockSpeed">; messages: MessageRecord[] }[], buckets = 10): number[] {
  const out = new Array<number>(buckets).fill(0);
  for (const { run, messages } of items) {
    const span = Math.max(1, run.closesAt - run.startedAt);
    for (const m of messages) {
      if (m.direction !== "IN" || m.kind !== "REPLY" || m.status !== "received") continue;
      const frac = (toRunTime(run, m.at) - run.startedAt) / span;
      if (frac < 0 || frac >= 1) continue; // late replies are not part of the window
      out[Math.min(buckets - 1, Math.floor(frac * buckets))]! += 1;
    }
  }
  return out;
}

export interface ReminderDraw { afterInitial: number; afterReminder1: number; afterReminder2: number; afterClarify: number }

/** For each reply, which email of ours was the latest one that guest had received. */
export function reminderDraw(items: { messages: MessageRecord[] }[]): ReminderDraw {
  const out: ReminderDraw = { afterInitial: 0, afterReminder1: 0, afterReminder2: 0, afterClarify: 0 };
  for (const { messages } of items) {
    const byGuest = new Map<string, MessageRecord[]>();
    for (const m of messages) if (m.guestId) byGuest.set(m.guestId, [...(byGuest.get(m.guestId) ?? []), m]);
    for (const list of byGuest.values()) {
      list.sort((a, b) => a.at - b.at || a.seq - b.seq);
      let last: "INITIAL" | "R1" | "R2" | "CLARIFY" | null = null;
      for (const m of list) {
        if (m.direction === "OUT") {
          if (m.kind === "INITIAL") last = "INITIAL";
          else if (m.kind === "REMINDER") last = m.seq >= 2 ? "R2" : "R1";
          else if (m.kind === "CLARIFY") last = "CLARIFY";
        } else if (m.kind === "REPLY" && m.status === "received" && last) {
          if (last === "INITIAL") out.afterInitial++;
          else if (last === "R1") out.afterReminder1++;
          else if (last === "R2") out.afterReminder2++;
          else out.afterClarify++;
        }
      }
    }
  }
  return out;
}

export function dietaryMix(views: Pick<RunView, "outcome">[]): { label: string; count: number }[] {
  const m = new Map<string, number>();
  for (const v of views) for (const d of v.outcome.dietary) m.set(d.label, (m.get(d.label) ?? 0) + d.count);
  return [...m.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export interface MoneySaved {
  events: number;
  expectedWrong: number;
  low: number;
  high: number;
}

/** The brief's own figures: about one headcount in three comes out wrong, each costing Rs 40,000 to Rs 60,000. */
export function moneySaved(closedEvents: number): MoneySaved {
  const events = Math.max(0, Math.floor(closedEvents));
  const expectedWrong = events / WRONG_ONE_IN;
  return { events, expectedWrong, low: Math.round(expectedWrong * COST_LOW), high: Math.round(expectedWrong * COST_HIGH) };
}

export const rupees = (n: number): string => `₹${Math.round(n).toLocaleString("en-IN")}`;

/**
 * Largest-remainder rounding: split `cells` among the counts so the parts always add up to exactly `cells`
 * (or to nothing when the counts are all zero). Used for the waffle of chairs and the dietary ring of dots.
 */
export function apportion(counts: number[], cells: number): number[] {
  const total = counts.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0 || cells <= 0) return counts.map(() => 0);
  const exact = counts.map((c) => (Math.max(0, c) / total) * cells);
  const base = exact.map(Math.floor);
  let left = cells - base.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const o of order) { if (left <= 0) break; base[o.i]! += 1; left -= 1; }
  return base;
}

/** The hour of day (0 to 23) in Indian time for a timestamp in milliseconds. */
export function hourIst(ms: number): number {
  return new Date(ms + 5.5 * 3600_000).getUTCHours();
}

/** Replies received, by hour of day in Indian time (real timestamps). Only real, matched replies count. */
export function replyHours(messages: MessageRecord[]): number[] {
  const out = new Array<number>(24).fill(0);
  for (const m of messages) if (m.direction === "IN" && m.kind === "REPLY" && m.status === "received") out[hourIst(m.at)]! += 1;
  return out;
}
