/**
 * Shared domain types. This file is the CONTRACT between the engine, the AI reader, the data/mail layer and the API.
 * Change it only through the lead (names and shapes are relied on by several people at once). Adding optional fields is fine.
 *
 * Conventions
 *  - Every time is epoch milliseconds (number). The database stores timestamptz; the store converts at the edge.
 *  - "Seats" means a guest plus their plus-ones. A party of a guest bringing one person is 2 seats.
 *  - The words and rules are the ones in docs/CONTRACTS.md (assumptions A1 to A15 are authoritative).
 */

// ---------------------------------------------------------------- roster and validation

export type GuestStatus = "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";
export const GUEST_STATUSES: readonly GuestStatus[] = ["ATTENDING", "DECLINED", "WAITLISTED", "NO_REPLY"] as const;

export interface Issue {
  severity: "error" | "warning";
  /** Stable machine code, e.g. MISSING_SHEET, EMPTY_GUESTS, GUEST_NO_EMAIL, NO_HOST_EMAIL, BAD_NUMBER. */
  code: string;
  sheet?: "Guests" | "Event" | "File";
  /** 1-based spreadsheet row, as the host sees it (header is row 1). */
  row?: number;
  column?: string;
  guestId?: string;
  /** Plain, specific, human sentence. Says what is wrong and where. */
  message: string;
}

/**
 * Optional "when and where" for an event (extra Event sheet columns, beyond the brief). Every field is optional; the whole
 * object is absent when the sheet has none. Times are India time (Asia/Kolkata). Text fields are one clean line each.
 */
export interface EventDetails {
  /** Start, epoch ms. For a date-only event this is midnight IST at the start of that day. */
  startMs?: number;
  /** True when the sheet gave a date with no time of day (an all-day calendar entry). */
  dateOnly?: boolean;
  /** Minutes, 15 to 1440. Absent means the default of 180. */
  durationMinutes?: number;
  venueName?: string;
  venueAddress?: string;
  dressCode?: string;
  notes?: string;
}

export interface EventSettings {
  eventId: string;
  eventName: string;
  venueCapacity: number;
  hostEmail: string;
  reminderGapMinutes: number;
  rsvpWindowMinutes: number;
  /** Optional when and where from the Event sheet. */
  details?: EventDetails;
}

export interface RosterGuest {
  guestId: string;
  name: string;
  email: string;
  vip: boolean;
}

export interface Roster {
  event: EventSettings;
  guests: RosterGuest[];
}

export type ValidationResult =
  | { ok: true; roster: Roster; warnings: Issue[] }
  | {
      ok: false;
      errors: Issue[];
      warnings: Issue[];
      /** Best-effort extraction so the host can still be told, when they can be reached. */
      eventId?: string;
      hostEmail?: string;
    };

// ---------------------------------------------------------------- reading a reply

export type Intent = "COMING" | "DECLINING" | "UNCLEAR" | "OPT_OUT" | "AUTO_REPLY";

export interface DietaryItem {
  /** One of DIETARY_LABELS (src/lib/dietary.ts); "other" keeps the guest's words in `note`. */
  label: string;
  /** Number of PEOPLE with this requirement in this reply (guest and/or their plus-ones). At least 1. */
  count: number;
  note?: string;
}

/** What a reply means, as data. Produced by Gemini or the rules fallback. Never decides anything by itself. */
export interface Reading {
  intent: Intent;
  /** Number of people brought in addition to the guest. 0 = explicitly alone or none mentioned while COMING. null = unknown. */
  extraSeats: number | null;
  /** True when the reply mentions bringing people but not how many ("bringing the family"), or the number is out of range. */
  extraSeatsAmbiguous: boolean;
  dietary: DietaryItem[];
  /** 0..1. Below 0.6 the engine treats the reading as UNCLEAR. */
  confidence: number;
  source: "gemini" | "rules" | "api";
  /** One short sentence, shown in "Why this number". Never contains personal data beyond the reply. */
  rationale: string;
  model?: string;
}

