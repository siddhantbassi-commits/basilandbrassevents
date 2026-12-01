/**
 * The "Needs you" inbox, as pure rules (beyond the brief). From data the service already holds (a RunView per run, the
 * outbound messages that are stuck, and inbound mail that matched no guest) this derives a ranked list of things a human
 * should act on. No I/O, no clock reads (pass `now`), no randomness: the same input always gives the same list, in the
 * same order, with the same ids. It sends nothing and changes nothing; it only reads.
 *
 * Severity table (the thresholds are exported so the tests and the page agree with the code):
 *
 *   SILENT_VIP         open run, a VIP with no reply            urgent when the window closes within 60 min, else soon
 *   CLOSING_SOON       open run closing within 60 min with      soon; urgent within 15 min (or already due)
 *                      guests still undecided
 *   BOUNCED_ADDRESS    a guest's mail bounced and they have     soon while the run is live; heads-up for 48 h after close
 *                      not answered another way
 *   SEND_FAILED        an outbound message is failed, or        Final headcount / ESCALATION: urgent (at any age);
 *                      queued for over 5 min, for a live run    guest mail: soon while open, heads-up for 48 h after close
 *   UNMATCHED_REPLY    inbound mail that matched no guest       soon for 24 h, then heads-up until 7 days old
 *   UNCLEAR_STUCK      guest in CLARIFYING or UNCLEAR_FINAL     UNCLEAR_FINAL soon (CLARIFYING soon when the window is
 *                                                               within 60 min, else heads-up); heads-up after close
 *   PLUS_ONE_UNKNOWN   seated alone because the extras stayed   heads-up (soon within 60 min of closing)
 *                      unclear
 *   WAITLIST_PRESSURE  waitlisted parties                       heads-up (soon within 60 min of closing)
 *   OVER_CAPACITY_WARNING roster larger than capacity           heads-up, live runs only
 *
 * A cancelled run produces nothing at all. A run closed more than 48 hours ago produces nothing, except a Final
 * headcount or ESCALATION email that never went out (always urgent: that is the one email the host is waiting for).
 */
import type { GuestRow, MessageRecord, RunView } from "../types";

export type AttentionSeverity = "urgent" | "soon" | "heads-up";

export const ATTENTION_KINDS = [
  "SILENT_VIP", "CLOSING_SOON", "BOUNCED_ADDRESS", "SEND_FAILED", "UNMATCHED_REPLY",
  "UNCLEAR_STUCK", "PLUS_ONE_UNKNOWN", "WAITLIST_PRESSURE", "OVER_CAPACITY_WARNING",
] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

export interface AttentionItem {
  /** Stable across polls: kind + run + guest (or message). The page uses it as the React key. */
  id: string;
  severity: AttentionSeverity;
  kind: AttentionKind;
  /** Null only for mail that belongs to no event (UNMATCHED_REPLY). */
  runId: string | null;
  eventId: string | null;
  eventName: string | null;
  guestId?: string;
  guestName?: string;
  title: string;
  /** One plain sentence: what happened and what the host can do. */
  detail: string;
  /** Epoch ms: when this started to need a person. */
  createdAt: number;
  /** A deep link into the event page (/events/<runId>#guests) or the Mail room. */
  href: string;
  /** Epoch ms: the deadline this is about (the window closing), when there is one. */
  dueAt?: number;
}

/** The slice of a message the rules need. Bodies and addresses are deliberately not required. */
export type AttentionMessage = Pick<MessageRecord, "id" | "guestId" | "direction" | "kind" | "status" | "at"> & { runId: string | null; error?: string };

export interface AttentionRun {
  view: RunView;
  /** Outbound messages of this run that are queued or failed (anything else is ignored). */
  messages: AttentionMessage[];
}

export interface AttentionInput {
  runs: AttentionRun[];
  /** Inbound mail that matched no run (the unmatched tray). */
  unmatched: AttentionMessage[];
}

