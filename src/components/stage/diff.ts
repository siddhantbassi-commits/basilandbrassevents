import type { RunView } from "@/lib/types";

export interface ViewDiff {
  /** Became ATTENDING and were not waiting in the wings before. */
  joined: string[];
  /** Were WAITLISTED and are now ATTENDING: they arc in from the wings. */
  promoted: string[];
  /** Were ATTENDING and are not any more. */
  left: string[];
  /** The run just closed. */
  closed: boolean;
  headcountDelta: number;
}

export const EMPTY_DIFF: ViewDiff = { joined: [], promoted: [], left: [], closed: false, headcountDelta: 0 };

export function diffViews(prev: RunView | null | undefined, next: RunView): ViewDiff {
  if (!prev) return EMPTY_DIFF;
  const before = new Map(prev.outcome.rows.map((r) => [r.guestId, r.status] as const));
  const joined: string[] = [];
  const promoted: string[] = [];
  const left: string[] = [];
  for (const r of next.outcome.rows) {
    const was = before.get(r.guestId);
    if (r.status === "ATTENDING" && was !== "ATTENDING") (was === "WAITLISTED" ? promoted : joined).push(r.guestId);
    else if (r.status !== "ATTENDING" && was === "ATTENDING") left.push(r.guestId);
  }
  return {
    joined,
    promoted,
    left,
    closed: prev.run.phase !== "CLOSED" && next.run.phase === "CLOSED",
    headcountDelta: next.outcome.totalHeadcount - prev.outcome.totalHeadcount,
  };
}

export function isEmptyDiff(d: ViewDiff): boolean {
  return d.joined.length === 0 && d.promoted.length === 0 && d.left.length === 0 && !d.closed;
}
