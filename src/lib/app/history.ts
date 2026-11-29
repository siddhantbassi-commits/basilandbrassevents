/**
 * Pure helpers: the demo clock and the translation of stored history into the engine's GuestEvent lists.
 * Stored times are real; the engine works in the run's own (virtual, under the demo clock) time. Conversion happens here.
 */
import type { GuestEvent, OutboundGuestKind, RunConfig } from "../types";
import type { GuestDb, StoredMessage, StoredOverride, StoredReading } from "../db/store";

type Clocked = Pick<RunConfig, "startedAt" | "clockSpeed">;

/** Real time to the run's time. Identity unless the demo clock is on. */
export function toVirtual(run: Clocked, realMs: number): number {
  return run.clockSpeed > 1 ? Math.round(run.startedAt + (realMs - run.startedAt) * run.clockSpeed) : realMs;
}

/** The run's time back to real time. */
export function toReal(run: Clocked, virtualMs: number): number {
  return run.clockSpeed > 1 ? Math.round(run.startedAt + (virtualMs - run.startedAt) / run.clockSpeed) : virtualMs;
}

const RANK: Record<GuestEvent["type"], number> = { SENT: 0, REPLY: 1, BOUNCE: 2, HOST_OVERRIDE: 3 };
const SENT_KINDS = new Set<string>(["INITIAL", "REMINDER", "CLARIFY"]);

export interface HistoryInput {
  sent: StoredMessage[];
  readings: StoredReading[];
  overrides: StoredOverride[];
}

/** One ordered (oldest first) event list per guest. `until` (run time) drops anything later, used to freeze at close. */
export function buildGuestEvents(run: Clocked, guests: GuestDb[], h: HistoryInput, until?: number): Record<string, GuestEvent[]> {
  const out: Record<string, GuestEvent[]> = {};
  for (const g of guests) out[g.guestId] = [];
  const keep = (at: number): boolean => until === undefined || at <= until;

  for (const m of h.sent) {
    if (!m.guestId || !out[m.guestId] || !SENT_KINDS.has(m.kind)) continue;
    const at = toVirtual(run, m.sentAt ?? m.createdAt);
    if (keep(at)) out[m.guestId]!.push({ type: "SENT", kind: m.kind as OutboundGuestKind, seq: m.seq, at });
  }
  for (const r of h.readings) {
    const list = out[r.guestId];
    const at = toVirtual(run, r.at);
    if (list && keep(at)) list.push({ type: "REPLY", at, messageId: r.messageId ?? r.id, reading: r.reading });
  }
  for (const g of guests) {
    if (g.bouncedAt === null) continue;
    const at = toVirtual(run, g.bouncedAt);
    if (keep(at)) out[g.guestId]!.push({ type: "BOUNCE", at });
  }
  for (const o of h.overrides) {
    const list = out[o.guestId];
    const at = toVirtual(run, o.at);
    if (list && keep(at)) list.push({ type: "HOST_OVERRIDE", at, seats: o.seats, reason: o.reason });
  }
  for (const list of Object.values(out)) {
    const indexed = list.map((e, i) => ({ e, i }));
    indexed.sort((a, b) => a.e.at - b.e.at || RANK[a.e.type] - RANK[b.e.type] || a.i - b.i);
    list.splice(0, list.length, ...indexed.map((x) => x.e));
  }
  return out;
}
