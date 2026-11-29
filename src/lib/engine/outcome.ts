/**
 * computeOutcome (live, provisional) and computeFinal (frozen at close): seating, counts, projections, the exact
 * Final headcount email, escalations and guest notices.
 *
 * Seating inputs (A4): every guest whose phase is COMING with seats >= 1 is a party. A host override counts as COMING
 * with VIP priority (sorted among the VIPs by the time of the override). A guest still being asked how many are coming
 * (extras unknown) is seated provisionally alone and flagged; an unclear attendance is undecided until close, when it
 * becomes "not attending" (A3, A14). Dietary counts cover SEATED people only (A8).
 */
import type {
  DietaryItem, EscalationEmail, FinalEmail, FinalOutcome, GuestRecord, GuestRow, GuestState, Outcome, RunConfig,
} from "../types";
import { MAX_EXTRA_SEATS } from "../types";
import { allocate, type Party } from "./allocate";
import { dietaryKey, initialGuestState, resolveAtClose } from "./fold";
import { cleanInline, cmpStr, subjectEventId } from "./util";

// ---------------------------------------------------------------- the capacity invariant

/** True under vitest / NODE_ENV=test. Used only to decide between "throw" and "degrade" when an invariant breaks. */
export function isStrictEnv(): boolean {
  return (
    typeof process !== "undefined" &&
    typeof process.env === "object" &&
    process.env !== null &&
    (process.env.VITEST !== undefined || process.env.NODE_ENV === "test")
  );
}

/** Seats may never exceed capacity. In tests a violation throws; in production the caller degrades gracefully. */
export function capacityGuard(capacity: number, used: number, strict: boolean = isStrictEnv()): boolean {
  if (used <= capacity) return true;
  if (strict) throw new Error(`engine invariant broken: ${used} seats used, capacity ${capacity}`);
  return false;
}

// ---------------------------------------------------------------- one guest, resolved for seating

interface Resolved {
  g: GuestRecord;
  st: GuestState;
  /** The guest is still being asked how many are coming: seated alone for now, may grow. */
  pendingPlusOnes: boolean;
}

function resolveGuest(g: GuestRecord, raw: GuestState | undefined, closed: boolean): Resolved {
  const base = raw ?? initialGuestState(g.guestId);
  const pendingPlusOnes = base.phase === "CLARIFYING" && base.plusOneUnknown;
  let st = base;
  if (pendingPlusOnes) {
    // Attendance is known; the live view seats them alone (A15 fallback) until they answer.
    st = { ...base, phase: "COMING", seats: 1, decidedAt: base.decidedAt ?? base.lastReplyAt };
  } else if (closed) {
    st = resolveAtClose(base);
  }
  return { g, st, pendingPlusOnes };
}

function isUndecided(r: Resolved): boolean {
  return r.st.phase === "NOT_CONTACTED" || r.st.phase === "AWAITING" || r.st.phase === "CLARIFYING";
}

function isSilentVip(r: Resolved): boolean {
  return r.g.vip && !r.st.everReplied && r.st.hostOverride === null;
}

function partyOf(r: Resolved, seats: number): Party {
  return {
    guestId: r.g.guestId,
    vip: r.g.vip || r.st.hostOverride !== null,
    seats,
    decidedAt: r.st.decidedAt ?? r.st.lastReplyAt ?? 0,
    idx: r.g.idx,
  };
}

function seatsLabel(n: number): string {
  return n === 1 ? "1 seat (alone)" : `${n} seats (guest plus ${n - 1})`;
}

function rowFor(
  r: Resolved, seatsHeld: number, waitPos: number | undefined, closed: boolean,
): GuestRow {
  const { g, st } = r;
  const silent = isSilentVip(r);
  const common = {
    guestId: g.guestId,
    name: g.name,
    email: g.email,
    vip: g.vip,
    phase: st.phase,
    silentVip: silent,
    dietary: st.phase === "COMING" ? st.dietary.map((d) => ({ ...d })) : [],
    decidedAt: st.decidedAt,
    plusOneUnknown: st.phase === "COMING" && st.plusOneUnknown,
    bounced: st.bounced,
  };
  if (st.phase === "COMING" && st.seats >= 1) {
    const how = st.hostOverride !== null
      ? `Host counted them in: ${seatsLabel(st.seats)}`
      : st.plusOneUnknown
        ? "Replied yes; how many are coming with them stayed unclear, so seated alone"
        : `Replied yes, ${seatsLabel(st.seats)}`;
    if (seatsHeld > 0) {
      return { ...common, status: "ATTENDING", seats: seatsHeld, requestedSeats: st.seats, reason: how };
    }
    return {
      ...common, status: "WAITLISTED", seats: 0, requestedSeats: st.seats, waitlistPosition: waitPos,
      reason: `Waitlisted: party of ${st.seats} did not fit`,
    };
  }
  if (st.phase === "DECLINED") {
    return { ...common, status: "DECLINED", seats: 0, requestedSeats: 0, reason: "Declined" };
  }
  if (st.phase === "OPTED_OUT") {
    return { ...common, status: "DECLINED", seats: 0, requestedSeats: 0, reason: "Asked not to be contacted" };
  }
  if (st.phase === "UNCLEAR_FINAL") {
    return { ...common, status: "DECLINED", seats: 0, requestedSeats: 0, reason: "Unclear after clarification" };
  }
  const reason = st.phase === "CLARIFYING"
    ? "Replied, but unclear; waiting for an answer to our one clarifying question"
    : silent
      ? closed ? "VIP did not reply before the window closed (not counted)" : "VIP has not replied yet (not counted)"
      : closed ? "No reply before the window closed" : "No reply yet";
  return { ...common, status: "NO_REPLY", seats: 0, requestedSeats: 0, reason };
}