export const MAX_EXTRA_SEATS = 6;
export const MIN_CONFIDENCE = 0.6;

// ---------------------------------------------------------------- run (one upload of one roster)

export type MailMode = "live" | "sandbox";
export type RunPhase = "OPEN" | "CLOSING" | "CLOSED" | "CANCELLED";

export interface RunConfig {
  runId: string;
  /** 6 lowercase base36 chars. Used in the reply plus-address so replies find their run. */
  shortCode: string;
  eventId: string;
  eventName: string;
  capacity: number;
  hostEmail: string;
  reminderGapMs: number;
  windowMs: number;
  /** t0: the moment the first emails go out. Reminder k is due at startedAt + k * reminderGapMs. */
  startedAt: number;
  closesAt: number;
  mailMode: MailMode;
  /** 1 normally. Demo clock only (sandbox runs): virtual time runs this many times faster. */
  clockSpeed: number;
  /** Optional when and where (from the Event sheet). Absent when the sheet gave none. */
  details?: EventDetails;
}

export interface GuestRecord extends RosterGuest {
  /** 1-based position in the roster; the final tie-break and the reply plus-address. */
  idx: number;
}

// ---------------------------------------------------------------- what the engine folds

export type OutboundGuestKind = "INITIAL" | "REMINDER" | "CLARIFY";

/** The history of one guest, oldest first. The store builds this from messages, readings, bounces and overrides. */
export type GuestEvent =
  | { type: "SENT"; kind: OutboundGuestKind; seq: number; at: number }
  | { type: "REPLY"; at: number; messageId: string; reading: Reading }
  | { type: "BOUNCE"; at: number }
  | { type: "HOST_OVERRIDE"; at: number; seats: number; reason: string };

export type GuestPhase =
  | "NOT_CONTACTED" // roster row, first email not yet scheduled
  | "AWAITING" // first email sent, no reply yet
  | "CLARIFYING" // an unclear reply, clarifying email sent or due, no resolving reply yet
  | "COMING"
  | "DECLINED"
  | "OPTED_OUT"
  | "UNCLEAR_FINAL"; // still unclear after the one clarification: counted as not attending

export interface GuestState {
  guestId: string;
  phase: GuestPhase;
  initialSent: boolean;
  remindersSent: number; // 0..2
  clarificationsSent: number; // 0..1
  /** Seats requested while COMING (1 + extras). 0 otherwise. */
  seats: number;
  /** True when COMING but the number of extras stayed ambiguous after the clarification: seated as 1 and flagged (A15). */
  plusOneUnknown: boolean;
  /** Time of the reply that made the answer final. Basis of "order they replied". null until final. */
  decidedAt: number | null;
  /** Dietary needs of the people in this party, as last stated. */
  dietary: DietaryItem[];
  lastReplyAt: number | null;
  everReplied: boolean;
  bounced: boolean;
  /** Declined or opted out: no further email of any kind (enforced again in the database). */
  doNotContact: boolean;
  hostOverride: { seats: number; reason: string; at: number } | null;
}

export type PlannedSend = { guestId: string; kind: OutboundGuestKind; seq: number };

export interface DuePlan {
  sends: PlannedSend[];
  /** True when now >= closesAt and the run is still OPEN. */
  shouldClose: boolean;
}

// ---------------------------------------------------------------- outcome (seating and the final email)

export interface GuestRow {
  guestId: string;
  name: string;
  email: string;
  vip: boolean;
  status: GuestStatus;
  /** Seats actually held: > 0 only when ATTENDING. */
  seats: number;
  /** Seats the party asked for (whatever the status). Shown for the waitlist. */
  requestedSeats: number;
  phase: GuestPhase;
  /** Short plain reason, e.g. "Replied yes, 1 guest", "Waitlisted: party of 3 did not fit", "Unclear after clarification", "Asked not to be contacted". */
  reason: string;
  /** Position in the waitlist queue, 1-based, when WAITLISTED. */
  waitlistPosition?: number;
  /** Provisional only: VIP who has not replied yet and whose seat the engine is holding (never counted). */
  silentVip: boolean;
  dietary: DietaryItem[];
  decidedAt: number | null;
  plusOneUnknown: boolean;
  bounced: boolean;
}

