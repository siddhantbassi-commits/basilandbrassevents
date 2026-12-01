/**
 * SERVICE CONTRACT (owner: Agent B). The one layer the API routes and the UI call. Everything below composes the
 * engine (A), the reader (C), the store and the mail layer (B). Keep these names and shapes; add more if needed.
 * Every read function may "lazy tick" (process anything due for that run first) when `tick` is true (default).
 *
 * Implementation notes
 *  - `createService(deps)` builds the service from injected pieces (store, engine, reader, SMTP, IMAP, clock). The
 *    exported functions at the bottom are wired to the real modules. Tests inject fakes.
 *  - Gemini reads, code decides: the reader returns a Reading, the engine folds and plans, this layer only moves data and mail.
 *  - Exactly-once: a lease per run, a unique key per outbound message, a claim per message, one stored copy per inbound mail,
 *    and a CLOSING phase with the frozen outcome persisted before any closing mail is queued.
 */
import { randomUUID } from "node:crypto";
import type {
  EventDetails, FinalOutcome, GuestRecord, GuestState, Intent, Issue, MailMode, MessageKind, MessageRecord, Reading, RunSummary, RunView,
} from "../types";
import { MIN_CONFIDENCE } from "../types";
import { isSandboxAddress, isValidEmail, normaliseEmail } from "../addresses";
import { imapConfigured, smtpConfigured, type AppEnv } from "../env";
import { dbMode } from "../db";
import { DbUnavailableError, isDbUnavailable } from "../db/port";
import { isUuid, toMessageRecord, type AuditInput, type AuditRecord, type GuestDb, type QueueInput, type RunRecord, type Store, type StoredMessage } from "../db/store";
import type { GuestEmailContext, GuestEmailKind } from "../engine/api";
import { classifySendError, createSender } from "../mail/sender";
import { MailNotConfiguredError, MailSendError, RecipientGuardError, type InboundMail } from "../mail/types";
import { defaultDeps, type ServiceDeps } from "./deps";
import { buildGuestEvents, toReal, toVirtual } from "./history";
import { inviteFor, withAttachmentLine, withoutAttachmentLine } from "./invite";
import type { MailAttachment } from "../mail/types";
import { hasCalendarInvite } from "../engine/event-details";
import { createRsvpApi, rsvpLinkFor, type RsvpCalendarResult, type RsvpStateResult, type RsvpSubmitResult } from "../rsvp/core";
import { gatherAttention, type AttentionResult } from "../attention/gather";

export type { ServiceDeps } from "./deps";

export interface SubmitInput {
  bytes: Uint8Array;
  filename?: string;
  source: "ui" | "api";
  /** Rate-limit key (hashed IP). */
  clientKey?: string;
  /** Overrides the default MAIL_MODE for this run (sandbox only ever tightens). */
  mailMode?: MailMode;
  /** Demo clock, sandbox runs only. */
  clockSpeed?: number;
}

export type SubmitResult =
  | { ok: true; runId: string; eventId: string; guestCount: number; warnings: Issue[]; firstEmailsSent: number; mailMode: MailMode }
  | {
      ok: false;
      /** Suggested HTTP status: 400 bad request, 413 too large, 415 not xlsx, 422 roster problem, 429 rate limited, 503 mail/db down. */
      status: 400 | 413 | 415 | 422 | 429 | 503;
      message: string;
      errors: Issue[];
      warnings: Issue[];
      /** True when an email explaining the problem went to the host (only possible with a valid host address). */
      hostNotified: boolean;
    };

export interface ValidateReport { ok: boolean; errors: Issue[]; warnings: Issue[]; eventId?: string; guestCount?: number; details?: EventDetails }

export interface IngestInput {
  /** Find the guest by id... */
  guestId?: string;
  /** ...or by the sender's address, or by a reply token in `to` / subject. */
  from?: string;
  to?: string;
  subject?: string;
  body: string;
  messageId?: string;
  inReplyTo?: string;
  headers?: Record<string, string>;
  /** Epoch ms; defaults to run virtual now. */
  at?: number;
  /** Optional rate-limit key (hashed IP) for the replies endpoint. */
  clientKey?: string;
}

/** Event-night check-in (beyond the brief): sets how many people of one party are at the door. Sends no mail, ever. */
export type CheckInResult =
  | { ok: true; guestId: string; name: string; arrived: number; before: number; seats: number; changed: boolean; totalArrived: number; totalExpected: number }
  | { ok: false; status: 404 | 409 | 422; code: "RUN_NOT_FOUND" | "GUEST_NOT_FOUND" | "NOT_CLOSED" | "NOT_ATTENDING" | "BAD_COUNT"; message: string };

export type IngestResult =
  | { ok: true; matched: true; guestId: string; intent: string; late: boolean; duplicate: boolean }
  | { ok: true; matched: false; reason: "UNMATCHED" | "AUTO_REPLY" | "BOUNCE" | "LATE" | "RUN_CLOSED" }
  | { ok: false; status: 400 | 404 | 422 | 429; message: string };

export interface TickSummary { runsChecked: number; sent: number; closed: number; repliesRead: number; errors: string[] }

export interface HealthReport { ok: boolean; db: boolean; ai: boolean; mail: { mode: MailMode; smtp: boolean; imap: boolean }; commit: string | null }

// ---------------------------------------------------------------- constants

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const UPLOADS_PER_HOUR = 500;
const REPLIES_PER_MINUTE = 120;
const ROSTER_PROBLEM_MAILS_PER_HOST_PER_HOUR = 40;
const MAX_REPLIES_PER_GUEST = 25;
const MAX_REPLY_CHARS = 20_000;
const LEASE_TTL_MS = 90_000;
const CLAIM_TTL_MS = 60_000;
const LAZY_BUDGET_MS = 6_000;
const LAZY_HARD_LIMIT_MS = 8_000;
const FALLBACK_MAILBOX = "rsvp@curtain-call.example";
const GUEST_MAIL_KINDS = new Set<MessageKind>(["INITIAL", "REMINDER", "CLARIFY", "CONFIRMED", "WAITLISTED_NOTICE"]);
const WINDOW_KINDS = new Set<MessageKind>(["INITIAL", "REMINDER", "CLARIFY"]);
const HOST_KINDS = new Set<MessageKind>(["ESCALATION", "FINAL_HEADCOUNT"]);
const INTENTS: readonly Intent[] = ["COMING", "DECLINING", "UNCLEAR", "OPT_OUT", "AUTO_REPLY"];

// ---------------------------------------------------------------- small utilities

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

type Timed<T> = { timedOut: true } | { timedOut: false; value: T };
async function withTimeout<T>(p: Promise<T>, ms: number): Promise<Timed<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms);
  });
  p.catch(() => undefined); // if we stop waiting, a late failure must not become an unhandled rejection
  try {
    const r = await Promise.race([p.then((value) => ({ timedOut: false as const, value })), guard]);
    return r;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function mapPool<T>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next;
      next += 1;
      await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
}

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

function statusForErrors(errors: Issue[]): 413 | 415 | 422 {
  if (errors.some((e) => e.code === "TOO_LARGE")) return 413;
  if (errors.some((e) => e.code === "NOT_XLSX")) return 415;
  return 422;
}

/** Makes any model output safe to store (database CHECKs) and to hand to the engine. */
export function sanitizeReading(r: Reading): Reading {
  const intent: Intent = INTENTS.includes(r.intent) ? r.intent : "UNCLEAR";
  let extra = r.extraSeats;
  let ambiguous = r.extraSeatsAmbiguous === true;
  if (extra !== null && extra !== undefined) {
    if (!Number.isFinite(extra) || extra < 0) {
      extra = null;
      ambiguous = true;
    } else {
      extra = Math.trunc(extra);
      if (extra > 50) {
        extra = 50;
        ambiguous = true;
      }
    }
  } else {
    extra = null;
  }
  const confidence = Number.isFinite(r.confidence) ? Math.min(1, Math.max(0, r.confidence)) : 0;
  const dietary = (Array.isArray(r.dietary) ? r.dietary : [])
    .filter((d) => d && typeof d.label === "string" && d.label.trim() !== "")
    .map((d) => ({
      label: d.label.trim().slice(0, 60),
      count: Number.isFinite(d.count) ? Math.min(60, Math.max(1, Math.trunc(d.count))) : 1,
      ...(typeof d.note === "string" && d.note.trim() ? { note: d.note.trim().slice(0, 120) } : {}),
    }));
  const source = r.source === "gemini" || r.source === "rules" || r.source === "api" ? r.source : "rules";
  return {
    intent, extraSeats: extra, extraSeatsAmbiguous: ambiguous, dietary, confidence, source,
    rationale: typeof r.rationale === "string" ? r.rationale.slice(0, 300) : "",
    ...(typeof r.model === "string" && r.model ? { model: r.model.slice(0, 80) } : {}),
  };
}

/** The database stores the first email as seq 0 (its CHECK); the engine numbers it 1. Everything else keeps its number. */
const dbSeq = (kind: MessageKind, seq: number): number => (kind === "INITIAL" ? 0 : seq);

/** Mirrors the engine: who is "do not contact" after this reading (null = no change). */
function dncDecision(r: Reading): boolean | null {
  if (r.intent === "OPT_OUT") return true;
  if (r.confidence < MIN_CONFIDENCE) return null;
  if (r.intent === "DECLINING") return true;
  if (r.intent === "COMING") return false;
  return null;
}

const UNREADABLE: Reading = {
  intent: "UNCLEAR", extraSeats: null, extraSeatsAmbiguous: false, dietary: [], confidence: 0, source: "rules",
  rationale: "The reply could not be read automatically, so it is treated as unclear.",
};

interface RunCtx {
  guests: GuestDb[];
  records: GuestRecord[];
  byId: Map<string, GuestDb>;
}

interface RunTickResult { skipped: boolean; sent: number; repliesRead: number; closed: boolean; errors: string[] }
interface ProcessOpts { deadline: number; source: "cron" | "lazy" | "submit" | "api" }

// ---------------------------------------------------------------- the service

