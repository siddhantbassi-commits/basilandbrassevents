/**
 * ENGINE CONTRACT (owner: Agent A). Pure, deterministic TypeScript: no I/O, no clock reads, no randomness.
 * Every function takes `now` explicitly. Implement these exact names and signatures (you may add more exports);
 * replace each `notImplemented` with the real code in its own file under src/lib/engine/ and re-export from here.
 * Other agents import only from "@/lib/engine/api" (or "@/lib/engine").
 */
import type {
  DuePlan, FinalOutcome, GuestEvent, GuestRecord, GuestState, Issue, Outcome, RunConfig, ValidationResult,
} from "../types";

export const notImplemented = (name: string): never => {
  throw new Error(`engine: ${name} is not implemented yet`);
};

// ---- roster ---------------------------------------------------------------------------------------------

/**
 * Reads an .xlsx (bytes) and validates it. Reads sheets "Guests" and "Event" by name (case, space and underscore
 * insensitive). Reports ALL problems in one pass. Never throws: corrupt / empty / password-protected / zip-bomb files
 * come back as { ok:false, errors:[...] } with code NOT_XLSX, EMPTY_FILE, CORRUPT_FILE, TOO_LARGE, etc.
 * Error and warning rules: docs/CONTRACTS.md section "Validation".
 */
export async function parseAndValidateRoster(_bytes: Uint8Array): Promise<ValidationResult> {
  return notImplemented("parseAndValidateRoster");
}

// ---- folding history into state -------------------------------------------------------------------------

/** Folds one guest's ordered events into their state at time `now`. */
export function foldGuest(_run: RunConfig, _guest: GuestRecord, _events: GuestEvent[], _now: number): GuestState {
  return notImplemented("foldGuest");
}

/**
 * What must be sent now, and whether the run must close. Deterministic and idempotent: planning twice with the
 * same inputs gives the same plan, and a send already recorded in `states` is never planned again.
 * INITIAL for every NOT_CONTACTED guest; REMINDER k (k=1,2) for guests with no reply at all, due at startedAt + k*gap
 * and before closesAt; CLARIFY (seq 1) for a guest whose latest reply is unclear/ambiguous and has had no clarification;
 * nothing for doNotContact guests; nothing after closesAt.
 */
export function planDue(
  _run: RunConfig, _guests: GuestRecord[], _states: Record<string, GuestState>, _now: number,
): DuePlan {
  return notImplemented("planDue");
}

// ---- seating and the final result ----------------------------------------------------------------------

/** Live, provisional view of the room at `now`. Seats never exceed capacity. */
export function computeOutcome(
  _run: RunConfig, _guests: GuestRecord[], _states: Record<string, GuestState>, _now: number,
): Outcome {
  return notImplemented("computeOutcome");
}

/** The frozen result at window close, including the exact Final headcount email, escalations and guest notices. */
export function computeFinal(
  _run: RunConfig, _guests: GuestRecord[], _states: Record<string, GuestState>,
): FinalOutcome {
  return notImplemented("computeFinal");
}

export interface Party { guestId: string; vip: boolean; seats: number; decidedAt: number; idx: number }

/**
 * The seating rule on its own (also used by the browser what-if). VIPs first, then by decidedAt, then idx.
 * Walk the list; seat a party only if it fits WHOLE in the remaining capacity, else waitlist it and keep walking.
 */
export function allocate(
  _capacity: number, _parties: Party[],
): { seated: { guestId: string; seats: number }[]; waitlisted: { guestId: string; seats: number }[]; used: number } {
  return notImplemented("allocate");
}

// ---- emails ---------------------------------------------------------------------------------------------

export interface RenderedEmail { subject: string; text: string; html: string }

export type GuestEmailKind = "INITIAL" | "REMINDER" | "CLARIFY" | "CONFIRMED" | "WAITLISTED_NOTICE";

export interface GuestEmailContext {
  run: RunConfig;
  guest: GuestRecord;
  seq: number;
  /** The per-guest reply-to plus-address, from makeReplyAddress. */
  replyTo: string;
  seats?: number;
  /** CLARIFY: a short quote of what they wrote, so the question is specific. Escaped by the renderer. */
  lastReplyExcerpt?: string;
  /** CLARIFY: why we are asking (not sure if coming / how many are coming with you). */
  clarifyAbout?: "ATTENDANCE" | "PLUS_ONES";
  waitlistPosition?: number;
}

/**
 * Subject ALWAYS starts "[EVENT-ID] ". Body asks the three questions (coming? bringing anyone, how many? dietary?),
 * in plain English, and says how to opt out ("reply STOP"). HTML is escaped, loads nothing external.
 * WAITLISTED_NOTICE must say clearly that the guest is on the waitlist and what that means.
 */
export function renderGuestEmail(_kind: GuestEmailKind, _ctx: GuestEmailContext): RenderedEmail {
  return notImplemented("renderGuestEmail");
}

/** Host email when the file is bad. Subject "[EV-01] Roster could not be processed" or "[NO-EVENT-ID] ..." if unknown. */
export function renderRosterProblemEmail(
  _eventId: string | undefined, _errors: Issue[], _warnings: Issue[],
): RenderedEmail {
  return notImplemented("renderRosterProblemEmail");
}

// ---- reply addressing ----------------------------------------------------------------------------------

/** "basilbrass+k3f9ab-12@gmail.com" from base "basilbrass@gmail.com", run short code and guest idx. */
export function makeReplyAddress(_baseAddress: string, _shortCode: string, _guestIdx: number): string {
  return notImplemented("makeReplyAddress");
}

/** Finds { shortCode, guestIdx } in any address, header value or subject text. null when absent. */
export function parseReplyToken(_text: string): { shortCode: string; guestIdx: number } | null {
  return notImplemented("parseReplyToken");
}
