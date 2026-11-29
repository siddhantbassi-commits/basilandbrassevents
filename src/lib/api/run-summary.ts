import type { RunView } from "@/lib/types";

/** Real seconds until the window closes. `now` and `closesAt` are in the run's (possibly virtual) time. */
export function secondsRemaining(closesAt: number, now: number, clockSpeed: number): number {
  const speed = Number.isFinite(clockSpeed) && clockSpeed > 0 ? clockSpeed : 1;
  return Math.max(0, Math.ceil((closesAt - now) / 1000 / speed));
}

/** The flat block a script can read without knowing the RunView shape. */
export function flatSummary(view: RunView) {
  const rows = view.outcome.rows;
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const phase = view.run.phase;
  return {
    runId: view.run.runId,
    eventId: view.run.eventId,
    eventName: view.run.eventName,
    status: phase,
    phase,
    open: view.open,
    closed: phase === "CLOSED",
    mailMode: view.run.mailMode,
    clockSpeed: view.run.clockSpeed,
    headcount: view.outcome.totalHeadcount,
    capacity: view.outcome.capacity,
    seatsFree: view.outcome.seatsFree,
    projectedMin: view.outcome.projectedMin,
    projectedMax: view.outcome.projectedMax,
    guestCount: view.counts.guests,
    attending: count("ATTENDING"),
    declined: count("DECLINED"),
    waitlisted: count("WAITLISTED"),
    noReply: count("NO_REPLY"),
    silentVips: view.outcome.silentVips,
    dietary: Object.fromEntries(view.outcome.dietary.map((d) => [d.label, d.count])),
    startedAt: view.run.startedAt,
    closesAt: view.run.closesAt,
    now: view.now,
    secondsRemaining: phase === "OPEN" || phase === "CLOSING" ? secondsRemaining(view.run.closesAt, view.now, view.run.clockSpeed) : 0,
    guests: rows.map((r) => ({ guestId: r.guestId, name: r.name, status: r.status, seats: r.seats, vip: r.vip })),
  };
}
