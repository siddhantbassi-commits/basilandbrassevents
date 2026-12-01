import type { GuestRow, RunPhase, RunView } from "@/lib/types";

export const BASE_NOW = 1_800_000_000_000;
export const RUN_A = "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11";

export function gRow(guestId: string, over: Partial<GuestRow> = {}): GuestRow {
  return {
    guestId, name: `Guest ${guestId}`, email: `${guestId.toLowerCase()}@example.com`, vip: false, status: "NO_REPLY", seats: 0, requestedSeats: 1,
    phase: "AWAITING", reason: "No reply yet", silentVip: false, dietary: [], decidedAt: null, plusOneUnknown: false, bounced: false, ...over,
  };
}

export function makeView(o: {
  rows: GuestRow[]; runId?: string; phase?: RunPhase; closesInMs?: number; closedAgoMs?: number; capacity?: number; guests?: number;
  clockSpeed?: number; unmatchedReplies?: number; eventName?: string;
}): RunView {
  const phase = o.phase ?? "OPEN";
  const closesAt = phase === "CLOSED" ? BASE_NOW - (o.closedAgoMs ?? 0) : BASE_NOW + (o.closesInMs ?? 6 * 3_600_000);
  const capacity = o.capacity ?? 50;
  const seated = o.rows.reduce((n, r) => n + r.seats, 0);
  return {
    run: {
      runId: o.runId ?? RUN_A, shortCode: "abc123", eventId: "EV-01", eventName: o.eventName ?? "Autumn Gala", capacity, hostEmail: "host@example.com",
      reminderGapMs: 60_000, windowMs: 600_000, startedAt: BASE_NOW - 3_600_000, closesAt, mailMode: "sandbox", clockSpeed: o.clockSpeed ?? 1,
      phase, closedAt: phase === "CLOSED" ? closesAt : null,
    },
    now: BASE_NOW,
    outcome: { rows: o.rows, capacity, totalHeadcount: seated, seatsFree: capacity - seated, dietary: [], waitlist: [], projectedMin: seated, projectedMax: seated, silentVips: o.rows.filter((r) => r.silentVip).map((r) => r.guestId) },
    final: null, warnings: [],
    counts: { guests: o.guests ?? o.rows.length, emailsSent: 0, remindersSent: 0, clarificationsSent: 0, repliesReceived: 0, bounced: 0, unmatchedReplies: o.unmatchedReplies ?? 0 },
    nextDueAt: closesAt, open: phase === "OPEN",
  };
}