export const THRESHOLDS = {
  /** "Closing soon" and the SILENT_VIP urgency line. */
  closingSoonMs: 60 * 60_000,
  /** CLOSING_SOON becomes urgent inside this. */
  closingUrgentMs: 15 * 60_000,
  /** A queued message is only a problem after this long (a tick normally sends it within a minute). */
  queuedGraceMs: 5 * 60_000,
  /** After this a closed run is forgotten (except unsent host mail). */
  recentClosedMs: 48 * 3_600_000,
  unmatchedSoonMs: 24 * 3_600_000,
  unmatchedMaxAgeMs: 7 * 24 * 3_600_000,
  /** More than this many guests of one kind in one run collapse into a single summary item. */
  individualMax: 5,
  /** Unmatched messages shown one by one before the rest collapse. */
  unmatchedMax: 10,
} as const;

const SEVERITY_RANK: Record<AttentionSeverity, number> = { urgent: 0, soon: 1, "heads-up": 2 };

/** Reasons the service gives when it deliberately never sends a message. Those are not failures. */
const DELIBERATE_CANCEL = /asked not to be contacted|window closed before|replied before this reminder|run was cancelled|cancelled before/i;
const HOST_KINDS = new Set<string>(["FINAL_HEADCOUNT", "ESCALATION"]);

// ---------------------------------------------------------------- small helpers

const clip = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
};
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "42 minutes", "1 hour 5 minutes", "2 days". Floors, so the host is never told more time than there is. */
export function wordsForDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 60_000));
  if (total < 1) return "under a minute";
  if (total < 60) return plural(total, "minute");
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h < 48) return m ? `${plural(h, "hour")} ${plural(m, "minute")}` : plural(h, "hour");
  return plural(Math.floor(h / 24), "day");
}

function guestName(r: GuestRow): string {
  return clip(r.name, 60) || r.guestId;
}

interface Ctx {
  view: RunView;
  runId: string;
  live: boolean;
  closed: boolean;
  /** Real ms until the window closes (the demo clock is accounted for). 0 or less when due. */
  remainingMs: number;
  closingSoon: boolean;
  /** Real epoch ms of the close. */
  dueAt: number;
  /** A closed run still fresh enough to mention. */
  recent: boolean;
}

function contextOf(view: RunView, now: number): Ctx | null {
  const { run } = view;
  if (run.phase === "CANCELLED") return null;
  const live = run.phase === "OPEN" || run.phase === "CLOSING";
  const closed = run.phase === "CLOSED";
  const speed = Number.isFinite(run.clockSpeed) && run.clockSpeed > 1 ? run.clockSpeed : 1;
  const remainingMs = (run.closesAt - view.now) / speed;
  const dueAt = speed === 1 ? run.closesAt : Math.round(now + remainingMs);
  const recent = closed ? now - (run.closedAt ?? run.closesAt) <= THRESHOLDS.recentClosedMs : live;
  return {
    view, runId: run.runId, live, closed, remainingMs, dueAt, recent,
    closingSoon: run.phase === "OPEN" && remainingMs <= THRESHOLDS.closingSoonMs,
  };
}

type Draft = Omit<AttentionItem, "runId" | "eventId" | "eventName" | "href"> & { tab?: string };

function inRun(c: Ctx, d: Draft): AttentionItem {
  const { tab, ...rest } = d;
  const { run } = c.view;
  return { ...rest, runId: run.runId, eventId: run.eventId, eventName: run.eventName, href: `/events/${encodeURIComponent(run.runId)}#${tab ?? "stage"}` };
}

/**
 * One item per guest, or one summary item when more than `individualMax` guests share the problem (a failing mail
 * provider or a bad import must not bury the inbox).
 */
function perGuest(
  c: Ctx, kind: AttentionKind, rows: GuestRow[],
  one: (r: GuestRow) => Omit<Draft, "id" | "kind" | "guestId" | "guestName" | "createdAt"> & { createdAt?: number },
  many: (rows: GuestRow[]) => Omit<Draft, "id" | "kind" | "createdAt"> & { createdAt?: number },
): AttentionItem[] {
  if (rows.length === 0) return [];
  const base = c.view.run.startedAt;
  if (rows.length > THRESHOLDS.individualMax) {
    const m = many(rows);
    return [inRun(c, { ...m, id: `${kind}:${c.runId}:many`, kind, createdAt: m.createdAt ?? base })];
  }
  return rows.map((r) => {
    const o = one(r);
    return inRun(c, { ...o, id: `${kind}:${c.runId}:${r.guestId}`, kind, guestId: r.guestId, guestName: guestName(r), createdAt: o.createdAt ?? base });
  });
}

