import type { FinalOutcome, GuestRow, MessageRecord, Outcome, RunView } from "@/lib/types";

export const BASE = "http://localhost:3000";
export const RUN_ID = "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11";
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** A few bytes that start like a zip. The service is mocked, so nothing parses them. */
export const FAKE_XLSX = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]);

export function ctx(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

export function post(path: string, init: { body?: BodyInit | null; type?: string; headers?: Record<string, string> } = {}): Request {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.type) headers["content-type"] = init.type;
  return new Request(`${BASE}${path}`, { method: "POST", headers, body: init.body ?? null });
}

export function get(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`${BASE}${path}`, { method: "GET", headers });
}

export function multipartWith(field: string, bytes: Uint8Array, filename = "roster.xlsx", extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  for (const [k, v] of Object.entries(extra)) form.append(k, v);
  form.append(field, new File([bytes as BlobPart], filename, { type: XLSX_TYPE }));
  return form;
}

export async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

export function row(guestId: string, status: GuestRow["status"], seats: number, extra: Partial<GuestRow> = {}): GuestRow {
  return {
    guestId, name: `Guest ${guestId}`, email: `${guestId.toLowerCase()}@example.com`, vip: false, status, seats, requestedSeats: seats,
    phase: status === "ATTENDING" ? "COMING" : status === "DECLINED" ? "DECLINED" : "AWAITING", reason: "test", silentVip: false, dietary: [],
    decidedAt: null, plusOneUnknown: false, bounced: false, ...extra,
  };
}

export function outcome(rows: GuestRow[], capacity = 10): Outcome {
  const total = rows.reduce((n, r) => n + r.seats, 0);
  return { rows, capacity, totalHeadcount: total, seatsFree: capacity - total, dietary: [{ label: "vegan", count: 1 }], waitlist: [], projectedMin: total, projectedMax: total, silentVips: [] };
}

export const FINAL_BODY = [
  "G001 | ATTENDING | 2",
  "G002 | DECLINED | 0",
  "G003 | WAITLISTED | 0",
  "G004 | NO_REPLY | 0",
  "",
  "Total headcount: 2",
  "",
  "Dietary requirements:",
  "vegan: 1",
  "vegetarian: 1",
  "",
].join("\n");

export function view(over: { phase?: "OPEN" | "CLOSED" | "CANCELLED"; now?: number; final?: FinalOutcome | null; clockSpeed?: number } = {}): RunView {
  const rows = [row("G001", "ATTENDING", 2), row("G002", "DECLINED", 0), row("G003", "WAITLISTED", 0), row("G004", "NO_REPLY", 0)];
  const phase = over.phase ?? "OPEN";
  const o = outcome(rows);
  return {
    run: {
      runId: RUN_ID, shortCode: "abc123", eventId: "EV-01", eventName: "Autumn Gala", capacity: 10, hostEmail: "host@example.com",
      reminderGapMs: 60_000, windowMs: 600_000, startedAt: 1_000_000, closesAt: 1_600_000, mailMode: "sandbox", clockSpeed: over.clockSpeed ?? 1,
      phase, closedAt: phase === "CLOSED" ? 1_600_000 : null,
    },
    now: over.now ?? 1_300_000,
    outcome: o,
    final: over.final ?? null,
    warnings: [],
    counts: { guests: 4, emailsSent: 4, remindersSent: 0, clarificationsSent: 0, repliesReceived: 2, bounced: 0, unmatchedReplies: 0 },
    nextDueAt: 1_600_000,
    open: phase === "OPEN",
  };
}

export function finalOutcome(): FinalOutcome {
  const v = view({ phase: "CLOSED" });
  return {
    ...v.outcome,
    finalEmail: { subject: "[EV-01] Final headcount", body: FINAL_BODY },
    escalations: [{ guestId: "G004", subject: "[EV-01] ESCALATION [G004]", body: "VIP G004 did not reply." }],
    guestNotices: [{ guestId: "G001", kind: "CONFIRMED" }],
  };
}

export function message(over: Partial<MessageRecord> = {}): MessageRecord {
  return { id: "m1", runId: RUN_ID, guestId: "G001", direction: "OUT", kind: "INITIAL", seq: 0, to: "g001@example.com", from: "rsvp@example.com", subject: "[EV-01] Are you coming?", body: "Hi", status: "sandboxed", at: 1_000_000, ...over };
}