// ---------------------------------------------------------------- dietary counts over seated people

function countDietary(seated: { r: Resolved; seats: number }[]): { label: string; count: number }[] {
  const totals = new Map<string, number>();
  for (const { r, seats } of seated) {
    // Within one party, merge items of the same label, then never claim more people than the party has.
    const perParty = new Map<string, number>();
    for (const d of r.st.dietary as DietaryItem[]) {
      const key = dietaryKey(d);
      perParty.set(key, (perParty.get(key) ?? 0) + d.count);
    }
    for (const [key, c] of perParty) {
      const n = Math.min(c, seats);
      if (n > 0) totals.set(key, (totals.get(key) ?? 0) + n);
    }
  }
  return [...totals.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => cmpStr(a.label, b.label));
}

// ---------------------------------------------------------------- the outcome

interface Built { outcome: Outcome; resolved: Resolved[]; allocation: ReturnType<typeof allocate> }

function build(run: RunConfig, guests: GuestRecord[], states: Record<string, GuestState>, closed: boolean): Built {
  const cap = Number.isFinite(run.capacity) ? Math.max(0, Math.floor(run.capacity)) : 0;
  const ordered = guests.map((g, i) => ({ g, i })).sort((a, b) => a.g.idx - b.g.idx || a.i - b.i).map((x) => x.g);
  const resolved = ordered.map((g) => resolveGuest(g, states[g.guestId], closed));

  const parties: Party[] = [];
  for (const r of resolved) if (r.st.phase === "COMING" && r.st.seats >= 1) parties.push(partyOf(r, r.st.seats));
  let allocation = allocate(cap, parties);

  if (!capacityGuard(cap, allocation.used)) {
    // Unreachable by construction. Production degrades: keep the longest prefix that fits, waitlist the rest.
    const seated: typeof allocation.seated = [];
    const waitlisted = [...allocation.waitlisted];
    let used = 0;
    for (const s of allocation.seated) {
      if (used + s.seats <= cap) { seated.push(s); used += s.seats; } else waitlisted.push(s);
    }
    allocation = { seated, waitlisted, used };
  }

  const seatsOf = new Map(allocation.seated.map((s) => [s.guestId, s.seats]));
  const posOf = new Map(allocation.waitlisted.map((w, i) => [w.guestId, i + 1]));
  const rows = resolved.map((r) => rowFor(r, seatsOf.get(r.g.guestId) ?? 0, posOf.get(r.g.guestId), closed));

  const byId = new Map(resolved.map((r) => [r.g.guestId, r]));
  const dietary = countDietary(allocation.seated.flatMap((s) => {
    const r = byId.get(s.guestId);
    return r ? [{ r, seats: s.seats }] : [];
  }));

  const total = allocation.used;
  let projectedMin = total;
  let projectedMax = total;
  if (!closed) {
    // Ceiling: every party that wants to come (seated or waitlisted), plus every undecided guest saying yes with the
    // largest party we accept, and everyone still being asked "how many" doing the same. Never above capacity.
    const big = 1 + MAX_EXTRA_SEATS;
    let wanted = 0;
    for (const r of resolved) {
      if (r.st.phase === "COMING" && r.st.seats >= 1) wanted += r.pendingPlusOnes ? big : r.st.seats;
      else if (isUndecided(r) && !r.st.doNotContact) wanted += big;
    }
    projectedMax = Math.min(cap, Math.max(total, wanted));
    // Floor: nobody undecided turns up; guests still being asked "how many" are seated alone (already in `total`).
    projectedMin = total;
  }

  const silentVips = resolved.filter(isSilentVip).map((r) => r.g.guestId);
  const outcome: Outcome = {
    rows,
    capacity: cap,
    totalHeadcount: total,
    seatsFree: Math.max(0, cap - total),
    dietary,
    waitlist: allocation.waitlisted.map((w) => ({ guestId: w.guestId, seats: w.seats })),
    projectedMin,
    projectedMax,
    silentVips,
  };
  return { outcome, resolved, allocation };
}

/** Live, provisional view of the room at `now`. Seats never exceed capacity. */
export function computeOutcome(
  run: RunConfig, guests: GuestRecord[], states: Record<string, GuestState>, now: number,
): Outcome {
  return build(run, guests, states, now >= run.closesAt).outcome;
}