export interface Outcome {
  /** One row per guest, in roster order. */
  rows: GuestRow[];
  capacity: number;
  /** Total people seated (guests plus plus-ones). Never exceeds capacity. */
  totalHeadcount: number;
  seatsFree: number;
  /** Dietary requirement counts over SEATED people only, sorted by label. */
  dietary: { label: string; count: number }[];
  /** Waitlisted parties in queue order. */
  waitlist: { guestId: string; seats: number }[];
  /** Min and max headcount if every undecided guest resolved the worst or best way. For the live view. */
  projectedMin: number;
  projectedMax: number;
  /** Guest ids of VIPs who have sent no reply. At close these get ESCALATION emails. */
  silentVips: string[];
}

export interface FinalEmail {
  subject: string; // "[EV-01] Final headcount"
  body: string; // guest lines, blank line, "Total headcount: N", blank line, "Dietary requirements:" lines
}

export interface EscalationEmail {
  guestId: string;
  subject: string; // "[EV-01] ESCALATION [G004]"
  body: string;
}

export interface FinalOutcome extends Outcome {
  finalEmail: FinalEmail;
  escalations: EscalationEmail[];
  /** Notices to guests at close: confirmed or waitlisted. Never to DECLINED, NO_REPLY or opted-out guests. */
  guestNotices: { guestId: string; kind: "CONFIRMED" | "WAITLISTED_NOTICE" }[];
}

// ---------------------------------------------------------------- messages (the Mail Room)

export type MessageKind =
  | "INITIAL"
  | "REMINDER"
  | "CLARIFY"
  | "CONFIRMED"
  | "WAITLISTED_NOTICE"
  | "FINAL_HEADCOUNT"
  | "ESCALATION"
  | "ROSTER_PROBLEM"
  | "REPLY"
  | "BOUNCE"
  | "OTHER";

export type MessageStatus = "queued" | "sent" | "sandboxed" | "failed" | "received" | "ignored";

export interface MessageRecord {
  /** The styled HTML version of an outbound email. Only present when asked for (API `?html=1`), never by default. */
  html?: string;
  id: string;
  runId: string;
  guestId: string | null;
  direction: "OUT" | "IN";
  kind: MessageKind;
  seq: number;
  to: string;
  from: string;
  subject: string;
  body: string;
  status: MessageStatus;
  at: number;
  error?: string;
}

// ---------------------------------------------------------------- what the API and the UI read

export interface RunView {
  run: RunConfig & { phase: RunPhase; closedAt: number | null };
  /** Virtual "now" for this run (differs from real time only under the demo clock). */
  now: number;
  outcome: Outcome;
  /** Present once the run is CLOSED. */
  final: FinalOutcome | null;
  warnings: Issue[];
  counts: {
    guests: number;
    emailsSent: number;
    remindersSent: number;
    clarificationsSent: number;
    repliesReceived: number;
    bounced: number;
    unmatchedReplies: number;
    /** Event-night check-in: people through the door so far (sum of `arrived`). Present once the run is CLOSED. */
    arrivedPeople?: number;
  };
  /** Event-night check-in: guestId to people of that party who have arrived. Only guests with arrived > 0. Present once the run is CLOSED. */
  arrived?: Record<string, number>;
  /** Next time something is due (reminder or close), epoch ms, or null. */
  nextDueAt: number | null;
  /** True while the final email has not been sent yet and the run is OPEN. */
  open: boolean;
}

export interface RunSummary {
  runId: string;
  eventId: string;
  eventName: string;
  phase: RunPhase;
  startedAt: number;
  closesAt: number;
  capacity: number;
  guests: number;
  headcount: number;
  mailMode: MailMode;
}