export function createService(deps: ServiceDeps) {
  const { engine, reader, transport, inbox } = deps;
  const lastLazy = new Map<string, number>();

  const store = (): Promise<Store> => deps.getStore();
  const env = (): AppEnv => deps.env();
  const actorFor = (source: ProcessOpts["source"]): AuditInput["actor"] => (source === "cron" ? "cron" : "system");

  const mailbox = (): string => env().smtpUser ?? FALLBACK_MAILBOX;
  const newMessageId = (): string => `<cc.${randomUUID()}@${mailbox().split("@")[1] ?? "curtain-call.example"}>`;

  const sender = (st: Store) =>
    createSender({
      transport,
      reserveLive: () => st.reserveLiveSend(deps.now(), env().liveMailDailyCap),
      releaseLive: () => st.releaseLiveSend(deps.now()),
      config: () => {
        const e = env();
        return { mailMode: e.mailMode, killSwitch: e.mailKillSwitch, fromAddress: mailbox(), fromName: e.mailFromName };
      },
    });

  const ctxOf = async (st: Store, runId: string): Promise<RunCtx> => {
    const guests = await st.getGuests(runId);
    return {
      guests,
      byId: new Map(guests.map((g) => [g.guestId, g])),
      records: guests.map((g) => ({ guestId: g.guestId, name: g.name, email: g.email, vip: g.vip, idx: g.idx })),
    };
  };

  const foldAll = async (st: Store, run: RunRecord, ctx: RunCtx, at: number, freeze = false): Promise<Record<string, GuestState>> => {
    const history = await st.loadHistory(run.runId);
    const events = buildGuestEvents(run, ctx.guests, history, freeze ? at : undefined);
    const states: Record<string, GuestState> = {};
    for (const g of ctx.records) states[g.guestId] = engine.foldGuest(run, g, events[g.guestId] ?? [], at);
    return states;
  };

  const virtualNow = (run: RunRecord): number => toVirtual(run, deps.now());

  // ------------------------------------------------------------ sending

  type DeliverOutcome = "sent" | "sandboxed" | "deferred" | "failed" | "cancelled" | "skipped";

  /** Sends one stored message that this caller has already claimed. Never throws for an ordinary delivery failure. */
  async function deliverClaimed(
    st: Store,
    m: StoredMessage,
    c: { hostEmail: string; guestEmails: string[]; runMailMode: MailMode; replyTo?: string; attachments?: MailAttachment[]; audit: AuditInput[]; actor: AuditInput["actor"] },
  ): Promise<DeliverOutcome> {
    const auditBase = { runId: m.runId, guestId: m.guestId, actor: c.actor };
    try {
      const r = await sender(st).deliver(
        {
          to: m.to, subject: m.subject, text: c.attachments ? withoutAttachmentLine(m.body) : m.body, html: m.html, providerMessageId: m.providerMessageId ?? newMessageId(),
          ...(c.attachments ? { attachments: c.attachments } : {}),
          ...(c.replyTo ? { replyTo: c.replyTo, listUnsubscribe: `<mailto:${c.replyTo}?subject=STOP>` } : {}),
        },
        { hostEmail: c.hostEmail, guestEmails: c.guestEmails, runMailMode: c.runMailMode },
      );
      if (r.status === "deferred") {
        await st.deferMessage(m.id, r.reason === "cap" ? "Daily live-mail cap reached; will retry" : "Live mail is paused by the kill switch; will retry");
        return "deferred";
      }
      // The mail is out; recording it must not be lost to a database hiccup (that would send it a second time).
      for (let attempt = 0; ; attempt += 1) {
        try {
          await st.markSent(m.id, r.status, r.status === "sent" ? r.messageId : null, deps.now());
          break;
        } catch (e) {
          if (attempt >= 3) throw e;
          await sleep(150 * (attempt + 1));
        }
      }
      return r.status;
    } catch (e) {
      if (e instanceof RecipientGuardError) {
        await st.cancelMessage(m.id, e.message);
        c.audit.push({ ...auditBase, action: "EMAIL_BLOCKED", reason: e.message, detail: { kind: m.kind, messageId: m.id } });
        return "cancelled";
      }
      if (e instanceof MailNotConfiguredError) {
        // Visible as failed with the reason; does not use up the retries, so fixing the configuration fixes the send.
        await st.markFailed(m.id, e.message, { permanent: false, retryAtMs: deps.now() + 60_000, consumeAttempt: false });
        c.audit.push({ ...auditBase, action: "EMAIL_FAILED", reason: e.message, detail: { kind: m.kind, messageId: m.id, configuration: true } });
        return "failed";
      }
      const err = e instanceof MailSendError ? e : classifySendError(e);
      const delay = Math.min(15_000 * 2 ** Math.max(0, m.attempts - 1), 300_000);
      await st.markFailed(m.id, err.message, { permanent: err.permanent, retryAtMs: deps.now() + delay });
      c.audit.push({
        ...auditBase, action: "EMAIL_FAILED", reason: err.message,
        detail: { kind: m.kind, messageId: m.id, attempt: m.attempts, permanent: err.permanent },
      });
      return "failed";
    }
  }

  /** Retries and sends everything queued for a run (host mail first, one at a time; guest mail a few at a time). */
  async function sendPending(st: Store, run: RunRecord, ctx: RunCtx, o: ProcessOpts): Promise<{ sent: number; errors: string[] }> {
    const out = { sent: 0, errors: [] as string[] };
    const pending = await st.listPendingOut(run.runId, deps.now());
    if (pending.length === 0) return out;
    const audit: AuditInput[] = [];
    const guestEmails = ctx.guests.map((g) => g.email);
    const vnow = virtualNow(run);
    const base = mailbox();
    // Fresh from the database: a reply read a moment ago may have just made someone do-not-contact.
    const dnc = new Set((await st.getGuests(run.runId)).filter((g) => g.doNotContact).map((g) => g.guestId));
    const replied = await st.guestsWithReplies(run.runId);

    const sendOne = async (m: StoredMessage): Promise<void> => {
      if (Date.now() > o.deadline) return;
      const guest = m.guestId ? ctx.byId.get(m.guestId) : undefined;
      const cancel = async (reason: string, action = "EMAIL_CANCELLED"): Promise<void> => {
        await st.cancelMessage(m.id, reason);
        audit.push({ runId: run.runId, guestId: m.guestId, actor: "system", action, reason, detail: { kind: m.kind, seq: m.seq, messageId: m.id } });
      };
      if (guest && GUEST_MAIL_KINDS.has(m.kind) && dnc.has(guest.guestId)) {
        return cancel("The guest asked not to be contacted, so this email was never sent");
      }
      if (WINDOW_KINDS.has(m.kind) && (run.phase !== "OPEN" || vnow >= run.closesAt)) return cancel("The RSVP window closed before this was sent");
      if (m.kind === "REMINDER" && m.guestId && replied.has(m.guestId)) return cancel("The guest replied before this reminder was sent");
      const claimed = await st.claimMessage(m.id, deps.now(), CLAIM_TTL_MS);
      if (!claimed) return;
      const replyTo = guest && GUEST_MAIL_KINDS.has(m.kind) ? engine.makeReplyAddress(base, run.shortCode, guest.idx) : undefined;
      // Only the CONFIRMED email carries the calendar invite (when the event has a date); everything else is exactly as before.
      const invite = m.kind === "CONFIRMED" && guest ? inviteFor(run, guest.guestId, run.startedAt) : null;
      const result = await deliverClaimed(st, claimed, { hostEmail: run.hostEmail, guestEmails, runMailMode: run.mailMode, ...(replyTo ? { replyTo } : {}), ...(invite ? { attachments: [invite] } : {}), audit, actor: actorFor(o.source) });
      if (result === "sent" || result === "sandboxed") out.sent += 1;
    };

    try {
      // Host mail first and in order: every ESCALATION, then the single Final headcount.
      for (const m of pending.filter((x) => HOST_KINDS.has(x.kind))) await sendOne(m);
      await mapPool(pending.filter((x) => !HOST_KINDS.has(x.kind)), 4, sendOne);
    } catch (e) {
      out.errors.push(`Sending failed: ${msg(e)}`);
    }
    if (audit.length > 0) await st.audit(audit).catch(() => undefined);
    return out;
  }

  /** The cached guest row can be stale inside one tick (a reply was just read); ask the database. */
  async function freshDoNotContact(st: Store, run: RunRecord, guest: GuestDb): Promise<boolean> {
    const fresh = (await st.getGuests(run.runId)).find((g) => g.guestId === guest.guestId);
    return fresh?.doNotContact === true;
  }

  // ------------------------------------------------------------ reading replies

  type Processed = { kind: "read"; reading: Reading } | { kind: "late" } | { kind: "ignored" } | { kind: "skipped" };

  async function safeRead(st: Store, run: RunRecord, guest: GuestDb, text: string, afterClarification: boolean): Promise<Reading> {
    const e = env();
    const input = { guestName: guest.name, isVip: guest.vip, replyText: text, afterClarification, runId: run.runId, guestId: guest.guestId };
    try {
      const r = await reader.readReply(input, {
        ...(e.geminiApiKey ? { apiKey: e.geminiApiKey } : {}),
        ...(e.geminiModel ? { model: e.geminiModel } : {}),
        ...deps.readerDeps,
        onCall: (c) => {
          void st.logAiCall({ runId: run.runId, guestId: guest.guestId, atMs: deps.now(), ...c }).catch(() => undefined);
        },
      });
      return sanitizeReading(r);
    } catch (err) {
      try {
        return sanitizeReading({ ...reader.readWithRules(input), rationale: `Model unavailable (${clip(msg(err), 80)}); read by rules` });
      } catch {
        return UNREADABLE;
      }
    }
  }

  const safeStrip = (text: string): string => {
    try {
      return reader.stripQuotedText(text);
    } catch {
      return text;
    }
  };

  /** Reads one stored reply (claims it first, so the tick and the API cannot both read it) and records the result. */
  async function processInbound(st: Store, run: RunRecord, ctx: RunCtx, m: StoredMessage, actor: AuditInput["actor"], preset?: Reading): Promise<Processed> {
    const claimed = await st.claimInbound(m.id, deps.now(), CLAIM_TTL_MS);
    if (!claimed || !claimed.guestId) return { kind: "skipped" };
    const guest = ctx.byId.get(claimed.guestId);
    if (!guest) {
      await st.completeInbound(claimed.id, { atMs: deps.now() });
      return { kind: "ignored" };
    }
    const at = claimed.createdAt;
    const vAt = toVirtual(run, at);
    if (run.phase !== "OPEN" || vAt >= run.closesAt) {
      await st.completeInbound(claimed.id, { late: true, atMs: deps.now() });
      await st.audit({
        runId: run.runId, guestId: guest.guestId, actor, action: "REPLY_LATE",
        reason: "The reply arrived after the RSVP window closed: stored and shown, never counted", detail: { messageId: claimed.id },
      });
      return { kind: "late" };
    }
    const text = safeStrip(claimed.body).slice(0, 4000);
    const after = (await st.clarificationsSentBefore(run.runId, guest.guestId, at)) > 0;
    let reading: Reading;
    try {
      reading = preset ? sanitizeReading(preset) : await safeRead(st, run, guest, text, after); // preset: a web form answer, already structured
    } catch (e) {
      await st.unclaimInbound(claimed.id).catch(() => undefined);
      throw e;
    }
    if (reading.intent === "AUTO_REPLY") {
      await st.completeInbound(claimed.id, { status: "ignored", atMs: deps.now() });
      await st.audit({ runId: run.runId, guestId: guest.guestId, actor: reading.source === "gemini" ? "gemini" : "rules", action: "AUTO_REPLY_IGNORED", reason: reading.rationale || "Read as an automatic reply", detail: { messageId: claimed.id } });
      return { kind: "ignored" };
    }
    const wasDnc = (await freshDoNotContact(st, run, guest));
    const decision = dncDecision(reading);
    const dnc: boolean | null = decision !== null && decision !== wasDnc ? decision : null;
    const audit: AuditInput[] = [{
      runId: run.runId, guestId: guest.guestId, actor: reading.source === "gemini" ? "gemini" : reading.source === "api" ? "api" : "rules",
      action: "REPLY_READ", reason: reading.rationale || `Read as ${reading.intent}`, at: deps.now(),
      detail: { intent: reading.intent, extraSeats: reading.extraSeats, extraSeatsAmbiguous: reading.extraSeatsAmbiguous, confidence: reading.confidence, dietary: reading.dietary, model: reading.model ?? null, messageId: claimed.id, afterClarification: after },
    }];
    if (dnc === true) audit.push({ runId: run.runId, guestId: guest.guestId, actor: "system", action: "DO_NOT_CONTACT_SET", reason: reading.intent === "OPT_OUT" ? "The guest asked not to be contacted" : "The guest declined", detail: { messageId: claimed.id } });
    if (dnc === false) audit.push({ runId: run.runId, guestId: guest.guestId, actor: "system", action: "DO_NOT_CONTACT_CLEARED", reason: "The guest wrote again inside the window and is coming", detail: { messageId: claimed.id } });
    const saved = await st.saveReading({ runId: run.runId, guestId: guest.guestId, messageId: claimed.id, atMs: at, reading, doNotContact: dnc, audit });
    return saved ? { kind: "read", reading } : { kind: "skipped" };
  }

  /** Reads every stored-but-unread reply of an open run. Replies of one guest in order; different guests a few at a time. */
  async function readPendingInbound(st: Store, run: RunRecord, ctx: RunCtx, o: ProcessOpts): Promise<{ read: number; errors: string[] }> {
    const out = { read: 0, errors: [] as string[] };
    const pending = await st.listUnprocessedInbound(run.runId, deps.now());
    if (pending.length === 0) return out;
    const groups = new Map<string, StoredMessage[]>();
    for (const m of pending) groups.set(m.guestId ?? "", [...(groups.get(m.guestId ?? "") ?? []), m]);
    await mapPool([...groups.values()], 3, async (list) => {
      for (const m of list) {
        if (Date.now() > o.deadline) return;
        try {
          const r = await processInbound(st, run, ctx, m, actorFor(o.source));
          if (r.kind === "read") out.read += 1;
        } catch (e) {
          out.errors.push(`Could not read a reply: ${msg(e)}`);
        }
      }
    });
    return out;
  }

  // ------------------------------------------------------------ planning and queueing guest mail

  async function lastReplyInfo(st: Store, run: RunRecord, guestId: string): Promise<{ excerpt?: string; about: "ATTENDANCE" | "PLUS_ONES" }> {
    const replies = (await st.listMessages(run.runId, { direction: "IN", guestId })).filter((x) => x.status === "received" && !x.late);
    const last = replies[replies.length - 1];
    const history = await st.loadHistory(run.runId);
    const lastReading = [...history.readings].reverse().find((r) => r.guestId === guestId);
    const about = lastReading?.reading.intent === "COMING" ? "PLUS_ONES" : "ATTENDANCE";
    const excerpt = last ? clip(safeStrip(last.body).replace(/\s+/g, " ").trim(), 160) : "";
    return { ...(excerpt ? { excerpt } : {}), about };
  }

  /** Queues what the engine says is due. Returns how many new messages were queued. */
  async function queuePlanned(st: Store, run: RunRecord, ctx: RunCtx, states: Record<string, GuestState>, vnow: number, o: ProcessOpts): Promise<{ queued: number; shouldClose: boolean }> {
    const plan = engine.planDue(run, ctx.records, states, vnow);
    const existing = await st.outboundKeys(run.runId);
    const audit: AuditInput[] = [];
    const inputs: QueueInput[] = [];
    for (const s of plan.sends) {
      const guest = ctx.byId.get(s.guestId);
      if (!guest) continue;
      const seq = dbSeq(s.kind, s.seq);
      if (existing.has(`${s.guestId}|${s.kind}|${seq}`)) continue;
      const replyTo = engine.makeReplyAddress(mailbox(), run.shortCode, guest.idx);
      const rctx: GuestEmailContext = { run, guest: { guestId: guest.guestId, name: guest.name, email: guest.email, vip: guest.vip, idx: guest.idx }, seq: s.seq, replyTo };
      const rsvpUrl = rsvpLinkFor(env(), run.runId, guest.guestId);
      if (rsvpUrl) rctx.rsvpUrl = rsvpUrl; // the personal web-form link, only when APP_URL and a secret exist
      if (s.kind === "CLARIFY") {
        const info = await lastReplyInfo(st, run, s.guestId);
        if (info.excerpt) rctx.lastReplyExcerpt = info.excerpt;
        rctx.clarifyAbout = info.about;
      }
      const email = engine.renderGuestEmail(s.kind, rctx);
      inputs.push({
        runId: run.runId, guestId: s.guestId, kind: s.kind, seq, to: guest.email, from: mailbox(),
        subject: email.subject, body: email.text, html: email.html, providerMessageId: newMessageId(), at: deps.now(),
      });
    }
    const results = await st.queueMessages(inputs);
    let queued = 0;
    results.forEach((q, i) => {
      const m = inputs[i] as QueueInput;
      if (q.status === "queued") {
        queued += 1;
        audit.push({
          runId: run.runId, guestId: m.guestId, actor: actorFor(o.source), action: "EMAIL_QUEUED",
          reason: m.kind === "INITIAL" ? "First invitation" : m.kind === "REMINDER" ? `Reminder ${m.seq}: no reply by the reminder time` : "One clarifying question: the reply was unclear",
          detail: { kind: m.kind, seq: m.seq },
        });
      } else if (q.reason !== "duplicate") {
        audit.push({
          runId: run.runId, guestId: m.guestId, actor: "system", action: "EMAIL_SKIPPED",
          reason: q.reason === "do_not_contact" ? "The guest asked not to be contacted (enforced by the database)" : "Recipient is not the host or a guest of this run (enforced by the database)",
          detail: { kind: m.kind, seq: m.seq },
        });
      }
    });
    if (audit.length > 0) await st.audit(audit);
    return { queued, shouldClose: plan.shouldClose };
  }

  // ------------------------------------------------------------ closing

  /** Freezes the result (at the close time, not at "now") and moves OPEN -> CLOSING. Exactly one caller wins. */
  async function beginClose(st: Store, run: RunRecord, ctx: RunCtx, o: ProcessOpts): Promise<boolean> {
    const states = await foldAll(st, run, ctx, run.closesAt, true);
    const final = engine.computeFinal(run, ctx.records, states);
    return st.beginClosing(run.runId, final, [{
      runId: run.runId, actor: actorFor(o.source), action: "RUN_CLOSING", at: deps.now(),
      reason: "The RSVP window ended: seating frozen",
      detail: { headcount: final.totalHeadcount, escalations: final.escalations.length, waitlisted: final.waitlist.length, notices: final.guestNotices.length },
    }]);
  }

  /** Queues the closing mail from the stored outcome (idempotent), sends it, and marks the run CLOSED. */
  async function finishClose(st: Store, run: RunRecord, ctx: RunCtx, o: ProcessOpts): Promise<{ sent: number; closed: boolean; errors: string[] }> {
    const final: FinalOutcome | null = run.outcome;
    if (!final) return { sent: 0, closed: false, errors: ["The run is closing but has no frozen outcome"] };
    const audit: AuditInput[] = [];
    const rowsById = new Map(final.rows.map((r) => [r.guestId, r]));
    const host = run.hostEmail;
    const queueHost = async (kind: "ESCALATION" | "FINAL_HEADCOUNT", guestId: string | null, subject: string, body: string, reason: string): Promise<void> => {
      const q = await st.queueMessage({ runId: run.runId, guestId, kind, seq: 0, to: host, from: mailbox(), subject, body, html: null, providerMessageId: newMessageId(), at: deps.now() });
      if (q.status === "queued") audit.push({ runId: run.runId, guestId, actor: actorFor(o.source), action: "EMAIL_QUEUED", reason, detail: { kind } });
    };
    for (const esc of final.escalations) await queueHost("ESCALATION", esc.guestId, esc.subject, esc.body, "VIP did not reply before the window closed: host told");
    await queueHost("FINAL_HEADCOUNT", null, final.finalEmail.subject, final.finalEmail.body, `Final headcount ${final.totalHeadcount}`);
    const existing = await st.outboundKeys(run.runId);
    const noticeInputs: QueueInput[] = [];
    for (const n of final.guestNotices) {
      const guest = ctx.byId.get(n.guestId);
      if (!guest || existing.has(`${n.guestId}|${n.kind}|0`)) continue;
      const row = rowsById.get(n.guestId);
      const rctx: GuestEmailContext = {
        run, guest: { guestId: guest.guestId, name: guest.name, email: guest.email, vip: guest.vip, idx: guest.idx }, seq: 0,
        replyTo: engine.makeReplyAddress(mailbox(), run.shortCode, guest.idx),
        ...(row ? { seats: row.seats > 0 ? row.seats : row.requestedSeats } : {}),
        ...(row?.waitlistPosition ? { waitlistPosition: row.waitlistPosition } : {}),
      };
      const email = engine.renderGuestEmail(n.kind as GuestEmailKind, rctx);
      noticeInputs.push({ runId: run.runId, guestId: n.guestId, kind: n.kind, seq: 0, to: guest.email, from: mailbox(), subject: email.subject, body: n.kind === "CONFIRMED" && hasCalendarInvite(run.details) ? withAttachmentLine(email.text) : email.text, html: email.html, providerMessageId: newMessageId(), at: deps.now() });
    }
    (await st.queueMessages(noticeInputs)).forEach((q, i) => {
      const n = noticeInputs[i] as QueueInput;
      if (q.status === "queued") audit.push({ runId: run.runId, guestId: n.guestId, actor: actorFor(o.source), action: "EMAIL_QUEUED", reason: n.kind === "CONFIRMED" ? "Seat confirmed at close" : "Waitlisted at close", detail: { kind: n.kind } });
      else if (q.reason === "do_not_contact") audit.push({ runId: run.runId, guestId: n.guestId, actor: "system", action: "EMAIL_SKIPPED", reason: "The guest asked not to be contacted (enforced by the database)", detail: { kind: n.kind } });
    });
    if (audit.length > 0) await st.audit(audit);
    const sent = await sendPending(st, run, ctx, o);
    const closed = await st.finishClosing(run.runId, deps.now());
    if (closed) await st.audit({ runId: run.runId, actor: actorFor(o.source), action: "RUN_CLOSED", reason: "Closing mail queued and attempted", detail: { headcount: final.totalHeadcount } });
    return { sent: sent.sent, closed, errors: sent.errors };
  }

  // ------------------------------------------------------------ one run, one tick

  async function processRun(st: Store, runId: string, o: ProcessOpts): Promise<RunTickResult> {
    const result: RunTickResult = { skipped: false, sent: 0, repliesRead: 0, closed: false, errors: [] };
    const owner = randomUUID();
    if (!(await st.claimRunLease(runId, owner, deps.now(), LEASE_TTL_MS))) return { ...result, skipped: true };
    try {
      let run = await st.getRun(runId);
      if (!run || run.phase === "CANCELLED") return result;
      const ctx = await ctxOf(st, runId);
      const renew = (): Promise<boolean> => st.claimRunLease(runId, owner, deps.now(), LEASE_TTL_MS);

      if (run.phase === "OPEN") {
        const r = await readPendingInbound(st, run, ctx, o);
        result.repliesRead += r.read;
        result.errors.push(...r.errors);
      } else {
        // Anything still unread once the window is over is late: stored and shown, never counted.
        for (const m of await st.listUnprocessedInbound(runId, deps.now())) await processInbound(st, run, ctx, m, actorFor(o.source));
      }
      await renew();

      // Messages queued earlier (a failed or deferred send, a crashed tick) go out first.
      const retry = await sendPending(st, run, ctx, o);
      result.sent += retry.sent;
      result.errors.push(...retry.errors);

      if (run.phase === "OPEN") {
        // A reply can land (and be stored by another request) while this tick was sending queued mail: read it now, so a guest
        // who has just answered is never sent a reminder planned from the state before their answer.
        const late = await readPendingInbound(st, run, ctx, o);
        result.repliesRead += late.read;
        result.errors.push(...late.errors);
        const vnow = virtualNow(run);
        const states = await foldAll(st, run, ctx, vnow);
        const planned = await queuePlanned(st, run, ctx, states, vnow, o);
        if (planned.queued > 0) {
          const s = await sendPending(st, run, ctx, o);
          result.sent += s.sent;
          result.errors.push(...s.errors);
        }
        if (planned.shouldClose || vnow >= run.closesAt) {
          // Every reply that arrived inside the window must be read before the result is frozen (short grace, then close anyway).
          const waiting = (await st.listAllUnprocessedInbound(runId)).filter((m) => toVirtual(run as RunRecord, m.createdAt) < (run as RunRecord).closesAt);
          if (waiting.length > 0 && vnow - run.closesAt < 60_000 * run.clockSpeed) {
            result.errors.push(`${waiting.length} reply(ies) inside the window are still being read; closing on the next tick`);
          } else {
            await renew();
            await beginClose(st, run, ctx, o);
            run = (await st.getRun(runId)) ?? run;
          }
        }
      }
      if (run.phase === "CLOSING") {
        const f = await finishClose(st, run, ctx, o);
        result.sent += f.sent;
        result.closed = f.closed;
        result.errors.push(...f.errors);
      }
      return result;
    } catch (e) {
      if (isDbUnavailable(e)) throw e;
      result.errors.push(`${runId}: ${msg(e)}`);
      await st.audit({ runId, actor: actorFor(o.source), action: "TICK_FAILED", reason: clip(msg(e), 300) }).catch(() => undefined);
      return result;
    } finally {
      await st.releaseRunLease(runId, owner).catch(() => undefined);
    }
  }

  // ------------------------------------------------------------ the mailbox

  interface Match { runId: string; guestId: string | null }

  async function matchInbound(st: Store, mail: InboundMail, auto: "AUTO_REPLY" | "BOUNCE" | null): Promise<Match | null> {
    // 1. the reply token in To / Delivered-To / subject
    const hay = [...mail.to, ...mail.cc, ...mail.deliveredTo, mail.headers["to"] ?? "", mail.headers["delivered-to"] ?? "", mail.headers["x-original-to"] ?? "", mail.subject, mail.text];
    for (const h of hay) {
      if (!h) continue;
      let token: { shortCode: string; guestIdx: number } | null = null;
      try {
        token = engine.parseReplyToken(h);
      } catch {
        token = null;
      }
      if (!token) continue;
      const run = await st.getRunByShortCode(token.shortCode);
      if (!run) continue;
      const guests = await st.getGuests(run.runId);
      const g = guests.find((x) => x.idx === token.guestIdx);
      return { runId: run.runId, guestId: g?.guestId ?? null };
    }
    // 2. In-Reply-To / References against the Message-IDs we sent
    const refs = [mail.inReplyTo, ...mail.references].filter((x): x is string => Boolean(x));
    if (refs.length > 0) {
      const hit = (await st.findOutboundByProviderIds(refs)).find((x) => x.guestId);
      if (hit) return hit;
    }
    // bounces name the failed recipient in a header or in the report text
    if (auto === "BOUNCE") {
      const failed = [mail.headers["x-failed-recipients"] ?? "", ...(mail.text.match(/Final-Recipient:\s*rfc822;\s*([^\s]+)/gi) ?? [])]
        .join(" ").match(/[^\s<>;,"']+@[^\s<>;,"']+/g) ?? [];
      for (const addr of failed) {
        const found = await st.findOpenGuestsByEmail(addr);
        if (found.length === 1) return found[0] as Match;
      }
      for (const tok of mail.text.slice(0, 20_000).match(/[^\s<>"',;]*\+[a-z0-9]{6}-\d+@[^\s<>"',;]+/gi) ?? []) {
        let token: { shortCode: string; guestIdx: number } | null = null;
        try {
          token = engine.parseReplyToken(tok);
        } catch {
          token = null;
        }
        if (!token) continue;
        const run = await st.getRunByShortCode(token.shortCode);
        const g = run ? (await st.getGuests(run.runId)).find((x) => x.idx === token.guestIdx) : undefined;
        if (run && g) return { runId: run.runId, guestId: g.guestId };
      }
    }
    // 3. the sender's address among open runs. When the same address sits in several open events (a guest list that was reused),
    // a reply is most likely about the event named in its subject, else the newest one: a reply must never be lost.
    if (mail.from && auto !== "BOUNCE") {
      const found = await st.findOpenGuestsByEmail(mail.from);
      if (found.length === 1) return found[0] as Match;
      if (found.length > 1) {
        const withRun = await Promise.all(found.map(async (f) => ({ f, run: await st.getRun(f.runId) })));
        const subject = mail.subject.toLowerCase();
        const named = withRun.filter((x) => x.run && subject.includes(`[${x.run.eventId.toLowerCase()}]`));
        const pool = (named.length > 0 ? named : withRun).filter((x) => x.run);
        pool.sort((a, b) => (b.run?.startedAt ?? 0) - (a.run?.startedAt ?? 0));
        if (pool[0]) return pool[0].f as Match;
      }
    }
    return null;
  }

  /** Stores one inbound mail: matched to a guest (to be read), late, auto-reply, bounce, or unmatched. Idempotent. */
  async function handleInbound(st: Store, mail: InboundMail): Promise<"stored" | "duplicate" | "skipped"> {
    // Our own outgoing mail can land in the shared inbox (a guest whose address is the mailbox itself): never treat it as a reply.
    if (mail.messageId && (await st.findOutboundByProviderIds([mail.messageId])).length > 0) return "skipped";
    const providerId = mail.messageId ?? `<nomsgid.${mail.uid}.${normaliseEmail(mail.from)}.${mail.date ?? 0}@local>`;
    if (await st.inboundSeen(providerId)) return "duplicate";
    let auto: "AUTO_REPLY" | "BOUNCE" | null = null;
    try {
      auto = reader.detectAutoReply({ subject: mail.subject, body: mail.text, headers: mail.headers });
    } catch {
      auto = null;
    }
    const match = await matchInbound(st, mail, auto);
    const at = Math.min(deps.now(), mail.receivedAt ?? deps.now());
    const run = match ? await st.getRun(match.runId) : null;
    const to = mail.to[0] ?? mail.deliveredTo[0] ?? "";
    const body = mail.text.slice(0, MAX_REPLY_CHARS);
    const common = { to, from: mail.from, subject: mail.subject.slice(0, 300), body, providerMessageId: providerId, inReplyTo: mail.inReplyTo, at };

    if (!match || !run) {
      const r = await st.storeInbound({ ...common, runId: null, guestId: null, kind: auto === "BOUNCE" ? "BOUNCE" : "REPLY", status: auto ? "ignored" : "received", processed: true, late: false });
      if (!r.inserted) return "duplicate";
      await st.audit({ runId: null, actor: "system", action: "MAIL_UNMATCHED", reason: auto ? `Unmatched ${auto === "BOUNCE" ? "delivery failure" : "automatic reply"}` : "Mail that matches no run or guest is kept in the unmatched tray", detail: { from: mail.from, subject: clip(mail.subject, 120) } });
      return "stored";
    }
    const guest = match.guestId ? (await st.getGuests(run.runId)).find((g) => g.guestId === match.guestId) ?? null : null;
    if (auto === "BOUNCE") {
      const r = await st.storeInbound({ ...common, runId: run.runId, guestId: guest?.guestId ?? null, kind: "BOUNCE", status: "ignored", processed: true, late: false });
      if (!r.inserted) return "duplicate";
      if (guest && (await st.markBounced(run.runId, guest.guestId, at))) {
        await st.audit({ runId: run.runId, guestId: guest.guestId, actor: "system", action: "BOUNCE_RECORDED", reason: "The mail to this guest could not be delivered; no more reminders", detail: { messageId: r.message.id } });
      }
      return "stored";
    }
    if (auto === "AUTO_REPLY") {
      const r = await st.storeInbound({ ...common, runId: run.runId, guestId: guest?.guestId ?? null, kind: "REPLY", status: "ignored", processed: true, late: false });
      if (!r.inserted) return "duplicate";
      await st.audit({ runId: run.runId, guestId: guest?.guestId ?? null, actor: "system", action: "AUTO_REPLY_IGNORED", reason: "An automatic reply (out of office or similar) is not a reply", detail: { messageId: r.message.id } });
      return "stored";
    }
    if (!guest) {
      const r = await st.storeInbound({ ...common, runId: run.runId, guestId: null, kind: "REPLY", status: "received", processed: true, late: false });
      if (!r.inserted) return "duplicate";
      await st.audit({ runId: run.runId, actor: "system", action: "MAIL_UNMATCHED", reason: "The reply token names no guest of this run", detail: { messageId: r.message.id, from: mail.from } });
      return "stored";
    }
    const vAt = toVirtual(run, at);
    const late = run.phase !== "OPEN" || vAt >= run.closesAt;
    if ((await st.countInboundForGuest(run.runId, guest.guestId)) >= MAX_REPLIES_PER_GUEST) {
      const r = await st.storeInbound({ ...common, runId: run.runId, guestId: guest.guestId, kind: "REPLY", status: "ignored", processed: true, late });
      if (!r.inserted) return "duplicate";
      await st.audit({ runId: run.runId, guestId: guest.guestId, actor: "system", action: "REPLY_IGNORED", reason: `More than ${MAX_REPLIES_PER_GUEST} replies from one guest: the rest are ignored`, detail: { messageId: r.message.id } });
      return "stored";
    }
    const r = await st.storeInbound({ ...common, runId: run.runId, guestId: guest.guestId, kind: "REPLY", status: "received", processed: late, late });
    if (!r.inserted) return "duplicate";
    if (late) await st.audit({ runId: run.runId, guestId: guest.guestId, actor: "system", action: "REPLY_LATE", reason: "The reply arrived after the RSVP window closed: stored and shown, never counted", detail: { messageId: r.message.id } });
    return "stored";
  }

  /** Polls the shared mailbox once (global, not per run). Mail is marked read only after it has been stored. */
  async function pollInbox(st: Store, budgetMs: number, minIntervalMs: number, lazyGapMs = 0): Promise<{ stored: number; errors: string[]; skipped?: string }> {
    if (!inbox.configured) return { stored: 0, errors: [], skipped: "imap-not-configured" };
    // A page load or API read (a "lazy" tick) only polls the mailbox when no poll has succeeded recently: the scheduler polls
    // properly with a longer budget, and short lazy polls that time out must never get in its way.
    if (lazyGapMs > 0) {
      const last = await st.kvGet<{ at: number }>("imap_last_ok").catch(() => null);
      if (last && typeof last.at === "number" && deps.now() - last.at < lazyGapMs) return { stored: 0, errors: [], skipped: "recently-polled" };
    }
    const owner = randomUUID();
    const key = "imap_poll";
    if (!(await st.kvClaimLease(key, owner, deps.now(), Math.max(budgetMs + 15_000, 30_000)))) return { stored: 0, errors: [], skipped: "busy-or-throttled" };
    const errors: string[] = [];
    let stored = 0;
    let holdMs = minIntervalMs;
    try {
      const cursor = await st.kvGet<{ uidValidity: string; lastUid: number }>("imap_cursor");
      const fetched = await withTimeout(inbox.fetchNew(cursor, 100, Math.max(1_500, budgetMs - 2_500)), budgetMs);
      if (fetched.timedOut) {
        errors.push("Mailbox poll timed out");
        holdMs = Math.max(holdMs, 12_000);
        return { stored, errors };
      }
      const { mails, uidValidity } = fetched.value;
      await st.kvSet("imap_last_ok", { at: deps.now() }).catch(() => undefined);
      const done: number[] = [];
      for (const mail of mails) {
        try {
          const r = await handleInbound(st, mail);
          if (r === "stored") stored += 1;
          done.push(mail.uid);
        } catch (e) {
          if (isDbUnavailable(e)) throw e;
          errors.push(`Could not store mail uid ${mail.uid}: ${msg(e)}`);
          break; // keep order: retry from here next time
        }
      }
      if (done.length > 0) {
        const prior = cursor && cursor.uidValidity === uidValidity ? cursor.lastUid : 0;
        await st.kvSet("imap_cursor", { uidValidity, lastUid: Math.max(prior, ...done) });
        try {
          await inbox.markSeen(done.filter((u) => u > 0));
        } catch (e) {
          errors.push(`Could not mark mail as read: ${msg(e)}`);
        }
      }
      return { stored, errors };
    } catch (e) {
      if (isDbUnavailable(e)) throw e;
      errors.push(`Mailbox poll failed: ${msg(e)}`);
      holdMs = Math.max(holdMs, 12_000);
      await st.audit({ runId: null, actor: "system", action: "IMAP_POLL_FAILED", reason: clip(msg(e), 300) }).catch(() => undefined);
      return { stored, errors };
    } finally {
      // Keep the lock for the minimum interval so lazy ticks from many requests do not all open a connection.
      if (holdMs > 0) await st.kvClaimLease(key, owner, deps.now(), holdMs).catch(() => undefined);
      else await st.kvReleaseLease(key, owner).catch(() => undefined);
    }
  }

  // ------------------------------------------------------------ tick

  async function tickImpl(runId: string | undefined, source: "cron" | "lazy" | "api", budgetMs: number): Promise<TickSummary> {
    const summary: TickSummary = { runsChecked: 0, sent: 0, closed: 0, repliesRead: 0, errors: [] };
    if (runId !== undefined && !isUuid(runId)) return summary;
    const st = await store();
    const deadline = Date.now() + budgetMs;
    const minInterval = source === "lazy" ? deps.imapMinIntervalMs ?? 15_000 : deps.imapMinIntervalMs ?? 10_000;
    try {
      const p = await pollInbox(st, Math.min(budgetMs, source === "lazy" ? 4_000 : 20_000), minInterval, source === "lazy" ? deps.imapMinIntervalMs ?? 45_000 : 0);
      summary.errors.push(...p.errors);
    } catch (e) {
      if (isDbUnavailable(e)) throw e;
      summary.errors.push(`Mailbox poll failed: ${msg(e)}`);
    }
    const ids = runId ? [runId] : await st.listRunsNeedingWork();
    for (const id of ids) {
      if (Date.now() > deadline) break;
      const r = await processRun(st, id, { deadline, source });
      if (r.skipped) continue;
      summary.runsChecked += 1;
      summary.sent += r.sent;
      summary.repliesRead += r.repliesRead;
      if (r.closed) summary.closed += 1;
      summary.errors.push(...r.errors);
    }
    if (source === "cron") await st.pruneRateLimits(deps.now()).catch(() => undefined);
    return summary;
  }

  /** The lazy tick behind every read: bounded, throttled, and it never makes the read fail. */
  async function lazyTick(runId?: string): Promise<void> {
    const key = runId ?? "*";
    const throttle = deps.lazyThrottleMs ?? 1000;
    const last = lastLazy.get(key) ?? 0;
    if (throttle > 0 && Date.now() - last < throttle) return;
    lastLazy.set(key, Date.now());
    try {
      const r = await withTimeout(tickImpl(runId, "lazy", LAZY_BUDGET_MS), LAZY_HARD_LIMIT_MS);
      if (r.timedOut) throw new Error("The background tick took longer than the read could wait; it carries on in the background");
    } catch (e) {
      if (isDbUnavailable(e)) throw e;
      try {
        const st = await store();
        await st.audit({ runId: runId && isUuid(runId) ? runId : null, actor: "system", action: "TICK_FAILED", reason: clip(msg(e), 300) });
      } catch {
        // nothing more to do: the view is still returned
      }
    }
  }

  // ------------------------------------------------------------ views

  function nextDue(run: RunRecord, states: Record<string, GuestState>, vnow: number): number | null {
    if (run.phase !== "OPEN") return null;
    let next = run.closesAt;
    for (const k of [1, 2]) {
      const t = run.startedAt + k * run.reminderGapMs;
      if (t > vnow && t < run.closesAt && Object.values(states).some((s) => s.phase === "AWAITING" && s.remindersSent < k && !s.doNotContact && !s.bounced)) next = Math.min(next, t);
    }
    return next;
  }

  async function buildView(st: Store, run: RunRecord): Promise<RunView> {
    const ctx = await ctxOf(st, run.runId);
    const vnow = virtualNow(run);
    const counts = await st.runCounts(run.runId);
    const frozen = run.outcome && (run.phase === "CLOSED" || run.phase === "CLOSING") ? run.outcome : null;
    let states: Record<string, GuestState> = {};
    let outcome;
    if (frozen) {
      outcome = frozen;
    } else {
      states = await foldAll(st, run, ctx, vnow);
      outcome = engine.computeOutcome(run, ctx.records, states, vnow);
    }
    const { runId, shortCode, eventId, eventName, capacity, hostEmail, reminderGapMs, windowMs, startedAt, closesAt, mailMode, clockSpeed, phase, closedAt } = run;
    // Event-night check-in: only a closed run can have people arrive, so only then is the (extra) query made.
    const door = run.phase === "CLOSED" ? await st.listArrived(run.runId) : null;
    return {
      run: { runId, shortCode, eventId, eventName, capacity, hostEmail, reminderGapMs, windowMs, startedAt, closesAt, mailMode, clockSpeed, ...(run.details ? { details: run.details } : {}), phase, closedAt },
      now: vnow,
      outcome,
      final: run.phase === "CLOSED" && run.outcome ? run.outcome : null,
      warnings: run.warnings,
      counts: {
        guests: ctx.guests.length, emailsSent: counts.emailsSent, remindersSent: counts.remindersSent, clarificationsSent: counts.clarificationsSent,
        repliesReceived: counts.repliesReceived, bounced: counts.bounced, unmatchedReplies: counts.unmatchedReplies,
        ...(door ? { arrivedPeople: door.total } : {}),
      },
      ...(door ? { arrived: door.arrived } : {}),
      nextDueAt: nextDue(run, states, vnow),
      open: run.phase === "OPEN",
    };
  }

  // ------------------------------------------------------------ roster problem mail

  async function notifyRosterProblem(st: Store, eventId: string | undefined, hostEmail: string, errors: Issue[], warnings: Issue[]): Promise<boolean> {
    const host = normaliseEmail(hostEmail);
    // Reserved test domains never reach the internet, so they are not rate limited; real hosts are, to stop mail abuse.
    const hits = isSandboxAddress(host) ? 0 : await st.hitRateLimit(`roster_problem:${host}`, 3_600_000, deps.now());
    if (hits > ROSTER_PROBLEM_MAILS_PER_HOST_PER_HOUR) {
      await st.audit({ runId: null, actor: "system", action: "ROSTER_PROBLEM_NOT_SENT", reason: "Too many problem notices to this host address this hour", detail: { host } }).catch(() => undefined);
      return false;
    }
    const email = engine.renderRosterProblemEmail(eventId, errors, warnings);
    const q = await st.queueMessage({
      runId: null, guestId: null, kind: "ROSTER_PROBLEM", seq: 0, to: host, from: mailbox(), subject: email.subject, body: email.text, html: email.html,
      providerMessageId: newMessageId(), at: deps.now(),
    });
    if (q.status !== "queued") return false;
    const claimed = await st.claimMessage(q.id, deps.now(), CLAIM_TTL_MS);
    if (!claimed) return false;
    const audit: AuditInput[] = [];
    // The "run" is the upload that failed: its host is the only allowed recipient.
    const mode: MailMode = env().mailMode;
    const result = await deliverClaimed(st, claimed, { hostEmail: host, guestEmails: [], runMailMode: mode, audit, actor: "system" });
    if (result === "deferred") await st.cancelMessage(q.id, "Not sent: live mail is paused or the daily cap is used up");
    audit.push({ runId: null, actor: "system", action: "ROSTER_PROBLEM_EMAIL", reason: `Host told the file could not be processed (${result})`, detail: { host, eventId: eventId ?? null, errors: errors.length, result } });
    await st.audit(audit).catch(() => undefined);
    return result === "sent" || result === "sandboxed";
  }

  // ------------------------------------------------------------ public API

  async function submitRoster(input: SubmitInput): Promise<SubmitResult> {
    const fail = (status: 400 | 413 | 415 | 422 | 429 | 503, message: string, errors: Issue[], warnings: Issue[] = [], hostNotified = false): SubmitResult =>
      ({ ok: false, status, message, errors, warnings, hostNotified });
    let st: Store;
    try {
      st = await store();
    } catch (e) {
      if (isDbUnavailable(e)) return fail(503, e.message, [{ severity: "error", code: "DB_UNAVAILABLE", sheet: "File", message: e.message }]);
      throw e;
    }
    try {
      if (input.clientKey) {
        const hits = await st.hitRateLimit(`upload:${input.clientKey}`, 3_600_000, deps.now());
        if (hits > UPLOADS_PER_HOUR) {
          const m = `Too many uploads from this address (limit ${UPLOADS_PER_HOUR} per hour). Please wait a while and try again.`;
          return fail(429, m, [{ severity: "error", code: "RATE_LIMITED", sheet: "File", message: m }]);
        }
      }
      if (input.bytes.length > MAX_UPLOAD_BYTES) {
        const m = `The file is ${(input.bytes.length / 1048576).toFixed(1)} MB; the limit is 2 MB.`;
        return fail(413, m, [{ severity: "error", code: "TOO_LARGE", sheet: "File", message: m }]);
      }
      const v = await engine.parseAndValidateRoster(input.bytes);
      if (!v.ok) {
        const status = statusForErrors(v.errors);
        let hostNotified = false;
        if (v.hostEmail && isValidEmail(v.hostEmail)) hostNotified = await notifyRosterProblem(st, v.eventId, v.hostEmail, v.errors, v.warnings);
        const first = v.errors.slice(0, 3).map((x) => x.message).join(" ");
        const more = v.errors.length > 3 ? ` (and ${v.errors.length - 3} more problems)` : "";
        return fail(status, `The roster could not be processed. ${first}${more}`.trim(), v.errors, v.warnings, hostNotified);
      }

      const e = env();
      const { roster, warnings } = v;
      const speed = input.clockSpeed ?? 1;
      if (!Number.isFinite(speed) || speed < 1 || speed > 600) {
        const m = "clockSpeed must be a number from 1 to 600.";
        return fail(400, m, [{ severity: "error", code: "BAD_CLOCK_SPEED", message: m }], warnings);
      }
      if (speed > 1) {
        const everyone = [roster.event.hostEmail, ...roster.guests.map((g) => g.email)];
        if (!everyone.every(isSandboxAddress)) {
          const m = "The demo clock is only allowed when every address (host and guests) is on a reserved test domain such as example.com.";
          return fail(422, m, [{ severity: "error", code: "CLOCK_NOT_ALLOWED", message: m }], warnings);
        }
      }
      if ((await st.countActiveRuns()) >= e.maxActiveRuns) {
        const m = "Too many events are open at the moment. Please try again later.";
        return fail(429, m, [{ severity: "error", code: "TOO_MANY_ACTIVE_RUNS", message: m }], warnings);
      }
      const mailMode: MailMode = speed > 1 || e.mailMode === "sandbox" || input.mailMode === "sandbox" ? "sandbox" : "live";
      const startedAt = deps.now();
      const ev = roster.event;
      const run = await st.createRun({
        eventId: ev.eventId, eventName: ev.eventName, capacity: ev.venueCapacity, hostEmail: ev.hostEmail,
        reminderGapMinutes: ev.reminderGapMinutes, rsvpWindowMinutes: ev.rsvpWindowMinutes, startedAt,
        closesAt: startedAt + ev.rsvpWindowMinutes * 60_000, mailMode, clockSpeed: speed, source: input.source, ...(ev.details ? { details: ev.details } : {}),
        ...(input.clientKey ? { clientKey: input.clientKey } : {}), warnings, guests: roster.guests,
      });
      await st.audit({
        runId: run.runId, actor: "system", action: "RUN_CREATED", at: startedAt,
        reason: `Roster accepted: ${roster.guests.length} guests, capacity ${ev.venueCapacity}`,
        detail: { source: input.source, filename: input.filename ?? null, mailMode, clockSpeed: speed, warnings: warnings.length },
      });
      try {
        await processRun(st, run.runId, { deadline: Date.now() + LAZY_HARD_LIMIT_MS, source: "submit" });
      } catch (err) {
        if (isDbUnavailable(err)) throw err;
        await st.audit({ runId: run.runId, actor: "system", action: "TICK_FAILED", reason: clip(msg(err), 300) }).catch(() => undefined);
      }
      const counts = await st.runCounts(run.runId);
      return { ok: true, runId: run.runId, eventId: ev.eventId, guestCount: roster.guests.length, warnings, firstEmailsSent: counts.emailsSent, mailMode };
    } catch (err) {
      if (isDbUnavailable(err)) return fail(503, err.message, [{ severity: "error", code: "DB_UNAVAILABLE", sheet: "File", message: err.message }]);
      throw err;
    }
  }

  async function validateOnly(bytes: Uint8Array): Promise<ValidateReport> {
    if (bytes.length > MAX_UPLOAD_BYTES) {
      return { ok: false, errors: [{ severity: "error", code: "TOO_LARGE", sheet: "File", message: `The file is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is 2 MB.` }], warnings: [] };
    }
    const v = await engine.parseAndValidateRoster(bytes);
    if (!v.ok) return { ok: false, errors: v.errors, warnings: v.warnings, ...(v.eventId ? { eventId: v.eventId } : {}) };
    return { ok: true, errors: [], warnings: v.warnings, eventId: v.roster.event.eventId, guestCount: v.roster.guests.length, ...(v.roster.event.details ? { details: v.roster.event.details } : {}) };
  }

  async function getRunView(runId: string, opts: { tick?: boolean } = {}): Promise<RunView | null> {
    if (!isUuid(runId)) return null;
    const st = await store();
    const first = await st.getRun(runId);
    if (!first) return null;
    if (opts.tick !== false && first.phase !== "CANCELLED") await lazyTick(runId);
    const run = (await st.getRun(runId)) ?? first;
    return buildView(st, run);
  }

  async function listRuns(opts: { limit?: number; tick?: boolean } = {}): Promise<RunSummary[]> {
    const st = await store();
    if (opts.tick !== false) await lazyTick(undefined);
    const runs = await st.listRuns(opts.limit ?? 50);
    const counts = await st.guestCounts(runs.map((r) => r.runId));
    const out: RunSummary[] = new Array<RunSummary>(runs.length);
    await mapPool(runs.map((r, i) => ({ r, i })), 5, async ({ r, i }) => {
      let headcount = 0;
      if (r.outcome && (r.phase === "CLOSED" || r.phase === "CLOSING")) headcount = r.outcome.totalHeadcount;
      else if (r.phase === "OPEN") {
        try {
          const ctx = await ctxOf(st, r.runId);
          const vnow = virtualNow(r);
          headcount = engine.computeOutcome(r, ctx.records, await foldAll(st, r, ctx, vnow), vnow).totalHeadcount;
        } catch {
          headcount = 0;
        }
      }
      out[i] = {
        runId: r.runId, eventId: r.eventId, eventName: r.eventName, phase: r.phase, startedAt: r.startedAt, closesAt: r.closesAt,
        capacity: r.capacity, guests: counts[r.runId] ?? 0, headcount, mailMode: r.mailMode,
      };
    });
    return out;
  }

  async function getFinal(runId: string, opts: { tick?: boolean } = {}): Promise<null | { closed: false } | { closed: true; final: FinalOutcome }> {
    if (!isUuid(runId)) return null;
    const st = await store();
    const first = await st.getRun(runId);
    if (!first) return null;
    if (opts.tick !== false && first.phase !== "CANCELLED") await lazyTick(runId);
    const run = (await st.getRun(runId)) ?? first;
    return run.phase === "CLOSED" && run.outcome ? { closed: true, final: run.outcome } : { closed: false };
  }

  async function getMessages(runId: string, f: { direction?: "OUT" | "IN"; guestId?: string; html?: boolean } = {}): Promise<MessageRecord[] | null> {
    if (!isUuid(runId)) return null;
    const st = await store();
    if (!(await st.getRun(runId))) return null;
    return (await st.listMessages(runId, f)).map((m) => toMessageRecord(m, f.html === true));
  }

  async function ingestReply(runId: string, i: IngestInput): Promise<IngestResult> {
    if (!isUuid(runId)) return { ok: false, status: 404, message: "No such event." };
    if (typeof i.body !== "string") return { ok: false, status: 400, message: "A reply needs a text body." };
    const st = await store();
    const run = await st.getRun(runId);
    if (!run) return { ok: false, status: 404, message: "No such event." };
    if (i.clientKey) {
      const hits = await st.hitRateLimit(`reply:${i.clientKey}`, 60_000, deps.now());
      if (hits > REPLIES_PER_MINUTE) return { ok: false, status: 429, message: "Too many replies from this address; slow down." };
    }
    if (i.body.length > 200_000) return { ok: false, status: 400, message: "The reply is too long." };
    const ctx = await ctxOf(st, runId);

    // who wrote it
    let guest: GuestDb | undefined;
    if (i.guestId !== undefined && i.guestId !== "") {
      guest = ctx.byId.get(i.guestId);
      if (!guest) return { ok: false, status: 404, message: `This event has no guest "${clip(i.guestId, 40)}".` };
    }
    if (!guest) {
      for (const h of [i.to, i.subject, i.headers?.["to"], i.headers?.["delivered-to"]]) {
        if (!h) continue;
        let token: { shortCode: string; guestIdx: number } | null = null;
        try {
          token = engine.parseReplyToken(h);
        } catch {
          token = null;
        }
        if (token && token.shortCode === run.shortCode) {
          guest = ctx.guests.find((g) => g.idx === token.guestIdx);
          if (guest) break;
        }
      }
    }
    if (!guest && i.from) {
      const found = await st.findGuestsByEmailInRun(runId, i.from);
      if (found.length === 1) guest = found[0];
    }

    const realAt = i.at !== undefined && Number.isFinite(i.at) ? Math.min(toReal(run, i.at), deps.now() + 5 * 60_000) : deps.now();
    const headers = Object.fromEntries(Object.entries(i.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    let auto: "AUTO_REPLY" | "BOUNCE" | null = null;
    try {
      auto = reader.detectAutoReply({ ...(i.subject ? { subject: i.subject } : {}), body: i.body, headers });
    } catch {
      auto = null;
    }
    const providerId = i.messageId?.trim() ? i.messageId.trim() : `<api.${randomUUID()}@curtain-call.local>`;
    const common = {
      runId, to: i.to ?? "", from: normaliseEmail(i.from ?? "") || (guest ? normaliseEmail(guest.email) : ""), subject: (i.subject ?? "").slice(0, 300),
      body: i.body.slice(0, MAX_REPLY_CHARS), providerMessageId: providerId, inReplyTo: i.inReplyTo?.trim() || null, at: realAt,
    };

    if (auto) {
      const r = await st.storeInbound({ ...common, guestId: guest?.guestId ?? null, kind: auto === "BOUNCE" ? "BOUNCE" : "REPLY", status: "ignored", processed: true, late: false });
      if (r.inserted && auto === "BOUNCE" && guest && (await st.markBounced(runId, guest.guestId, realAt))) {
        await st.audit({ runId, guestId: guest.guestId, actor: "api", action: "BOUNCE_RECORDED", reason: "The mail to this guest could not be delivered; no more reminders", detail: { messageId: r.message.id } });
      } else if (r.inserted) {
        await st.audit({ runId, guestId: guest?.guestId ?? null, actor: "api", action: "AUTO_REPLY_IGNORED", reason: "An automatic reply is not a reply", detail: { messageId: r.message.id } });
      }
      return { ok: true, matched: false, reason: auto };
    }
    if (!guest) {
      const r = await st.storeInbound({ ...common, guestId: null, kind: "REPLY", status: "received", processed: true, late: false });
      if (r.inserted) await st.audit({ runId, actor: "api", action: "MAIL_UNMATCHED", reason: "The reply could not be matched to a guest of this event", detail: { messageId: r.message.id, from: common.from } });
      return { ok: true, matched: false, reason: "UNMATCHED" };
    }
    if (run.phase === "CANCELLED") {
      const r = await st.storeInbound({ ...common, guestId: guest.guestId, kind: "REPLY", status: "received", processed: true, late: true });
      if (r.inserted) await st.audit({ runId, guestId: guest.guestId, actor: "api", action: "REPLY_LATE", reason: "The event was cancelled: reply stored, not counted", detail: { messageId: r.message.id } });
      return { ok: true, matched: false, reason: "RUN_CLOSED" };
    }
    if ((await st.countInboundForGuest(runId, guest.guestId)) >= MAX_REPLIES_PER_GUEST && !(await st.findInboundByProviderId(runId, providerId))) {
      return { ok: false, status: 429, message: `This guest has already sent ${MAX_REPLIES_PER_GUEST} replies; no more are accepted.` };
    }
    const late = run.phase !== "OPEN" || toVirtual(run, realAt) >= run.closesAt;
    const stored = await st.storeInbound({ ...common, guestId: guest.guestId, kind: "REPLY", status: "received", processed: late, late });
    if (!stored.inserted) {
      const prior = stored.message;
      const reading = prior ? await st.getReadingForMessage(prior.id) : null;
      return { ok: true, matched: true, guestId: guest.guestId, intent: reading?.reading.intent ?? (prior?.late ? "LATE" : "PENDING"), late: prior?.late ?? late, duplicate: true };
    }
    if (late) {
      await st.audit({ runId, guestId: guest.guestId, actor: "api", action: "REPLY_LATE", reason: "The reply arrived after the RSVP window closed: stored and shown, never counted", detail: { messageId: stored.message.id } });
      let intent = "UNCLEAR";
      try {
        intent = reader.readWithRules({ guestName: guest.name, isVip: guest.vip, replyText: safeStrip(i.body).slice(0, 4000), afterClarification: false }).intent;
      } catch {
        intent = "UNCLEAR";
      }
      return { ok: true, matched: true, guestId: guest.guestId, intent, late: true, duplicate: false };
    }
    let intent = "PENDING";
    try {
      const r = await processInbound(st, run, ctx, stored.message, "api");
      if (r.kind === "read") intent = r.reading.intent;
      else if (r.kind === "ignored") return { ok: true, matched: false, reason: "AUTO_REPLY" };
      else if (r.kind === "late") return { ok: true, matched: true, guestId: guest.guestId, intent: "LATE", late: true, duplicate: false };
    } catch (err) {
      if (isDbUnavailable(err)) throw err;
      // The reply is stored; the next tick reads it. The caller still gets an answer.
      await st.audit({ runId, guestId: guest.guestId, actor: "api", action: "READ_FAILED", reason: clip(msg(err), 300) }).catch(() => undefined);
    }
    // Let anything this reply makes due (a clarifying question) go out now; failures never reach the caller.
    if (deps.tickAfterIngest !== false) await lazyTick(runId).catch(() => undefined);
    return { ok: true, matched: true, guestId: guest.guestId, intent, late: false, duplicate: false };
  }

  async function closeRunNow(runId: string): Promise<{ ok: boolean; message?: string }> {
    if (!isUuid(runId)) return { ok: false, message: "No such event." };
    let st: Store;
    try {
      st = await store();
    } catch (e) {
      if (isDbUnavailable(e)) return { ok: false, message: e.message };
      throw e;
    }
    const run = await st.getRun(runId);
    if (!run) return { ok: false, message: "No such event." };
    if (run.phase !== "OPEN") return { ok: false, message: `This event is already ${run.phase.toLowerCase()}.` };
    const vnow = virtualNow(run);
    await st.moveCloseTime(runId, vnow);
    await st.audit({ runId, actor: "host", action: "CLOSE_NOW", reason: "The host closed the RSVP window early", at: deps.now(), detail: { at: vnow } });
    let phase = run.phase as string;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const s = await tickImpl(runId, "api", LAZY_BUDGET_MS);
      phase = (await st.getRun(runId))?.phase ?? phase;
      if (phase !== "OPEN") break;
      if (s.runsChecked === 0) await sleep(400);
    }
    return { ok: true, message: phase === "OPEN" ? "Closing has been requested and will finish on the next tick." : `The event is now ${phase.toLowerCase()}.` };
  }

  async function cancelRun(runId: string): Promise<{ ok: boolean; message?: string }> {
    if (!isUuid(runId)) return { ok: false, message: "No such event." };
    let st: Store;
    try {
      st = await store();
    } catch (e) {
      if (isDbUnavailable(e)) return { ok: false, message: e.message };
      throw e;
    }
    const run = await st.getRun(runId);
    if (!run) return { ok: false, message: "No such event." };
    if (run.phase !== "OPEN") return { ok: false, message: `This event is already ${run.phase.toLowerCase()} and cannot be cancelled.` };
    if (!(await st.cancelRun(runId, deps.now()))) return { ok: false, message: "The event just changed state; try again." };
    await st.audit({ runId, actor: "host", action: "RUN_CANCELLED", reason: "The host cancelled the event: nothing more is sent", at: deps.now() });
    return { ok: true, message: "The event was cancelled. Nothing more will be sent." };
  }

  async function hostOverride(runId: string, guestId: string, seats: number, reason: string): Promise<{ ok: boolean; message?: string }> {
    if (!isUuid(runId)) return { ok: false, message: "No such event." };
    const why = typeof reason === "string" ? reason.trim() : "";
    if (why.length < 3) return { ok: false, message: "A reason is required (at least a few words)." };
    if (!Number.isInteger(seats) || seats < 1 || seats > 60) return { ok: false, message: "Seats must be a whole number from 1 to 60." };
    let st: Store;
    try {
      st = await store();
    } catch (e) {
      if (isDbUnavailable(e)) return { ok: false, message: e.message };
      throw e;
    }
    const run = await st.getRun(runId);
    if (!run) return { ok: false, message: "No such event." };
    if (run.phase !== "OPEN" || virtualNow(run) >= run.closesAt) return { ok: false, message: "The RSVP window is over: the count can no longer be changed." };
    const guest = (await st.getGuests(runId)).find((g) => g.guestId === guestId);
    if (!guest) return { ok: false, message: `This event has no guest "${clip(String(guestId), 40)}".` };
    const ok = await st.addOverride(runId, guestId, seats, why.slice(0, 300), deps.now(), [{
      runId, guestId, actor: "host", action: "HOST_OVERRIDE", reason: why.slice(0, 300), at: deps.now(), detail: { seats },
    }]);
    return ok ? { ok: true, message: `${guest.name} is now counted with ${seats} seat${seats === 1 ? "" : "s"}.` } : { ok: false, message: "The RSVP window just closed: the count can no longer be changed." };
  }

  /**
   * Event-night check-in. Sets the ABSOLUTE number of people of a party who have arrived (0 up to the seats the party holds),
   * only for a guest whose final status is ATTENDING and only once the run is CLOSED. Idempotent (an unchanged count writes
   * nothing), recorded in the audit log (actor "host", action CHECKIN) and safe under concurrent taps (last write wins, never
   * beyond the seats or below zero). It never touches seating, the Final headcount, a limit or the mail queue.
   * A database outage throws DbUnavailableError, like every other read and write.
   */
  async function checkIn(runId: string, guestId: string, arrived: number | "all", opts: { reason?: string } = {}): Promise<CheckInResult> {
    const fail = (status: 404 | 409 | 422, code: Extract<CheckInResult, { ok: false }>["code"], message: string): CheckInResult => ({ ok: false, status, code, message });
    if (!isUuid(runId)) return fail(404, "RUN_NOT_FOUND", "No such event.");
    const gid = typeof guestId === "string" ? guestId.trim() : "";
    if (gid === "") return fail(404, "GUEST_NOT_FOUND", "Say which guest arrived (guest_id).");
    if (arrived !== "all" && (typeof arrived !== "number" || !Number.isInteger(arrived) || arrived < 0 || arrived > 1000)) {
      return fail(422, "BAD_COUNT", "arrived must be a whole number, 0 or more.");
    }
    const st = await store();
    const r = await st.setArrived(runId, gid, arrived, { atMs: deps.now(), reason: opts.reason });
    if (r.ok) return { ok: true, guestId: r.guestId, name: r.name, arrived: r.after, before: r.before, seats: r.seats, changed: r.changed, totalArrived: r.totalArrived, totalExpected: r.totalExpected };
    switch (r.code) {
      case "RUN_NOT_FOUND": return fail(404, "RUN_NOT_FOUND", "No such event.");
      case "GUEST_NOT_FOUND": return fail(404, "GUEST_NOT_FOUND", `This event has no guest "${clip(gid, 40)}".`);
      case "NOT_CLOSED":
        return fail(409, "NOT_CLOSED", r.phase === "CANCELLED"
          ? "This event was cancelled, so there is nothing to check guests in to."
          : "Check-in opens once the RSVP window has closed and the final headcount is set. This event is still " + (r.phase === "CLOSING" ? "closing" : "open") + ".");
      case "NOT_ATTENDING":
        return fail(409, "NOT_ATTENDING", `${clip(r.name ?? gid, 60)} is not attending (${(r.status ?? "not on the final list").toLowerCase().replace("_", " ")}), so cannot be checked in.`);
      case "BAD_COUNT":
        return fail(422, "BAD_COUNT", `arrived must be a whole number from 0 to ${r.seats ?? 0} (${clip(r.name ?? gid, 60)} holds ${r.seats ?? 0} ${r.seats === 1 ? "seat" : "seats"}).`);
    }
  }

  async function tick(runId?: string): Promise<TickSummary> {
    return tickImpl(runId, "cron", 45_000);
  }

  async function health(): Promise<HealthReport> {
    const e = env();
    let db = false;
    if (dbMode(e) !== "none") {
      try {
        const st = await store();
        const r = await withTimeout(st.ping(), 3_000);
        db = !r.timedOut && r.value;
      } catch {
        db = false;
      }
    }
    return { ok: db, db, ai: Boolean(e.geminiApiKey), mail: { mode: e.mailMode, smtp: smtpConfigured(e), imap: imapConfigured(e) }, commit: e.commit };
  }

  /** The decision log of a run, newest first (extension). */
  async function getAudit(runId: string, limit = 500): Promise<AuditRecord[] | null> {
    if (!isUuid(runId)) return null;
    const st = await store();
    if (!(await st.getRun(runId))) return null;
    return st.listAudit(runId, limit);
  }

  /** Mail that matched no run, and roster-problem notices (extension). */
  async function listUnmatchedMail(limit = 100): Promise<MessageRecord[]> {
    const st = await store();
    return (await st.listOrphanMessages(limit)).map((m) => toMessageRecord(m));
  }

  /** The "Needs you" inbox (extension, read only): ranked things a person should act on, across recent events. Never sends anything. */
  async function getAttention(opts: { tick?: boolean; limit?: number } = {}): Promise<AttentionResult> {
    const st = await store();
    const slim = (m: StoredMessage) => ({ id: m.id, runId: m.runId, guestId: m.guestId, direction: m.direction, kind: m.kind, status: m.status, at: m.at, ...(m.error ? { error: m.error } : {}) });
    return gatherAttention(
      {
        now: () => deps.now(),
        listRuns: async (limit) => (await st.listRuns(limit)).map((r) => ({ runId: r.runId, phase: r.phase })),
        buildView: async (runId) => {
          const run = await st.getRun(runId);
          return run ? buildView(st, run) : null;
        },
        outboundTrouble: async (ids) => (await st.listOutboundTrouble(ids)).map(slim),
        unmatched: async () => (await st.listOrphanMessages(100)).filter((m) => m.direction === "IN").map(slim),
        ...(opts.tick !== false ? { tick: () => lazyTick(undefined) } : {}),
      },
      { limit: opts.limit },
    );
  }

  // Guest RSVP link (beyond the brief): the logic lives in src/lib/rsvp/core.ts and feeds the same processInbound as an email reply.
  const rsvp = createRsvpApi({
    now: () => deps.now(), env, store, tickAfter: deps.tickAfterIngest !== false,
    guestsOf: async (st, runId) => (await ctxOf(st, runId)).guests,
    processInbound: async (st, run, guests, m, preset) => {
      const ctx: RunCtx = { guests, byId: new Map(guests.map((g) => [g.guestId, g])), records: guests.map((g) => ({ guestId: g.guestId, name: g.name, email: g.email, vip: g.vip, idx: g.idx })) };
      return processInbound(st, run, ctx, m, "api", preset);
    },
    lazyTick: (runId) => lazyTick(runId),
    replyAddress: (run, guest) => engine.makeReplyAddress(mailbox(), run.shortCode, guest.idx),
  });

  return { submitRoster, validateOnly, getRunView, listRuns, getFinal, getMessages, ingestReply, closeRunNow, cancelRun, hostOverride, checkIn, tick, health, getAudit, listUnmatchedMail, getAttention, getRsvpState: rsvp.getState, submitRsvp: rsvp.submit, getRsvpCalendar: rsvp.getCalendar };
}

export type Service = ReturnType<typeof createService>;

// ---------------------------------------------------------------- default wiring (real engine, reader, store, mail)

let defaultService: Service | null = null;
const svc = (): Service => (defaultService ??= createService(defaultDeps()));

/** Tests and hot reload: forget the memoised default service (it is rebuilt from the current environment). */
export function resetDefaultService(): void {
  defaultService = null;
}

export async function submitRoster(i: SubmitInput): Promise<SubmitResult> { return svc().submitRoster(i); }
export async function validateOnly(bytes: Uint8Array): Promise<ValidateReport> { return svc().validateOnly(bytes); }
export async function getRunView(runId: string, opts?: { tick?: boolean }): Promise<RunView | null> { return svc().getRunView(runId, opts); }
export async function listRuns(opts?: { limit?: number; tick?: boolean }): Promise<RunSummary[]> { return svc().listRuns(opts); }
/** null when the run does not exist; { closed:false } while open; the frozen FinalOutcome once closed. */
export async function getFinal(runId: string, opts?: { tick?: boolean }): Promise<null | { closed: false } | { closed: true; final: FinalOutcome }> { return svc().getFinal(runId, opts); }
export async function getMessages(runId: string, f?: { direction?: "OUT" | "IN"; guestId?: string; html?: boolean }): Promise<MessageRecord[] | null> { return svc().getMessages(runId, f); }
export async function ingestReply(runId: string, i: IngestInput): Promise<IngestResult> { return svc().ingestReply(runId, i); }
export async function closeRunNow(runId: string): Promise<{ ok: boolean; message?: string }> { return svc().closeRunNow(runId); }
export async function cancelRun(runId: string): Promise<{ ok: boolean; message?: string }> { return svc().cancelRun(runId); }
/** Host's call on a silent VIP (or anyone): count them with `seats` seats. Before close only. Recorded in the audit. */
export async function hostOverride(runId: string, guestId: string, seats: number, reason: string): Promise<{ ok: boolean; message?: string }> { return svc().hostOverride(runId, guestId, seats, reason); }
/** Event-night check-in: set how many people of a party are at the door ("all" = every seat). Closed runs, attending guests only. No mail. */
export async function checkIn(runId: string, guestId: string, arrived: number | "all", opts?: { reason?: string }): Promise<CheckInResult> { return svc().checkIn(runId, guestId, arrived, opts); }
/** Process one run (by id) or all open runs: poll the inbox, read replies, send what is due, close what is due. */
export async function tick(runId?: string): Promise<TickSummary> { return svc().tick(runId); }
export async function health(): Promise<HealthReport> { return svc().health(); }
/** Extensions: the decision log, and mail that matched no run. */
export async function getAudit(runId: string, limit?: number): Promise<AuditRecord[] | null> { return svc().getAudit(runId, limit); }
export async function listUnmatchedMail(limit?: number): Promise<MessageRecord[]> { return svc().listUnmatchedMail(limit); }
/** The "Needs you" inbox: what a person should act on, ranked by urgency (read only). */
export async function getAttention(opts?: { tick?: boolean; limit?: number }): Promise<AttentionResult> { return svc().getAttention(opts); }
export type { AttentionResult };
/** Guest RSVP link: what one guest's page shows (nothing about anyone else), and taking their answer through the same path as an email reply. */
export async function getRsvpState(token: string): Promise<RsvpStateResult> { return svc().getRsvpState(token); }
export async function submitRsvp(token: string, form: unknown, opts?: { clientKey?: string }): Promise<RsvpSubmitResult> { return svc().submitRsvp(token, form, opts); }
/** The guest's calendar file (.ics). Only for an event that has a date. */
export async function getRsvpCalendar(token: string): Promise<RsvpCalendarResult> { return svc().getRsvpCalendar(token); }
export type { RsvpStateResult, RsvpSubmitResult };

export { DbUnavailableError, isDbUnavailable };