// ---------------------------------------------------------------- the Final headcount email

function safeId(id: string): string {
  return id.replace(/[\r\n|]/g, "_");
}

/** The exact format in docs/CONTRACTS.md. No trailing newline. */
export function buildFinalEmail(eventId: string, outcome: Outcome): FinalEmail {
  const lines = outcome.rows.map((r) => `${safeId(r.guestId)} | ${r.status} | ${r.status === "ATTENDING" ? r.seats : 0}`);
  const diet = outcome.dietary.length > 0 ? outcome.dietary.map((d) => `${d.label}: ${d.count}`) : ["none"];
  const body = [...lines, "", `Total headcount: ${outcome.totalHeadcount}`, "", "Dietary requirements:", ...diet].join("\n");
  return { subject: `[${subjectEventId(eventId)}] Final headcount`, body };
}

export interface ParsedFinalEmail {
  lines: { guestId: string; status: string; seats: number }[];
  totalHeadcount: number;
  dietary: { label: string; count: number }[];
}

/** Reads a Final headcount body back into numbers. null when the text does not follow the format. */
export function parseFinalEmail(body: string): ParsedFinalEmail | null {
  const all = body.replace(/\r\n/g, "\n").split("\n");
  const totalAt = all.findIndex((l) => /^Total headcount: \d+$/.test(l));
  const dietAt = all.indexOf("Dietary requirements:");
  if (totalAt < 0 || dietAt < totalAt) return null;
  const lines: ParsedFinalEmail["lines"] = [];
  for (const l of all.slice(0, totalAt)) {
    if (l === "") continue;
    const m = /^(.*) \| (ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| (\d+)$/.exec(l);
    if (!m) return null;
    lines.push({ guestId: m[1], status: m[2], seats: Number(m[3]) });
  }
  const dietary: ParsedFinalEmail["dietary"] = [];
  for (const l of all.slice(dietAt + 1)) {
    if (l === "" || l === "none") continue;
    const m = /^(.*): (\d+)$/.exec(l);
    if (!m) return null;
    dietary.push({ label: m[1], count: Number(m[2]) });
  }
  return { lines, totalHeadcount: Number(/\d+$/.exec(all[totalAt])![0]), dietary };
}

// ---------------------------------------------------------------- escalation

function buildEscalation(run: RunConfig, row: GuestRow, outcome: Outcome): EscalationEmail {
  const name = cleanInline(row.name, 80) || row.guestId;
  const email = cleanInline(row.email, 120);
  const id = safeId(row.guestId);
  const free = outcome.seatsFree;
  const event = cleanInline(run.eventName, 100) || cleanInline(run.eventId, 64);
  const body = [
    "Hello,",
    "",
    `${name} (guest ${id}, ${email}) is a VIP guest for ${event}. They did not reply to our invitation or reminders before the RSVP window closed.`,
    "",
    "They are NOT counted in the headcount. In the Final headcount email they appear as:",
    `${id} | NO_REPLY | 0`,
    row.bounced ? "\nNote: our email to this address bounced, so they may never have received the invitation." : "",
    "",
    `Seats still free at close: ${free} of ${outcome.capacity}.`,
    "",
    "What you can do:",
    `- Contact ${name} yourself, by phone or in person, to find out whether they plan to attend.`,
    "- Open the Curtain Call app, find this guest and decide how to handle their seat there.",
    "",
    "The Final headcount email is sent once and does not change after it is sent. This is the only message we will send about this guest.",
    "",
    "Basil & Brass Events, Pune",
  ].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
  return { guestId: row.guestId, subject: `[${subjectEventId(run.eventId)}] ESCALATION [${id}]`, body };
}

// ---------------------------------------------------------------- the frozen result

/** The frozen result at window close, including the exact Final headcount email, escalations and guest notices. */
export function computeFinal(
  run: RunConfig, guests: GuestRecord[], states: Record<string, GuestState>,
): FinalOutcome {
  const { outcome, resolved } = build(run, guests, states, true);
  const finalEmail = buildFinalEmail(run.eventId, outcome);
  const rowById = new Map(outcome.rows.map((r) => [r.guestId, r]));

  const escalations = outcome.silentVips.flatMap((id) => {
    const row = rowById.get(id);
    return row ? [buildEscalation(run, row, outcome)] : [];
  });

  const guestNotices: FinalOutcome["guestNotices"] = [];
  for (const r of resolved) {
    if (r.st.doNotContact) continue;
    const row = rowById.get(r.g.guestId);
    if (!row) continue;
    if (row.status === "ATTENDING") guestNotices.push({ guestId: row.guestId, kind: "CONFIRMED" });
    else if (row.status === "WAITLISTED") guestNotices.push({ guestId: row.guestId, kind: "WAITLISTED_NOTICE" });
  }
  return { ...outcome, finalEmail, escalations, guestNotices };
}
