/**
 * The store: every SQL statement of the application lives in this one module. The service and the mail layer call
 * these functions and never write SQL themselves. Times are epoch milliseconds on the way in and out; the database
 * holds timestamptz and the conversion happens here, at the edge.
 *
 * Exactly-once pieces that live here:
 *  - queueMessage: the unique key (run, guest, kind, seq) makes a duplicate a no-op; the do-not-contact and recipient
 *    triggers make a forbidden message a "skipped", never a crash.
 *  - claimMessage: a per-message claim, so two workers can never send the same queued message.
 *  - claimRunLease: one worker per run at a time; a lease that expires is recovered by the next tick.
 *  - storeInbound: one stored copy per provider message id.
 */
import type {
  DietaryItem, EventDetails, FinalOutcome, Intent, Issue, MailMode, MessageKind, MessageRecord, MessageStatus, Reading, RosterGuest, RunConfig, RunPhase,
} from "../types";
import { normaliseEmail } from "../addresses";
import { sanitizeDetails } from "../engine/event-details";
import { isRaisedException, isUniqueViolation, type Db, type Queryable, type Row } from "./port";

export const MAX_SEND_ATTEMPTS = 5;
/** attempts value that marks a message as permanently failed or cancelled (never retried). */
export const TERMINAL_ATTEMPTS = 99;

// ---------------------------------------------------------------- row helpers

const iso = (ms: number): string => new Date(ms).toISOString();

function ms(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}
const msReq = (v: unknown): number => ms(v) ?? 0;
const num = (v: unknown, fallback = 0): number => {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  return fallback;
};
const text = (v: unknown): string => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const textOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const json = (v: unknown): string => JSON.stringify(v ?? null);

// ---------------------------------------------------------------- record types

export interface RunRecord extends RunConfig {
  phase: RunPhase;
  closedAt: number | null;
  warnings: Issue[];
  /** The frozen FinalOutcome, stored when closing starts. */
  outcome: FinalOutcome | null;
  leaseUntil: number | null;
  leaseOwner: string | null;
  source: string | null;
  createdAt: number;
}

export interface GuestDb extends RosterGuest {
  idx: number;
  doNotContact: boolean;
  bouncedAt: number | null;
}

export interface StoredMessage extends Omit<MessageRecord, "runId" | "html"> {
  runId: string | null;
  html: string | null;
  providerMessageId: string | null;
  inReplyTo: string | null;
  attempts: number;
  claimedUntil: number | null;
  processedAt: number | null;
  late: boolean;
  scheduledAt: number;
  createdAt: number;
  sentAt: number | null;
}

export interface StoredReading {
  id: string;
  runId: string;
  guestId: string;
  messageId: string | null;
  at: number;
  reading: Reading;
}

export interface StoredOverride { guestId: string; seats: number; reason: string; at: number }

export interface AuditInput {
  runId: string | null;
  guestId?: string | null;
  actor: "system" | "host" | "gemini" | "rules" | "api" | "cron";
  action: string;
  reason?: string;
  detail?: Record<string, unknown>;
  at?: number;
}

export interface AuditRecord { id: number; runId: string | null; guestId: string | null; at: number; actor: string; action: string; reason: string | null; detail: Record<string, unknown> }

export interface NewRun {
  shortCode?: string;
  eventId: string;
  eventName: string;
  capacity: number;
  hostEmail: string;
  reminderGapMinutes: number;
  rsvpWindowMinutes: number;
  startedAt: number;
  closesAt: number;
  mailMode: MailMode;
  clockSpeed: number;
  source?: string;
  clientKey?: string;
  warnings: Issue[];
  guests: RosterGuest[];
  /** Optional when and where (from the Event sheet). */
  details?: EventDetails;
}

export interface QueueInput {
  runId: string | null;
  guestId: string | null;
  kind: MessageKind;
  seq: number;
  to: string;
  from: string;
  subject: string;
  body: string;
  html?: string | null;
  providerMessageId: string;
  at: number;
}

export type QueueResult =
  | { status: "queued"; id: string }
  | { status: "skipped"; reason: "duplicate" | "do_not_contact" | "recipient_not_allowed" };

export interface InboundInput {
  runId: string | null;
  guestId: string | null;
  kind: "REPLY" | "BOUNCE";
  to: string;
  from: string;
  subject: string;
  body: string;
  status: "received" | "ignored";
  providerMessageId: string | null;
  inReplyTo: string | null;
  at: number;
  /** Already dealt with (auto-reply, bounce, unmatched, late): nothing more to do. */
  processed: boolean;
  late: boolean;
}

/** Event-night check-in: the outcome of setting a party's arrived count. */
export type SetArrivedResult =
  | { ok: true; guestId: string; name: string; before: number; after: number; seats: number; changed: boolean; totalArrived: number; totalExpected: number }
  | { ok: false; code: "RUN_NOT_FOUND" | "GUEST_NOT_FOUND" | "NOT_CLOSED" | "NOT_ATTENDING" | "BAD_COUNT"; phase?: RunPhase; seats?: number; status?: string; name?: string };

export interface RunCounts {
  emailsSent: number;
  remindersSent: number;
  clarificationsSent: number;
  repliesReceived: number;
  unmatchedReplies: number;
  bounced: number;
}

// ---------------------------------------------------------------- mappers

/** The optional event details columns of a run row, or undefined when all are null (an event without them). */
function detailsOfRow(r: Row): EventDetails | undefined {
  const start = ms(r.event_start);
  return sanitizeDetails({
    ...(start !== null ? { startMs: start, dateOnly: r.event_date_only === true } : {}),
    durationMinutes: r.event_duration_minutes === null || r.event_duration_minutes === undefined ? undefined : num(r.event_duration_minutes),
    venueName: textOrNull(r.venue_name) ?? undefined,
    venueAddress: textOrNull(r.venue_address) ?? undefined,
    dressCode: textOrNull(r.dress_code) ?? undefined,
    notes: textOrNull(r.event_notes) ?? undefined,
  });
}

