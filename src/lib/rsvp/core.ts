/**
 * The guest RSVP link: read the state of one guest's page and take their answer.
 *
 * This file owns NO rules. A form answer becomes a structured Reading (confidence 1, source "api") and goes through the
 * service's own `processInbound`, exactly where a reply the model has read would go: it is stored as an inbound message,
 * saved as a reading, audited, and do-not-contact is set or cleared the same way. So VIPs first, whole parties, at most
 * two reminders, one clarification, nobody emailed after declining, one Final headcount and never the caterer all hold
 * for a form answer for the same reason they hold for an email answer. It sends no email of its own.
 */
import { createHash, randomUUID } from "node:crypto";
import type { EventDetails, Issue, Reading } from "../types";
import { MIN_CONFIDENCE } from "../types";
import { normaliseEmail } from "../addresses";
import type { AppEnv } from "../env";
import { type AuditInput, type GuestDb, type RunRecord, type Store, type StoredMessage } from "../db/store";
import { isDbUnavailable } from "../db/port";
import { formatIst, cleanInline } from "../engine/util";
import { detailLines, hasCalendarInvite, hasEventDetails, type DetailLine } from "../engine/event-details";
import { inviteFor } from "../app/invite";
import { toVirtual } from "../app/history";
import { deriveRsvpSecret, rsvpUrlFor, verifyRsvpToken } from "./token";
import { parseRsvpForm, readingFromForm, summariseRsvp, type CleanRsvp, type RsvpComing } from "./form";

export type RsvpPageState = "open" | "closed" | "cancelled" | "invalid" | "unavailable";

export interface RsvpAnswer {
  coming: RsvpComing | null;
  extraSeats: number;
  /** People with each requirement. "other" carries the guest's own words in `note`. */
  dietary: { label: string; count: number; note?: string }[];
  optedOut: boolean;
}

export interface RsvpStateResult {
  ok: boolean;
  state: RsvpPageState;
  message?: string;
  eventName?: string;
  eventId?: string;
  guestName?: string;
  /** Epoch ms. */
  closesAt?: number;
  /** "5:45 pm IST on 29 Nov", floored to the minute. */
  closesAtLabel?: string;
  currentAnswer?: RsvpAnswer;
  /** closed and cancelled only: what to tell the guest. */
  lateMessage?: string;
  /** Optional when and where. Absent when the event has none, or when this guest declined (or was not seated, once closed). */
  details?: EventDetails;
  /** The same, as labelled one-line values ready to show (When, Where, Dress code, Note). */
  detailLines?: DetailLine[];
  /** Present only when the event has a date: where the guest's calendar file is. */
  calendarUrl?: string;
}

export type RsvpCalendarResult =
  | { ok: true; filename: string; content: string }
  | { ok: false; status: 404 | 503 };

export type RsvpSubmitResult =
  | { ok: true; state: "open"; message: string; answer: RsvpAnswer; closesAt: number; closesAtLabel: string }
  | { ok: false; status: 404 | 410 | 422 | 429 | 503; state: RsvpPageState; message: string; errors: Issue[]; lateMessage?: string };

const TOKEN_PER_MINUTE = 20;
const CLIENT_PER_MINUTE = 60;
const MAX_REPLIES_PER_GUEST = 25;
const FALLBACK_MAILBOX = "rsvp@curtain-call.example";

const UNAVAILABLE = "Online answers are not switched on for this event. Please just reply to the email you received.";
const INVALID = "This link is not valid. Please use the link in your invitation email, or simply reply to that email.";

/** The rsvp secret for this environment, or null when the feature is off. */
export const rsvpSecretOf = (e: AppEnv): string | null => deriveRsvpSecret(e.rsvpSecret, e.cronSecret);

/** The personal link for one guest, or undefined when APP_URL or the secret is missing (the email then carries no link). */
export function rsvpLinkFor(e: AppEnv, runId: string, guestId: string): string | undefined {
  return rsvpUrlFor(e.appUrl, rsvpSecretOf(e), runId, guestId) ?? undefined;
}

export interface RsvpHost {
  now: () => number;
  env: () => AppEnv;
  store: () => Promise<Store>;
  /** True under tests that do not want the follow-up tick. */
  tickAfter: boolean;
  guestsOf: (st: Store, runId: string) => Promise<GuestDb[]>;
  /** The service's own reader-and-saver for one stored inbound message; `preset` replaces the model's reading. */
  processInbound: (st: Store, run: RunRecord, guests: GuestDb[], m: StoredMessage, preset: Reading) => Promise<{ kind: "read" | "late" | "ignored" | "skipped" }>;
  lazyTick: (runId: string) => Promise<void>;
  replyAddress: (run: RunRecord, guest: GuestDb) => string;
}

const sha = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 32);