const named = (rows: GuestRow[]): string => {
  const first = rows.slice(0, 3).map((r) => clip(r.name, 40)).join(", ");
  return rows.length > 3 ? `${first} and ${rows.length - 3} more` : first;
};

// ---------------------------------------------------------------- per-run rules

function silentVips(c: Ctx): AttentionItem[] {
  if (c.view.run.phase !== "OPEN") return [];
  const rows = c.view.outcome.rows.filter((r) => r.silentVip);
  const urgent = c.remainingMs <= THRESHOLDS.closingSoonMs;
  const severity: AttentionSeverity = urgent ? "urgent" : "soon";
  const when = c.remainingMs <= 0 ? "The window is closing now" : `The window closes in ${wordsForDuration(c.remainingMs)}`;
  return perGuest(
    c, "SILENT_VIP", rows,
    (r) => ({
      severity, dueAt: c.dueAt, tab: "guests",
      title: `VIP ${guestName(r)} has not replied`,
      detail: `${when} and ${guestName(r)} is not counted yet, so phone them and count them in from the Guests tab if they are coming.`,
    }),
    (all) => ({
      severity, dueAt: c.dueAt, tab: "guests",
      title: `${plural(all.length, "VIP")} have not replied`,
      detail: `${when} and ${named(all)} are not counted yet, so contact them and count in anyone who is coming from the Guests tab.`,
    }),
  );
}

function closingSoon(c: Ctx): AttentionItem[] {
  if (!c.closingSoon) return [];
  const undecided = c.view.outcome.rows.filter((r) => r.status === "NO_REPLY" && (r.phase === "AWAITING" || r.phase === "CLARIFYING" || r.phase === "NOT_CONTACTED"));
  if (undecided.length === 0) return [];
  const urgent = c.remainingMs <= THRESHOLDS.closingUrgentMs;
  const left = c.remainingMs <= 0 ? "is closing now" : `closes in ${wordsForDuration(c.remainingMs)}`;
  const { run } = c.view;
  return [inRun(c, {
    id: `CLOSING_SOON:${c.runId}`, kind: "CLOSING_SOON", severity: urgent ? "urgent" : "soon", dueAt: c.dueAt, tab: "guests",
    createdAt: Math.max(run.startedAt, c.dueAt - THRESHOLDS.closingSoonMs),
    title: `${run.eventName} ${left}`,
    detail: `The window ${left} with ${plural(undecided.length, "guest")} still undecided, so chase the ones that matter or close the window yourself.`,
  })];
}

function bounced(c: Ctx): AttentionItem[] {
  if (!c.recent) return [];
  const rows = c.view.outcome.rows.filter((r) => r.bounced && r.status === "NO_REPLY");
  const severity: AttentionSeverity = c.live ? "soon" : "heads-up";
  return perGuest(
    c, "BOUNCED_ADDRESS", rows,
    (r) => ({
      severity, tab: "guests", ...(c.live ? { dueAt: c.dueAt } : {}),
      title: `Mail to ${guestName(r)} bounced`,
      detail: `${guestName(r)} cannot be reached at the address on the roster, so check it or contact them another way and tell them what the event needs.`,
    }),
    (all) => ({
      severity, tab: "guests", ...(c.live ? { dueAt: c.dueAt } : {}),
      title: `Mail to ${plural(all.length, "guest")} bounced`,
      detail: `${named(all)} cannot be reached at the addresses on the roster, so check them or contact those guests another way.`,
    }),
  );
}

