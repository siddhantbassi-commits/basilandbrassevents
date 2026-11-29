import type { GuestRow, MessageRecord, RunConfig } from "@/lib/types";

export function row(over: Partial<GuestRow> & { guestId: string }): GuestRow {
  return {
    name: over.guestId, email: `${over.guestId}@example.com`, vip: false, status: "ATTENDING", seats: 1, requestedSeats: 1, phase: "COMING",
    reason: "Replied yes", silentVip: false, dietary: [], decidedAt: 1000, plusOneUnknown: false, bounced: false, ...over,
  };
}

export const run: Pick<RunConfig, "startedAt" | "closesAt" | "reminderGapMs" | "clockSpeed"> = { startedAt: 1_000_000, closesAt: 1_000_000 + 45 * 60_000, reminderGapMs: 15 * 60_000, clockSpeed: 1 };

export function msg(over: Partial<MessageRecord> & { id: string }): MessageRecord {
  return { runId: "r", guestId: "G001", direction: "OUT", kind: "INITIAL", seq: 0, to: "a@example.com", from: "b@example.com", subject: "[EV-01] hi", body: "hi", status: "sandboxed", at: 1_000_000, ...over };
}