function answerOfReading(r: Reading | null): RsvpAnswer {
  const none: RsvpAnswer = { coming: null, extraSeats: 0, dietary: [], optedOut: false };
  if (!r) return none;
  if (r.intent === "OPT_OUT") return { coming: "no", extraSeats: 0, dietary: [], optedOut: true };
  if (r.confidence < MIN_CONFIDENCE || r.intent === "UNCLEAR") return { ...none, coming: "unsure" };
  if (r.intent === "DECLINING") return { coming: "no", extraSeats: 0, dietary: [], optedOut: false };
  if (r.intent === "COMING") {
    const n = r.extraSeats;
    const extra = typeof n === "number" && Number.isInteger(n) && n >= 0 && !r.extraSeatsAmbiguous ? Math.min(n, 6) : 0;
    return {
      coming: "yes", extraSeats: extra, optedOut: false,
      dietary: r.dietary.map((d) => ({ label: d.label, count: d.count, ...(d.note ? { note: d.note } : {}) })),
    };
  }
  return none;
}

const answerOfForm = (v: CleanRsvp): RsvpAnswer => answerOfReading(readingFromForm(v));

export function createRsvpApi(h: RsvpHost) {
  const closedMessage = (run: RunRecord, cancelled: boolean): string =>
    cancelled
      ? `${cleanInline(run.eventName, 100)} has been cancelled, so answers are no longer being collected. Your host will be in touch if anything changes.`
      : `The RSVP window for ${cleanInline(run.eventName, 100)} closed at ${formatIst(run.closesAt)}. Your answer can no longer be changed here. If something has changed, please tell your host directly.`;

  /** The page state for one token. Reveals nothing about any other guest. Never throws for a bad token. */
  async function getState(token: string): Promise<RsvpStateResult> {
    const secret = rsvpSecretOf(h.env());
    if (!secret) return { ok: false, state: "unavailable", message: UNAVAILABLE };
    const id = verifyRsvpToken(secret, token);
    if (!id) return { ok: false, state: "invalid", message: INVALID };
    const st = await h.store();
    const run = await st.getRun(id.runId);
    const guest = run ? (await h.guestsOf(st, id.runId)).find((g) => g.guestId === id.guestId) : undefined;
    if (!run || !guest) return { ok: false, state: "invalid", message: INVALID };

    const base = {
      eventName: cleanInline(run.eventName, 120), eventId: run.eventId, guestName: cleanInline(guest.name, 80),
      closesAt: run.closesAt, closesAtLabel: formatIst(run.closesAt),
    };
    // The when-and-where block: shown to everyone except a guest who declined (and, once closed, only to a seated guest).
    const detailsOf = (show: boolean): { details?: EventDetails; detailLines?: DetailLine[]; calendarUrl?: string } =>
      show && hasEventDetails(run.details)
        ? { details: run.details, detailLines: detailLines(run.details), ...(hasCalendarInvite(run.details) ? { calendarUrl: `/api/rsvp/${encodeURIComponent(token)}/calendar` } : {}) }
        : {};
    if (run.phase === "CANCELLED") return { ok: true, state: "cancelled", ...base, lateMessage: closedMessage(run, true) };
    if (run.phase !== "OPEN" || toVirtual(run, h.now()) >= run.closesAt) {
      const seated = run.outcome?.rows.find((r) => r.guestId === guest.guestId)?.status === "ATTENDING";
      return { ok: true, state: "closed", ...base, lateMessage: closedMessage(run, false), ...detailsOf(seated) };
    }

    // What the guest last told us (by any route): the newest stored reply that has a reading.
    let current: RsvpAnswer | undefined;
    const replies = (await st.listMessages(run.runId, { direction: "IN", guestId: guest.guestId })).filter((m) => m.status === "received" && !m.late);
    for (const m of [...replies].reverse().slice(0, 6)) {
      const rd = await st.getReadingForMessage(m.id);
      if (rd) {
        current = answerOfReading(rd.reading);
        break;
      }
    }
    return { ok: true, state: "open", ...base, ...(current ? { currentAnswer: current } : {}), ...detailsOf(current?.coming !== "no") };
  }

  /** The guest's .ics file. 404 for a bad token, an unknown guest, a cancelled event, or an event with no date. */
  async function getCalendar(token: string): Promise<RsvpCalendarResult> {
    const secret = rsvpSecretOf(h.env());
    if (!secret) return { ok: false, status: 503 };
    const id = verifyRsvpToken(secret, token);
    if (!id) return { ok: false, status: 404 };
    const st = await h.store();
    const run = await st.getRun(id.runId);
    const guest = run ? (await h.guestsOf(st, id.runId)).find((g) => g.guestId === id.guestId) : undefined;
    if (!run || !guest || run.phase === "CANCELLED") return { ok: false, status: 404 };
    const invite = inviteFor(run, guest.guestId, run.startedAt);
    return invite ? { ok: true, filename: invite.filename, content: invite.content } : { ok: false, status: 404 };
  }

  /** Takes one form answer. Validates strictly, then feeds the same path as an email reply. Never throws for bad input. */
  async function submit(token: string, form: unknown, opts: { clientKey?: string } = {}): Promise<RsvpSubmitResult> {
    const fail = (status: 404 | 410 | 422 | 429 | 503, state: RsvpPageState, message: string, errors?: Issue[], lateMessage?: string): RsvpSubmitResult => ({
      ok: false, status, state, message, errors: errors ?? [{ severity: "error", code: status === 429 ? "RATE_LIMITED" : status === 410 ? "CLOSED" : status === 404 ? "NOT_FOUND" : "ERROR", message }],
      ...(lateMessage ? { lateMessage } : {}),
    });
    const secret = rsvpSecretOf(h.env());
    if (!secret) return fail(503, "unavailable", UNAVAILABLE);
    const id = verifyRsvpToken(secret, token);
    if (!id) return fail(404, "invalid", INVALID);
    const st = await h.store();
    const run = await st.getRun(id.runId);
    const guests = run ? await h.guestsOf(st, id.runId) : [];
    const guest = guests.find((g) => g.guestId === id.guestId);
    if (!run || !guest) return fail(404, "invalid", INVALID);

    const now = h.now();
    if ((await st.hitRateLimit(`rsvp:t:${sha(token)}`, 60_000, now)) > TOKEN_PER_MINUTE) {
      return fail(429, "open", "You have sent a lot of answers in a minute. Please wait a little and try again.");
    }
    if (opts.clientKey && (await st.hitRateLimit(`rsvp:c:${opts.clientKey}`, 60_000, now)) > CLIENT_PER_MINUTE) {
      return fail(429, "open", "Too many answers from this connection. Please wait a little and try again.");
    }

    const parsed = parseRsvpForm(form);
    if (!parsed.ok) return fail(422, "open", parsed.errors[0]?.message ?? "Your answer could not be read.", parsed.errors);
    const clean = parsed.value;
    const summary = summariseRsvp(clean);

    const common = {
      runId: run.runId, guestId: guest.guestId, kind: "REPLY" as const, to: h.replyAddress(run, guest), from: normaliseEmail(guest.email),
      subject: "Web form answer", body: summary, status: "received" as const, providerMessageId: `<rsvp.${randomUUID()}@curtain-call.local>`,
      inReplyTo: null, at: now,
    };

    if (run.phase === "CANCELLED") {
      const r = await st.storeInbound({ ...common, processed: true, late: true });
      if (r.inserted) await st.audit({ runId: run.runId, guestId: guest.guestId, actor: "api", action: "REPLY_LATE", reason: "The event was cancelled: web form answer stored, not counted", detail: { messageId: r.message.id, channel: "web_form" } });
      return fail(410, "cancelled", closedMessage(run, true), undefined, closedMessage(run, true));
    }
    const late = run.phase !== "OPEN" || toVirtual(run, now) >= run.closesAt;
    if (late) {
      const r = await st.storeInbound({ ...common, processed: true, late: true });
      if (r.inserted) await st.audit({ runId: run.runId, guestId: guest.guestId, actor: "api", action: "REPLY_LATE", reason: "The web form answer arrived after the RSVP window closed: stored and shown, never counted", detail: { messageId: r.message.id, channel: "web_form" } });
      return fail(410, "closed", closedMessage(run, false), undefined, closedMessage(run, false));
    }
    if ((await st.countInboundForGuest(run.runId, guest.guestId)) >= MAX_REPLIES_PER_GUEST) {
      return fail(429, "open", "You have already changed your answer many times. Please reply to the email instead, or contact your host.");
    }

    const stored = await st.storeInbound({ ...common, processed: false, late: false });
    if (!stored.inserted) return fail(503, "open", "That did not go through. Please try again.");
    try {
      const r = await h.processInbound(st, run, guests, stored.message, readingFromForm(clean));
      if (r.kind === "late") return fail(410, "closed", closedMessage(run, false), undefined, closedMessage(run, false));
      if (r.kind !== "read") return fail(503, "open", "That did not go through. Please try again.");
    } catch (e) {
      if (isDbUnavailable(e)) throw e;
      const audit: AuditInput = { runId: run.runId, guestId: guest.guestId, actor: "api", action: "READ_FAILED", reason: String(e instanceof Error ? e.message : e).slice(0, 300) };
      await st.audit(audit).catch(() => undefined);
      return fail(503, "open", "That did not go through. Please try again.");
    }
    // Anything this answer makes due (the one clarifying question for "not sure yet") goes out now; failures never reach the guest.
    if (h.tickAfter) await h.lazyTick(run.runId).catch(() => undefined);
    return {
      ok: true, state: "open", message: "Thank you. Your answer is saved.", answer: answerOfForm(clean), closesAt: run.closesAt, closesAtLabel: formatIst(run.closesAt),
    };
  }

  return { getState, submit, getCalendar };
}