function unclear(c: Ctx): AttentionItem[] {
  if (!c.recent) return [];
  const rows = c.view.outcome.rows.filter((r) => r.phase === "CLARIFYING" || r.phase === "UNCLEAR_FINAL");
  const out: AttentionItem[] = [];
  const sev = (r: GuestRow): AttentionSeverity => {
    if (!c.live) return "heads-up";
    if (r.phase === "UNCLEAR_FINAL") return "soon";
    return c.closingSoon ? "soon" : "heads-up";
  };
  const finals = rows.filter((r) => r.phase === "UNCLEAR_FINAL");
  const waiting = rows.filter((r) => r.phase === "CLARIFYING");
  const make = (group: GuestRow[], final: boolean): void => {
    out.push(...perGuest(
      c, "UNCLEAR_STUCK", group,
      (r) => ({
        severity: sev(r), tab: "guests", ...(c.live ? { dueAt: c.dueAt } : {}),
        title: final ? `${guestName(r)}'s answer is still unclear` : `${guestName(r)} has not answered the clarifying question`,
        detail: final
          ? `${guestName(r)} is counted as not attending because they were still unclear after the one clarifying email, so ask them directly if you want them seated.`
          : `${guestName(r)} gave an unclear reply and has been asked once to clarify, so a quick call could settle it before the window closes.`,
      }),
      (all) => ({
        severity: all.some((r) => sev(r) === "soon") ? "soon" : "heads-up", tab: "guests", ...(c.live ? { dueAt: c.dueAt } : {}),
        title: final ? `${plural(all.length, "guest")} stayed unclear` : `${plural(all.length, "guest")} have not answered the clarifying question`,
        detail: final
          ? `${named(all)} are counted as not attending because they stayed unclear, so ask them directly if you want them seated.`
          : `${named(all)} gave unclear replies and have been asked once to clarify, so a quick call could settle them before the window closes.`,
      }),
    ).map((it) => (final ? { ...it, id: it.id.replace("UNCLEAR_STUCK:", "UNCLEAR_STUCK:final:") } : it)));
  };
  make(finals, true);
  make(waiting, false);
  return out;
}

function plusOnes(c: Ctx): AttentionItem[] {
  if (!c.recent) return [];
  const rows = c.view.outcome.rows.filter((r) => r.plusOneUnknown && r.status === "ATTENDING");
  const severity: AttentionSeverity = c.closingSoon ? "soon" : "heads-up";
  return perGuest(
    c, "PLUS_ONE_UNKNOWN", rows,
    (r) => ({
      severity, tab: "guests", ...(c.live ? { dueAt: c.dueAt } : {}),
      title: `${guestName(r)}'s plus-ones are unknown`,
      detail: `${guestName(r)} is seated alone because they never said how many people they are bringing, so ask them and tell the caterer if the number changes.`,
    }),
    (all) => ({
      severity, tab: "guests", ...(c.live ? { dueAt: c.dueAt } : {}),
      title: `${plural(all.length, "guest")} have unknown plus-ones`,
      detail: `${named(all)} are seated alone because they never said how many people they are bringing, so ask them and tell the caterer if the numbers change.`,
    }),
  );
}

function waitlist(c: Ctx): AttentionItem[] {
  if (!c.recent) return [];
  const waiting = c.view.outcome.rows.filter((r) => r.status === "WAITLISTED");
  if (waiting.length === 0) return [];
  const people = waiting.reduce((n, r) => n + Math.max(1, r.requestedSeats), 0);
  const { run } = c.view;
  const parties = plural(waiting.length, "party", "parties");
  return [inRun(c, {
    id: `WAITLIST_PRESSURE:${c.runId}`, kind: "WAITLIST_PRESSURE", severity: c.closingSoon ? "soon" : "heads-up", tab: "guests",
    ...(c.live ? { dueAt: c.dueAt } : {}), createdAt: run.startedAt,
    title: `${parties} waitlisted for ${run.eventName}`,
    detail: c.closed
      ? `${parties} (${plural(people, "person", "people")}) did not fit and were told they are on the waitlist, so ask the venue for more room if you can make space.`
      : `${parties} (${plural(people, "person", "people")}) cannot be seated at the moment, so ask the venue about more room or expect them to be told they are waitlisted when the window closes.`,
  })];
}