function toRun(r: Row): RunRecord {
  const details = detailsOfRow(r);
  return {
    runId: text(r.id),
    shortCode: text(r.short_code),
    eventId: text(r.event_id),
    eventName: text(r.event_name),
    capacity: num(r.venue_capacity),
    hostEmail: text(r.host_email),
    reminderGapMs: num(r.reminder_gap_minutes) * 60_000,
    windowMs: num(r.rsvp_window_minutes) * 60_000,
    startedAt: msReq(r.started_at),
    closesAt: msReq(r.closes_at),
    mailMode: r.mail_mode === "sandbox" ? "sandbox" : "live",
    clockSpeed: num(r.clock_speed, 1),
    ...(details ? { details } : {}),
    phase: text(r.phase) as RunPhase,
    closedAt: ms(r.closed_at),
    warnings: Array.isArray(r.warnings) ? (r.warnings as Issue[]) : [],
    outcome: r.outcome && typeof r.outcome === "object" ? (r.outcome as FinalOutcome) : null,
    leaseUntil: ms(r.lease_until),
    leaseOwner: textOrNull(r.lease_owner),
    source: textOrNull(r.source),
    createdAt: msReq(r.created_at),
  };
}

function toGuest(r: Row): GuestDb {
  return {
    guestId: text(r.guest_id),
    idx: num(r.idx),
    name: text(r.name),
    email: text(r.email),
    vip: r.vip === true,
    doNotContact: r.do_not_contact === true,
    bouncedAt: ms(r.bounced_at),
  };
}

function toMessage(r: Row): StoredMessage {
  const createdAt = msReq(r.created_at);
  const sentAt = ms(r.sent_at);
  const direction = r.direction === "IN" ? "IN" : "OUT";
  return {
    id: text(r.id),
    runId: textOrNull(r.run_id),
    guestId: textOrNull(r.guest_id),
    direction,
    kind: text(r.kind) as MessageKind,
    seq: num(r.seq),
    to: text(r.to_addr),
    from: text(r.from_addr),
    subject: text(r.subject),
    body: text(r.body),
    html: textOrNull(r.html),
    status: text(r.status) as MessageStatus,
    at: direction === "OUT" ? sentAt ?? createdAt : createdAt,
    ...(r.error ? { error: text(r.error) } : {}),
    providerMessageId: textOrNull(r.provider_message_id),
    inReplyTo: textOrNull(r.in_reply_to),
    attempts: num(r.attempts),
    claimedUntil: ms(r.claimed_until),
    processedAt: ms(r.processed_at),
    late: r.late === true,
    scheduledAt: msReq(r.scheduled_at),
    createdAt,
    sentAt,
  };
}

export function toMessageRecord(m: StoredMessage, withHtml = false): MessageRecord {
  return {
    ...(withHtml && m.html ? { html: m.html } : {}),
    id: m.id, runId: m.runId ?? "", guestId: m.guestId, direction: m.direction, kind: m.kind, seq: m.seq, to: m.to, from: m.from,
    subject: m.subject, body: m.body, status: m.status, at: m.at, ...(m.error ? { error: m.error } : {}),
  };
}

function toReading(r: Row): StoredReading {
  const dietary = Array.isArray(r.dietary) ? (r.dietary as DietaryItem[]) : [];
  const reading: Reading = {
    intent: text(r.intent) as Intent,
    extraSeats: r.extra_seats === null || r.extra_seats === undefined ? null : num(r.extra_seats),
    extraSeatsAmbiguous: r.extra_seats_ambiguous === true,
    dietary,
    confidence: num(r.confidence),
    source: text(r.source) as Reading["source"],
    rationale: text(r.rationale),
    ...(r.model ? { model: text(r.model) } : {}),
  };
  return { id: text(r.id), runId: text(r.run_id), guestId: text(r.guest_id), messageId: textOrNull(r.message_id), at: msReq(r.at), reading };
}

const randomShortCode = (): string => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID_RE.test(s);

// ---------------------------------------------------------------- the store