function overCapacity(c: Ctx): AttentionItem[] {
  if (!c.live) return [];
  const { run, counts } = c.view;
  if (!(counts.guests > run.capacity)) return [];
  return [inRun(c, {
    id: `OVER_CAPACITY_WARNING:${c.runId}`, kind: "OVER_CAPACITY_WARNING", severity: "heads-up", tab: "stage", createdAt: run.startedAt,
    title: `${run.eventName} invited more people than it has seats`,
    detail: `${plural(counts.guests, "guest")} were invited for ${plural(run.capacity, "seat")}, so VIPs are seated first, the rest by reply order, and the overflow is waitlisted.`,
  })];
}

function unmatchedInRun(c: Ctx): AttentionItem[] {
  const n = c.view.counts.unmatchedReplies;
  if (!(n > 0) || !c.recent) return [];
  const { run } = c.view;
  return [inRun(c, {
    id: `UNMATCHED_REPLY:${c.runId}:run`, kind: "UNMATCHED_REPLY", severity: c.live ? "soon" : "heads-up", tab: "mail", createdAt: run.startedAt,
    title: `${plural(n, "reply", "replies")} to ${run.eventName} matched no guest`,
    detail: `${n === 1 ? "A message" : `${n} messages`} came in that could not be tied to a guest, so read ${n === 1 ? "it" : "them"} in the Mail room and update the guest by hand if needed.`,
  })];
}

// ---------------------------------------------------------------- stuck mail

function sendFailures(c: Ctx, messages: AttentionMessage[], now: number): AttentionItem[] {
  const names = new Map(c.view.outcome.rows.map((r) => [r.guestId, r]));
  const { run } = c.view;
  const out: AttentionItem[] = [];
  const guestProblems: AttentionMessage[] = [];

  for (const m of messages) {
    if (m.direction !== "OUT" || (m.status !== "queued" && m.status !== "failed")) continue;
    if (m.status === "failed" && m.error && DELIBERATE_CANCEL.test(m.error)) continue;
    if (m.status === "queued" && now - m.at < THRESHOLDS.queuedGraceMs) continue;
    if (HOST_KINDS.has(m.kind)) {
      const why = m.error ? ` (${clip(m.error, 120)})` : "";
      const state = m.status === "queued" ? "is still waiting to be sent" : "could not be sent";
      if (m.kind === "FINAL_HEADCOUNT") {
        out.push(inRun(c, {
          id: `SEND_FAILED:${c.runId}:FINAL_HEADCOUNT`, kind: "SEND_FAILED", severity: "urgent", tab: "mail", createdAt: m.at,
          title: "The Final headcount email did not send",
          detail: `The Final headcount email for ${run.eventName} ${state}${why}, so check the Mail room and, if it stays stuck, tell the host the number from the Stage yourself.`,
        }));
      } else {
        const g = m.guestId ? names.get(m.guestId) : undefined;
        const who = g ? guestName(g) : "a VIP";
        out.push(inRun(c, {
          id: `SEND_FAILED:${c.runId}:ESCALATION:${m.guestId ?? m.id}`, kind: "SEND_FAILED", severity: "urgent", tab: "mail", createdAt: m.at,
          ...(g ? { guestId: g.guestId, guestName: guestName(g) } : {}),
          title: `The escalation about ${who} did not send`,
          detail: `The email telling the host that ${who} never replied ${state}${why}, so check the Mail room and contact the host about ${who} yourself.`,
        }));
      }
    } else if (c.live || c.recent) {
      guestProblems.push(m);
    }
  }

  if (guestProblems.length > 0) {
    const first = guestProblems.reduce((a, b) => (b.at < a.at ? b : a));
    const reason = guestProblems.find((m) => m.error)?.error;
    const n = guestProblems.length;
    out.push(inRun(c, {
      id: `SEND_FAILED:${c.runId}:guests`, kind: "SEND_FAILED", severity: c.live ? "soon" : "heads-up", tab: "mail", createdAt: first.at,
      ...(c.live ? { dueAt: c.dueAt } : {}),
      title: `${plural(n, "guest email")} did not send`,
      detail: `${n === 1 ? "One email to a guest" : `${n} emails to guests`} could not be sent${reason ? ` (${clip(reason, 120)})` : ""}, so check the Mail room; they are retried automatically while the problem lasts.`,
    }));
  }
  return out;
}

function unmatchedMail(list: AttentionMessage[], now: number): AttentionItem[] {
  const fresh = list
    .filter((m) => m.direction === "IN" && m.status !== "ignored" && m.kind !== "BOUNCE" && now - m.at <= THRESHOLDS.unmatchedMaxAgeMs)
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  const shown = fresh.slice(0, THRESHOLDS.unmatchedMax);
  const out: AttentionItem[] = shown.map((m) => ({
    id: `UNMATCHED_REPLY:${m.id}`, severity: now - m.at <= THRESHOLDS.unmatchedSoonMs ? "soon" : "heads-up", kind: "UNMATCHED_REPLY",
    runId: null, eventId: null, eventName: null, createdAt: m.at, href: "/mail",
    title: "A message matched no guest or event",
    detail: "A message arrived that could not be tied to any guest, so read it in the Mail room and update the right guest by hand if it was an answer.",
  }));
  const rest = fresh.length - shown.length;
  if (rest > 0) {
    out.push({
      id: "UNMATCHED_REPLY:more", severity: "heads-up", kind: "UNMATCHED_REPLY", runId: null, eventId: null, eventName: null,
      createdAt: fresh[THRESHOLDS.unmatchedMax]?.at ?? now, href: "/mail",
      title: `${plural(rest, "more message")} matched no guest`,
      detail: `${plural(rest, "older message")} could not be tied to a guest, so read them in the Mail room.`,
    });
  }
  return out;
}

// ---------------------------------------------------------------- ordering

/** Urgent first, then soon, then heads-up; within a level the nearest deadline, then the oldest, then the id. */
export function compareAttention(a: AttentionItem, b: AttentionItem): number {
  const s = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (s !== 0) return s;
  const ad = a.dueAt !== undefined;
  const bd = b.dueAt !== undefined;
  if (ad !== bd) return ad ? -1 : 1;
  if (ad && bd && a.dueAt !== b.dueAt) return (a.dueAt as number) - (b.dueAt as number);
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function countAttention(items: readonly AttentionItem[]): { urgent: number; soon: number; headsUp: number } {
  const c = { urgent: 0, soon: 0, headsUp: 0 };
  for (const i of items) {
    if (i.severity === "urgent") c.urgent += 1;
    else if (i.severity === "soon") c.soon += 1;
    else c.headsUp += 1;
  }
  return c;
}

/** Everything a human should act on, most urgent first. Pure and deterministic. */
export function deriveAttention(input: AttentionInput, now: number): AttentionItem[] {
  const all: AttentionItem[] = [];
  const seenRuns = new Set<string>();
  for (const { view, messages } of input.runs) {
    if (!view || seenRuns.has(view.run.runId)) continue;
    seenRuns.add(view.run.runId);
    const c = contextOf(view, now);
    if (!c) continue;
    // Unsent host mail is reported whatever the age of the run; everything else needs a live or recently closed run.
    const mail = sendFailures(c, messages ?? [], now);
    if (c.recent) {
      all.push(
        ...silentVips(c), ...closingSoon(c), ...bounced(c), ...unclear(c), ...plusOnes(c), ...waitlist(c), ...overCapacity(c), ...unmatchedInRun(c),
      );
    }
    all.push(...mail);
  }
  all.push(...unmatchedMail(input.unmatched ?? [], now));
  // No duplicates: the first item with an id wins (ids are unique by construction; this is a belt and braces guard).
  const byId = new Map<string, AttentionItem>();
  for (const it of all) if (!byId.has(it.id)) byId.set(it.id, it);
  return [...byId.values()].sort(compareAttention);
}