export function createStore(db: Db) {
  async function addAudit(q: Queryable, rows: AuditInput[]): Promise<void> {
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      const params: unknown[] = [];
      const values = chunk.map((r) => {
        const base = params.length;
        params.push(r.runId, r.guestId ?? null, iso(r.at ?? Date.now()), r.actor, r.action, r.reason ?? null, json(r.detail ?? {}));
        return `($${base + 1}, $${base + 2}, $${base + 3}::timestamptz, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}::jsonb)`;
      });
      await q.query(`insert into audit (run_id, guest_id, at, actor, action, reason, detail) values ${values.join(", ")}`, params);
    }
  }

  const store = {
    db,

    // ------------------------------------------------------------ health
    async ping(): Promise<boolean> {
      const r = await db.query<{ ok: number }>("select 1 as ok");
      return r[0]?.ok === 1;
    },

    // ------------------------------------------------------------ runs
    /** Creates the run and all its guests in one transaction. Retries on the (very unlikely) short code clash. */
    async createRun(n: NewRun): Promise<RunRecord> {
      let lastError: unknown;
      const details = sanitizeDetails(n.details);
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const code = attempt === 0 && n.shortCode ? n.shortCode : randomShortCode();
        try {
          return await db.tx(async (q) => {
            const rows = await q.query(
              `insert into runs (short_code, event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes,
                                 started_at, closes_at, mail_mode, clock_speed, source, client_key, warnings,
                                 event_start, event_date_only, event_duration_minutes, venue_name, venue_address, dress_code, event_notes)
               values ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9::timestamptz,$10,$11,$12,$13,$14::jsonb,$15::timestamptz,$16,$17,$18,$19,$20,$21) returning *`,
              [code, n.eventId, n.eventName, n.capacity, normaliseEmail(n.hostEmail), n.reminderGapMinutes, n.rsvpWindowMinutes, iso(n.startedAt), iso(n.closesAt),
                n.mailMode, n.clockSpeed, n.source ?? null, n.clientKey ?? null, json(n.warnings),
                details?.startMs !== undefined ? iso(details.startMs) : null, details?.startMs !== undefined ? details.dateOnly === true : null,
                details?.durationMinutes ?? null, details?.venueName ?? null, details?.venueAddress ?? null, details?.dressCode ?? null, details?.notes ?? null],
            );
            const run = toRun(rows[0] as Row);
            for (let i = 0; i < n.guests.length; i += 500) {
              const chunk = n.guests.slice(i, i + 500);
              await q.query(
                `insert into guests (run_id, idx, guest_id, name, email, vip)
                 select $1, * from unnest($2::int[], $3::text[], $4::text[], $5::text[], $6::boolean[])`,
                [run.runId, chunk.map((_, k) => i + k + 1), chunk.map((g) => g.guestId), chunk.map((g) => g.name), chunk.map((g) => normaliseEmail(g.email)), chunk.map((g) => g.vip)],
              );
            }
            return run;
          });
        } catch (e) {
          lastError = e;
          if (!isUniqueViolation(e)) throw e;
        }
      }
      throw lastError instanceof Error ? lastError : new Error("Could not allocate a unique short code");
    },

    async getRun(runId: string): Promise<RunRecord | null> {
      if (!isUuid(runId)) return null;
      const r = await db.query("select * from runs where id = $1", [runId]);
      return r[0] ? toRun(r[0] as Row) : null;
    },

    async getRunByShortCode(code: string): Promise<RunRecord | null> {
      const r = await db.query("select * from runs where short_code = $1", [code.toLowerCase()]);
      return r[0] ? toRun(r[0] as Row) : null;
    },

    async listRuns(limit = 50): Promise<RunRecord[]> {
      const r = await db.query("select * from runs order by started_at desc, id limit $1", [Math.max(1, Math.min(500, Math.trunc(limit)))]);
      return r.map((x) => toRun(x as Row));
    },

    async guestCounts(runIds: string[]): Promise<Record<string, number>> {
      if (runIds.length === 0) return {};
      const r = await db.query<{ run_id: string; c: number }>("select run_id, count(*)::int as c from guests where run_id = any($1::uuid[]) group by run_id", [runIds]);
      return Object.fromEntries(r.map((x) => [text(x.run_id), num(x.c)]));
    },

    async countActiveRuns(): Promise<number> {
      const r = await db.query<{ c: number }>("select count(*)::int as c from runs where phase in ('OPEN','CLOSING')");
      return num(r[0]?.c);
    },

    /** Runs a tick must look at: open or closing, or closed with outbound mail still waiting to be retried. */
    async listRunsNeedingWork(limit = 200): Promise<string[]> {
      const r = await db.query<{ id: string }>(
        `select id from runs where phase in ('OPEN','CLOSING')
            or (phase = 'CLOSED' and exists (select 1 from messages m where m.run_id = runs.id and m.direction = 'OUT'
                                              and m.status in ('queued','failed') and m.attempts < $1))
         order by started_at limit $2`,
        [MAX_SEND_ATTEMPTS, limit],
      );
      return r.map((x) => text(x.id));
    },

    /** One worker per run. Succeeds when nobody holds the lease, the lease has expired, or it is already ours (renewal). */
    async claimRunLease(runId: string, owner: string, nowMs: number, ttlMs: number): Promise<boolean> {
      const r = await db.query(
        `update runs set lease_until = $3::timestamptz, lease_owner = $2
          where id = $1 and (lease_until is null or lease_until < $4::timestamptz or lease_owner = $2) returning id`,
        [runId, owner, iso(nowMs + ttlMs), iso(nowMs)],
      );
      return r.length === 1;
    },

    async releaseRunLease(runId: string, owner: string): Promise<void> {
      await db.query("update runs set lease_until = null, lease_owner = null where id = $1 and lease_owner = $2", [runId, owner]);
    },

    /** OPEN -> CLOSING with the frozen outcome, atomically. Exactly one caller gets true. */
    async beginClosing(runId: string, final: FinalOutcome, auditRows: AuditInput[]): Promise<boolean> {
      return db.tx(async (q) => {
        const r = await q.query("update runs set phase = 'CLOSING', outcome = $2::jsonb where id = $1 and phase = 'OPEN' returning id", [runId, json(final)]);
        if (r.length !== 1) return false;
        await addAudit(q, auditRows);
        return true;
      });
    },

    /** CLOSING -> CLOSED. Idempotent. */
    async finishClosing(runId: string, nowMs: number): Promise<boolean> {
      const r = await db.query("update runs set phase = 'CLOSED', closed_at = $2::timestamptz where id = $1 and phase = 'CLOSING' returning id", [runId, iso(nowMs)]);
      return r.length === 1;
    },

    /** The host closes early: the window now ends at `closesAtMs` (kept strictly after the start). OPEN runs only. */
    async moveCloseTime(runId: string, closesAtMs: number): Promise<boolean> {
      const r = await db.query(
        "update runs set closes_at = least(closes_at, greatest($2::timestamptz, started_at + interval '1 millisecond')) where id = $1 and phase = 'OPEN' returning id",
        [runId, iso(closesAtMs)],
      );
      return r.length === 1;
    },

    async cancelRun(runId: string, nowMs: number): Promise<boolean> {
      return db.tx(async (q) => {
        const r = await q.query("update runs set phase = 'CANCELLED', closed_at = $2::timestamptz where id = $1 and phase = 'OPEN' returning id", [runId, iso(nowMs)]);
        if (r.length !== 1) return false;
        await q.query(
          `update messages set status = 'failed', error = 'Run was cancelled before this was sent', attempts = $2, claimed_until = null
            where run_id = $1 and direction = 'OUT' and status in ('queued','failed') and attempts < $2`,
          [runId, TERMINAL_ATTEMPTS],
        );
        return true;
      });
    },

    // ------------------------------------------------------------ guests
    async getGuests(runId: string): Promise<GuestDb[]> {
      const r = await db.query("select * from guests where run_id = $1 order by idx", [runId]);
      return r.map((x) => toGuest(x as Row));
    },

    async setDoNotContact(runId: string, guestId: string, value: boolean): Promise<boolean> {
      const r = await db.query("update guests set do_not_contact = $3 where run_id = $1 and guest_id = $2 and do_not_contact <> $3 returning guest_id", [runId, guestId, value]);
      return r.length === 1;
    },

    async markBounced(runId: string, guestId: string, atMs: number): Promise<boolean> {
      const r = await db.query("update guests set bounced_at = $3::timestamptz where run_id = $1 and guest_id = $2 and bounced_at is null returning guest_id", [runId, guestId, iso(atMs)]);
      return r.length === 1;
    },

    // ------------------------------------------------------------ event-night check-in
    /**
     * Sets how many people of one party have arrived (an ABSOLUTE count, so concurrent taps are last-write-wins and can never
     * push the count past the seats or below zero). Allowed only for a guest whose frozen final status is ATTENDING, and only
     * once the run is CLOSED; the database trigger `guard_arrived` repeats both rules. An unchanged count writes nothing (idempotent).
     * A change is recorded in the audit log in the same transaction. This never queues a message: check-in sends no mail.
     */
    async setArrived(runId: string, guestId: string, arrived: number | "all", o: { atMs: number; reason?: string }): Promise<SetArrivedResult> {
      if (!isUuid(runId)) return { ok: false, code: "RUN_NOT_FOUND" };
      return db.tx(async (q) => {
        const g = await q.query("select name, arrived from guests where run_id = $1 and guest_id = $2 for update", [runId, guestId]);
        const r = await q.query("select phase, outcome from runs where id = $1", [runId]);
        if (r.length !== 1) return { ok: false, code: "RUN_NOT_FOUND" } as SetArrivedResult;
        const run = r[0] as Row;
        const phase = text(run.phase) as RunPhase;
        if (g.length !== 1) return { ok: false, code: "GUEST_NOT_FOUND", phase } as SetArrivedResult;
        const guest = g[0] as Row;
        const name = text(guest.name);
        const before = num(guest.arrived);
        const outcome = run.outcome && typeof run.outcome === "object" ? (run.outcome as FinalOutcome) : null;
        if (phase !== "CLOSED" || !outcome) return { ok: false, code: "NOT_CLOSED", phase, name } as SetArrivedResult;
        const row = outcome.rows.find((x) => x.guestId === guestId);
        if (!row || row.status !== "ATTENDING" || row.seats <= 0) return { ok: false, code: "NOT_ATTENDING", phase, name, status: row?.status } as SetArrivedResult;
        const seats = row.seats;
        const after = arrived === "all" ? seats : arrived;
        if (!Number.isInteger(after) || after < 0 || after > seats) return { ok: false, code: "BAD_COUNT", phase, seats, name } as SetArrivedResult;
        const changed = after !== before;
        if (changed) {
          await q.query("update guests set arrived = $3, arrived_at = $4::timestamptz where run_id = $1 and guest_id = $2", [runId, guestId, after, after > 0 ? iso(o.atMs) : null]);
          await addAudit(q, [{
            runId, guestId, actor: "host", action: "CHECKIN", reason: o.reason?.trim() ? o.reason.trim().slice(0, 300) : undefined, at: o.atMs,
            detail: { before, after, seats, name },
          }]);
        }
        const t = await q.query<{ c: number }>("select coalesce(sum(arrived), 0)::int as c from guests where run_id = $1", [runId]);
        return { ok: true, guestId, name, before, after, seats, changed, totalArrived: num(t[0]?.c), totalExpected: outcome.totalHeadcount } as SetArrivedResult;
      });
    },

    /** Guests with at least one person arrived: guestId to count, and the total number of people through the door. */
    async listArrived(runId: string): Promise<{ arrived: Record<string, number>; total: number }> {
      const r = await db.query("select guest_id, arrived from guests where run_id = $1 and arrived > 0 order by idx", [runId]);
      const arrived: Record<string, number> = {};
      let total = 0;
      for (const x of r) {
        const n = num((x as Row).arrived);
        arrived[text((x as Row).guest_id)] = n;
        total += n;
      }
      return { arrived, total };
    },

    /** Guests (with their run) whose address matches, among runs that are still open. For the sender-address fallback. */
    async findOpenGuestsByEmail(email: string): Promise<{ runId: string; guestId: string }[]> {
      const r = await db.query<{ run_id: string; guest_id: string }>(
        `select g.run_id, g.guest_id from guests g join runs r on r.id = g.run_id
          where lower(g.email) = $1 and r.phase in ('OPEN','CLOSING') order by r.started_at desc, g.idx`,
        [normaliseEmail(email)],
      );
      return r.map((x) => ({ runId: text(x.run_id), guestId: text(x.guest_id) }));
    },

    async findGuestsByEmailInRun(runId: string, email: string): Promise<GuestDb[]> {
      const r = await db.query("select * from guests where run_id = $1 and lower(email) = $2 order by idx", [runId, normaliseEmail(email)]);
      return r.map((x) => toGuest(x as Row));
    },

    // ------------------------------------------------------------ outbound messages
    /**
     * Queues one outbound message. A duplicate (same run, guest, kind, seq) and a message the database forbids (guest is
     * do-not-contact, recipient is not the host or a guest) both come back as "skipped": never an exception.
     */
    async queueMessage(m: QueueInput): Promise<QueueResult> {
      try {
        const r = await db.query<{ id: string }>(
          `insert into messages (run_id, guest_id, direction, kind, seq, to_addr, from_addr, subject, body, html, status, provider_message_id, scheduled_at, created_at)
           values ($1,$2,'OUT',$3,$4,$5,$6,$7,$8,$9,'queued',$10,$11::timestamptz,$11::timestamptz)
           on conflict (run_id, (coalesce(guest_id, '')), kind, seq) where direction = 'OUT' do nothing
           returning id`,
          [m.runId, m.guestId, m.kind, m.seq, normaliseEmail(m.to), m.from, m.subject, m.body, m.html ?? null, m.providerMessageId, iso(m.at)],
        );
        return r[0] ? { status: "queued", id: text(r[0].id) } : { status: "skipped", reason: "duplicate" };
      } catch (e) {
        if (isUniqueViolation(e)) return { status: "skipped", reason: "duplicate" };
        if (isRaisedException(e)) {
          const msg = e instanceof Error ? e.message : "";
          return { status: "skipped", reason: /do-not-contact/i.test(msg) ? "do_not_contact" : "recipient_not_allowed" };
        }
        throw e;
      }
    },

    /**
     * Queues many messages with one statement (a roster of hundreds must not cost hundreds of round trips). Same
     * guarantees as queueMessage. If the database refuses any row (a do-not-contact guest), it falls back to one by one.
     */
    async queueMessages(list: QueueInput[]): Promise<QueueResult[]> {
      if (list.length === 0) return [];
      const key = (m: QueueInput): string => `${m.guestId ?? ""}|${m.kind}|${m.seq}`;
      const unique = new Set(list.map((m) => `${m.runId}|${key(m)}`));
      if (list.length === 1 || unique.size !== list.length || list.some((m) => m.runId === null)) return Promise.all(list.map((m) => store.queueMessage(m)));
      try {
        const rows = await db.query<{ id: string; guest_id: string | null; kind: string; seq: number }>(
          `insert into messages (run_id, guest_id, direction, kind, seq, to_addr, from_addr, subject, body, html, status, provider_message_id, scheduled_at, created_at)
           select $1::uuid, u.guest_id, 'OUT', u.kind, u.seq, u.to_addr, $2, u.subject, u.body, u.html, 'queued', u.pid, $3::timestamptz, $3::timestamptz
             from unnest($4::text[], $5::text[], $6::int[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[]) as u(guest_id, kind, seq, to_addr, subject, body, html, pid)
           on conflict (run_id, (coalesce(guest_id, '')), kind, seq) where direction = 'OUT' do nothing
           returning id, guest_id, kind, seq`,
          [
            list[0]!.runId, list[0]!.from, iso(list[0]!.at),
            list.map((m) => m.guestId), list.map((m) => m.kind), list.map((m) => m.seq), list.map((m) => normaliseEmail(m.to)),
            list.map((m) => m.subject), list.map((m) => m.body), list.map((m) => m.html ?? null), list.map((m) => m.providerMessageId),
          ],
        );
        const made = new Map(rows.map((r) => [`${r.guest_id ?? ""}|${r.kind}|${num(r.seq)}`, text(r.id)]));
        return list.map((m): QueueResult => {
          const id = made.get(key(m));
          return id ? { status: "queued", id } : { status: "skipped", reason: "duplicate" };
        });
      } catch (e) {
        if (isRaisedException(e) || isUniqueViolation(e)) return Promise.all(list.map((m) => store.queueMessage(m)));
        throw e;
      }
    },

    /** Guests who have sent a counted reply (a pending reminder to them is pointless). */
    async guestsWithReplies(runId: string): Promise<Set<string>> {
      const r = await db.query<{ guest_id: string }>("select distinct guest_id from messages where run_id = $1 and direction = 'IN' and status = 'received' and late = false and guest_id is not null", [runId]);
      return new Set(r.map((x) => text(x.guest_id)));
    },

    async getMessage(id: string): Promise<StoredMessage | null> {
      if (!isUuid(id)) return null;
      const r = await db.query("select * from messages where id = $1", [id]);
      return r[0] ? toMessage(r[0] as Row) : null;
    },

    async listMessages(runId: string, f: { direction?: "OUT" | "IN"; guestId?: string } = {}): Promise<StoredMessage[]> {
      const params: unknown[] = [runId];
      let where = "run_id = $1";
      if (f.direction) { params.push(f.direction); where += ` and direction = $${params.length}`; }
      if (f.guestId) { params.push(f.guestId); where += ` and guest_id = $${params.length}`; }
      const r = await db.query(`select * from messages where ${where} order by created_at, id`, params);
      return r.map((x) => toMessage(x as Row));
    },

    /** "guestId|kind|seq" of every outbound message already queued or sent in the run (to skip re-rendering what exists). */
    async outboundKeys(runId: string): Promise<Set<string>> {
      const r = await db.query<{ guest_id: string | null; kind: string; seq: number }>("select guest_id, kind, seq from messages where run_id = $1 and direction = 'OUT'", [runId]);
      return new Set(r.map((x) => `${x.guest_id ?? ""}|${x.kind}|${num(x.seq)}`));
    },

    async countInboundForGuest(runId: string, guestId: string): Promise<number> {
      const r = await db.query<{ c: number }>("select count(*)::int as c from messages where run_id = $1 and guest_id = $2 and direction = 'IN'", [runId, guestId]);
      return num(r[0]?.c);
    },

    /** The "Needs you" inbox: outbound messages still queued or failed in these runs, without bodies. Read only. */
    async listOutboundTrouble(runIds: string[], limit = 500): Promise<StoredMessage[]> {
      if (runIds.length === 0) return [];
      const r = await db.query(
        `select id, run_id, guest_id, direction, kind, seq, to_addr, from_addr, '' as subject, '' as body, null as html, status, error,
                provider_message_id, in_reply_to, attempts, claimed_until, processed_at, late, scheduled_at, created_at, sent_at
           from messages
          where run_id = any($1::uuid[]) and direction = 'OUT' and status in ('queued','failed')
          order by created_at desc, id limit $2`,
        [runIds, limit],
      );
      return r.map((x) => toMessage(x as Row));
    },

    /** Mail that belongs to no run (unmatched inbound, roster-problem notices), newest first. */
    async listOrphanMessages(limit = 100): Promise<StoredMessage[]> {
      const r = await db.query("select * from messages where run_id is null order by created_at desc, id limit $1", [limit]);
      return r.map((x) => toMessage(x as Row));
    },

    /** Outbound messages waiting to be sent (or retried), host mail first. */
    async listPendingOut(runId: string, nowMs: number, limit = 500): Promise<StoredMessage[]> {
      const r = await db.query(
        `select * from messages
          where run_id = $1 and direction = 'OUT' and status in ('queued','failed') and attempts < $2
            and scheduled_at <= $3::timestamptz and (claimed_until is null or claimed_until < $3::timestamptz)
          order by case kind when 'ESCALATION' then 0 when 'FINAL_HEADCOUNT' then 1 when 'CONFIRMED' then 3 when 'WAITLISTED_NOTICE' then 3 else 2 end, created_at, id
          limit $4`,
        [runId, MAX_SEND_ATTEMPTS, iso(nowMs), limit],
      );
      return r.map((x) => toMessage(x as Row));
    },

    /** Claims one queued message for sending (counts the attempt). Null when somebody else holds it or it is not sendable. */
    async claimMessage(id: string, nowMs: number, ttlMs: number): Promise<StoredMessage | null> {
      const r = await db.query(
        `update messages set claimed_until = $2::timestamptz, attempts = attempts + 1
          where id = $1 and direction = 'OUT' and status in ('queued','failed') and attempts < $4
            and (claimed_until is null or claimed_until < $3::timestamptz) returning *`,
        [id, iso(nowMs + ttlMs), iso(nowMs), MAX_SEND_ATTEMPTS],
      );
      return r[0] ? toMessage(r[0] as Row) : null;
    },

    async markSent(id: string, status: "sent" | "sandboxed", providerMessageId: string | null, atMs: number): Promise<void> {
      await db.query(
        `update messages set status = $2, provider_message_id = coalesce($3, provider_message_id), sent_at = $4::timestamptz, error = null, claimed_until = null
          where id = $1 and status in ('queued','failed')`,
        [id, status, providerMessageId, iso(atMs)],
      );
    },

    /** A failed send. `permanent` stops retries; otherwise it is retried from `retryAtMs` until MAX_SEND_ATTEMPTS. */
    async markFailed(id: string, error: string, o: { permanent: boolean; retryAtMs: number; consumeAttempt?: boolean }): Promise<void> {
      await db.query(
        `update messages set status = 'failed', error = $2, claimed_until = null, scheduled_at = $3::timestamptz,
                attempts = case when $4::boolean then $5 when $6::boolean then attempts else greatest(attempts - 1, 0) end
          where id = $1 and status in ('queued','failed')`,
        [id, error.slice(0, 500), iso(o.retryAtMs), o.permanent, TERMINAL_ATTEMPTS, o.consumeAttempt !== false],
      );
    },

    /** Not sent for now (daily cap, kill switch): stays queued, the attempt is not counted. */
    async deferMessage(id: string, note: string): Promise<void> {
      await db.query("update messages set claimed_until = null, attempts = greatest(attempts - 1, 0), error = $2 where id = $1 and status in ('queued','failed')", [id, note.slice(0, 500)]);
    },

    /** Never to be sent (do-not-contact, window closed, run cancelled). Visible as failed with the reason. */
    async cancelMessage(id: string, reason: string): Promise<void> {
      await db.query(
        "update messages set status = 'failed', error = $2, attempts = $3, claimed_until = null where id = $1 and status in ('queued','failed')",
        [id, reason.slice(0, 500), TERMINAL_ATTEMPTS],
      );
    },

    async hasInboundReply(runId: string, guestId: string): Promise<boolean> {
      const r = await db.query("select 1 from messages where run_id = $1 and guest_id = $2 and direction = 'IN' and status = 'received' and late = false limit 1", [runId, guestId]);
      return r.length > 0;
    },

    /** Our own outbound messages by provider message id: how In-Reply-To finds its run and guest. */
    async findOutboundByProviderIds(ids: string[]): Promise<{ runId: string; guestId: string | null }[]> {
      if (ids.length === 0) return [];
      const r = await db.query<{ run_id: string | null; guest_id: string | null }>(
        "select run_id, guest_id from messages where direction = 'OUT' and run_id is not null and provider_message_id = any($1::text[]) order by created_at desc",
        [ids],
      );
      return r.filter((x) => x.run_id).map((x) => ({ runId: text(x.run_id), guestId: textOrNull(x.guest_id) }));
    },

    // ------------------------------------------------------------ inbound messages
    /** Stores an inbound mail once. `duplicate` is the existing copy when the provider message id was seen before. */
    async storeInbound(m: InboundInput): Promise<{ inserted: true; message: StoredMessage } | { inserted: false; message: StoredMessage | null }> {
      const r = await db.query(
        `insert into messages (run_id, guest_id, direction, kind, seq, to_addr, from_addr, subject, body, status, provider_message_id, in_reply_to,
                               created_at, sent_at, processed_at, late)
         values ($1,$2,'IN',$3,0,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz,$11::timestamptz,$12,$13)
         on conflict do nothing returning *`,
        [m.runId, m.guestId, m.kind, m.to, m.from, m.subject, m.body, m.status, m.providerMessageId, m.inReplyTo, iso(m.at), m.processed ? iso(m.at) : null, m.late],
      );
      if (r[0]) return { inserted: true, message: toMessage(r[0] as Row) };
      const existing = m.providerMessageId
        ? await db.query("select * from messages where direction = 'IN' and provider_message_id = $1 and run_id is not distinct from $2 limit 1", [m.providerMessageId, m.runId])
        : [];
      return { inserted: false, message: existing[0] ? toMessage(existing[0] as Row) : null };
    },

    /** True when any run (or the unmatched tray) already holds an inbound mail with this provider message id. */
    async inboundSeen(providerMessageId: string): Promise<boolean> {
      const r = await db.query("select 1 from messages where direction = 'IN' and provider_message_id = $1 limit 1", [providerMessageId]);
      return r.length > 0;
    },

    async findInboundByProviderId(runId: string | null, providerMessageId: string): Promise<StoredMessage | null> {
      const r = await db.query("select * from messages where direction = 'IN' and provider_message_id = $1 and run_id is not distinct from $2 limit 1", [providerMessageId, runId]);
      return r[0] ? toMessage(r[0] as Row) : null;
    },

    /** Replies that are stored but not yet read. */
    async listUnprocessedInbound(runId: string, nowMs: number, limit = 200): Promise<StoredMessage[]> {
      const r = await db.query(
        `select * from messages where run_id = $1 and direction = 'IN' and processed_at is null and guest_id is not null
            and (claimed_until is null or claimed_until < $2::timestamptz) order by created_at, id limit $3`,
        [runId, iso(nowMs), limit],
      );
      return r.map((x) => toMessage(x as Row));
    },

    /** Every stored reply not yet read or dismissed, claimed or not (used to decide whether closing must wait). */
    async listAllUnprocessedInbound(runId: string): Promise<StoredMessage[]> {
      const r = await db.query("select * from messages where run_id = $1 and direction = 'IN' and processed_at is null and guest_id is not null order by created_at, id", [runId]);
      return r.map((x) => toMessage(x as Row));
    },

    /** Claims one stored reply for reading, so the tick and the API cannot both read it. */
    async claimInbound(id: string, nowMs: number, ttlMs: number): Promise<StoredMessage | null> {
      const r = await db.query(
        `update messages set claimed_until = $2::timestamptz
          where id = $1 and direction = 'IN' and processed_at is null and (claimed_until is null or claimed_until < $3::timestamptz) returning *`,
        [id, iso(nowMs + ttlMs), iso(nowMs)],
      );
      return r[0] ? toMessage(r[0] as Row) : null;
    },

    /** Gives up a claim without processing (the reader crashed): the next tick retries. */
    async unclaimInbound(id: string): Promise<void> {
      await db.query("update messages set claimed_until = null where id = $1 and processed_at is null", [id]);
    },

    /** Finishes a stored reply without a reading (auto-reply, late, empty). */
    async completeInbound(id: string, o: { status?: MessageStatus; late?: boolean; atMs: number }): Promise<boolean> {
      const r = await db.query(
        `update messages set processed_at = $2::timestamptz, claimed_until = null, status = coalesce($3, status), late = late or $4::boolean
          where id = $1 and processed_at is null returning id`,
        [id, iso(o.atMs), o.status ?? null, o.late ?? false],
      );
      return r.length === 1;
    },

    // ------------------------------------------------------------ readings, overrides, history
    /**
     * Saves the reading of one stored reply, marks the reply processed and applies the do-not-contact decision, all in one
     * transaction. Returns false (and writes nothing) if the reply was already processed.
     */
    async saveReading(r: {
      runId: string; guestId: string; messageId: string; atMs: number; reading: Reading;
      doNotContact: boolean | null; audit: AuditInput[];
    }): Promise<boolean> {
      return db.tx(async (q) => {
        const done = await q.query("update messages set processed_at = $2::timestamptz, claimed_until = null where id = $1 and processed_at is null returning id", [r.messageId, iso(r.atMs)]);
        if (done.length !== 1) return false;
        const rd = r.reading;
        await q.query(
          `insert into readings (run_id, guest_id, message_id, at, intent, extra_seats, extra_seats_ambiguous, dietary, confidence, source, model, rationale)
           values ($1,$2,$3,$4::timestamptz,$5,$6,$7,$8::jsonb,$9,$10,$11,$12)`,
          [r.runId, r.guestId, r.messageId, iso(r.atMs), rd.intent, rd.extraSeats, rd.extraSeatsAmbiguous, json(rd.dietary), rd.confidence, rd.source, rd.model ?? null, rd.rationale],
        );
        if (r.doNotContact !== null) {
          await q.query("update guests set do_not_contact = $3 where run_id = $1 and guest_id = $2", [r.runId, r.guestId, r.doNotContact]);
        }
        await addAudit(q, r.audit);
        return true;
      });
    },

    async getReadingForMessage(messageId: string): Promise<StoredReading | null> {
      const r = await db.query("select * from readings where message_id = $1 order by created_at desc limit 1", [messageId]);
      return r[0] ? toReading(r[0] as Row) : null;
    },

    async addOverride(runId: string, guestId: string, seats: number, reason: string, atMs: number, auditRows: AuditInput[]): Promise<boolean> {
      return db.tx(async (q) => {
        const open = await q.query("select 1 from runs where id = $1 and phase = 'OPEN' for update", [runId]);
        if (open.length !== 1) return false;
        await q.query("insert into host_overrides (run_id, guest_id, seats, reason, at) values ($1,$2,$3,$4,$5::timestamptz)", [runId, guestId, seats, reason, iso(atMs)]);
        await addAudit(q, auditRows);
        return true;
      });
    },

    /** Everything the engine folds, for one run: sent guest mail, readings, overrides. Bounces come from the guests. */
    async loadHistory(runId: string): Promise<{ sent: StoredMessage[]; readings: StoredReading[]; overrides: StoredOverride[] }> {
      const [sent, readings, overrides] = await Promise.all([
        db.query(
          `select * from messages where run_id = $1 and direction = 'OUT' and kind in ('INITIAL','REMINDER','CLARIFY') and status in ('sent','sandboxed')
            order by coalesce(sent_at, created_at), id`,
          [runId],
        ),
        db.query("select * from readings where run_id = $1 order by at, created_at, id", [runId]),
        db.query("select * from host_overrides where run_id = $1 order by at, id", [runId]),
      ]);
      return {
        sent: sent.map((x) => toMessage(x as Row)),
        readings: readings.map((x) => toReading(x as Row)),
        overrides: overrides.map((x) => ({ guestId: text((x as Row).guest_id), seats: num((x as Row).seats), reason: text((x as Row).reason), at: msReq((x as Row).at) })),
      };
    },

    /** Clarifying emails already sent to this guest before time `atMs`: tells the reader this is an answer to the question. */
    async clarificationsSentBefore(runId: string, guestId: string, atMs: number): Promise<number> {
      const r = await db.query<{ c: number }>(
        `select count(*)::int as c from messages where run_id = $1 and guest_id = $2 and direction = 'OUT' and kind = 'CLARIFY'
            and status in ('sent','sandboxed') and coalesce(sent_at, created_at) <= $3::timestamptz`,
        [runId, guestId, iso(atMs)],
      );
      return num(r[0]?.c);
    },

    async runCounts(runId: string): Promise<RunCounts> {
      const [m, b] = await Promise.all([
        db.query(
          `select
             count(*) filter (where direction = 'OUT' and status in ('sent','sandboxed'))::int as emails_sent,
             count(*) filter (where direction = 'OUT' and kind = 'REMINDER' and status in ('sent','sandboxed'))::int as reminders,
             count(*) filter (where direction = 'OUT' and kind = 'CLARIFY' and status in ('sent','sandboxed'))::int as clarifications,
             count(*) filter (where direction = 'IN' and kind = 'REPLY' and status = 'received' and guest_id is not null)::int as replies,
             count(*) filter (where direction = 'IN' and guest_id is null)::int as unmatched
           from messages where run_id = $1`,
          [runId],
        ),
        db.query<{ c: number }>("select count(*)::int as c from guests where run_id = $1 and bounced_at is not null", [runId]),
      ]);
      const row = (m[0] ?? {}) as Row;
      return {
        emailsSent: num(row.emails_sent), remindersSent: num(row.reminders), clarificationsSent: num(row.clarifications),
        repliesReceived: num(row.replies), unmatchedReplies: num(row.unmatched), bounced: num(b[0]?.c),
      };
    },

    // ------------------------------------------------------------ audit and ai calls
    async audit(rows: AuditInput | AuditInput[]): Promise<void> {
      const list = Array.isArray(rows) ? rows : [rows];
      if (list.length > 0) await addAudit(db, list);
    },

    async listAudit(runId: string, limit = 500): Promise<AuditRecord[]> {
      const r = await db.query("select id::float8 as id, run_id, guest_id, at, actor, action, reason, detail from audit where run_id = $1 order by id desc limit $2", [runId, limit]);
      return r.map((x) => {
        const row = x as Row;
        return {
          id: num(row.id), runId: textOrNull(row.run_id), guestId: textOrNull(row.guest_id), at: msReq(row.at), actor: text(row.actor), action: text(row.action),
          reason: textOrNull(row.reason), detail: row.detail && typeof row.detail === "object" ? (row.detail as Record<string, unknown>) : {},
        };
      });
    },

    async logAiCall(c: { runId?: string | null; guestId?: string | null; model: string; ok: boolean; promptTokens: number; outputTokens: number; latencyMs: number; error?: string; atMs?: number }): Promise<void> {
      await db.query(
        `insert into ai_calls (run_id, guest_id, at, model, ok, prompt_tokens, output_tokens, latency_ms, error)
         values ($1,$2,$3::timestamptz,$4,$5,$6,$7,$8,$9)`,
        [c.runId ?? null, c.guestId ?? null, iso(c.atMs ?? Date.now()), c.model || "unknown", c.ok, Math.max(0, Math.trunc(c.promptTokens || 0)), Math.max(0, Math.trunc(c.outputTokens || 0)),
          Math.max(0, Math.trunc(c.latencyMs || 0)), c.error ? c.error.slice(0, 500) : null],
      );
    },

    // ------------------------------------------------------------ kv (IMAP cursor, small locks)
    async kvGet<T = unknown>(key: string): Promise<T | null> {
      const r = await db.query<{ value: T }>("select value from kv where key = $1", [key]);
      return r[0] ? (r[0].value as T) : null;
    },

    async kvSet(key: string, value: unknown): Promise<void> {
      await db.query("insert into kv (key, value, updated_at) values ($1, $2::jsonb, now()) on conflict (key) do update set value = excluded.value, updated_at = now()", [key, json(value)]);
    },

    /** A named lock with an expiry (used so only one instance polls the mailbox at a time). */
    async kvClaimLease(key: string, owner: string, nowMs: number, ttlMs: number): Promise<boolean> {
      const r = await db.query(
        `insert into kv (key, value, updated_at) values ($1, $2::jsonb, now())
         on conflict (key) do update set value = excluded.value, updated_at = now()
           where (kv.value->>'until')::float8 < $3::float8 or kv.value->>'owner' = $4
         returning key`,
        [key, json({ owner, until: nowMs + ttlMs }), nowMs, owner],
      );
      return r.length === 1;
    },

    async kvReleaseLease(key: string, owner: string): Promise<void> {
      await db.query("update kv set value = $3::jsonb, updated_at = now() where key = $1 and value->>'owner' = $2", [key, owner, json({ owner: "", until: 0 })]);
    },

    // ------------------------------------------------------------ rate limits and the live-mail counter
    /** Counts one hit in a fixed window and returns the count including this hit. */
    async hitRateLimit(key: string, windowMs: number, nowMs: number): Promise<number> {
      const bucket = Math.floor(nowMs / windowMs);
      const r = await db.query<{ count: number }>(
        "insert into rate_limits (key, bucket, count) values ($1, $2::bigint, 1) on conflict (key, bucket) do update set count = rate_limits.count + 1 returning count::int as count",
        [`${windowMs}|${key}`, bucket],
      );
      return num(r[0]?.count, 1);
    },

    /** Removes counters of windows long gone. */
    async pruneRateLimits(nowMs: number): Promise<void> {
      await db.query(
        `delete from rate_limits
          where (key = 'day|live_mail' and bucket < $1::bigint)
             or (key <> 'day|live_mail' and split_part(key, '|', 1) ~ '^[0-9]+$' and split_part(key, '|', 1)::bigint * bucket < $2::bigint)`,
        [Math.floor(nowMs / 86_400_000) - 2, nowMs - 2 * 86_400_000],
      );
    },

    /** Takes one of today's live sends. False when the daily cap is used up. Atomic across instances. */
    async reserveLiveSend(nowMs: number, cap: number): Promise<boolean> {
      if (cap <= 0) return false;
      const r = await db.query(
        `insert into rate_limits (key, bucket, count) values ('day|live_mail', $1::bigint, 1)
         on conflict (key, bucket) do update set count = rate_limits.count + 1 where rate_limits.count < $2 returning count`,
        [Math.floor(nowMs / 86_400_000), cap],
      );
      return r.length === 1;
    },

    async releaseLiveSend(nowMs: number): Promise<void> {
      await db.query("update rate_limits set count = greatest(count - 1, 0) where key = 'day|live_mail' and bucket = $1::bigint", [Math.floor(nowMs / 86_400_000)]);
    },

    async liveSendsToday(nowMs: number): Promise<number> {
      const r = await db.query<{ count: number }>("select count::int as count from rate_limits where key = 'day|live_mail' and bucket = $1::bigint", [Math.floor(nowMs / 86_400_000)]);
      return num(r[0]?.count);
    },
  };
  return store;
}

export type Store = ReturnType<typeof createStore>;
