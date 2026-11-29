/**
 * foldGuest: one guest's ordered history -> their state at `now`.  Pure and deterministic.
 *
 * How a reading becomes a phase (docs/CONTRACTS.md, "Reading to phase"):
 *   OPT_OUT (any confidence)            -> STOP        (OPTED_OUT, doNotContact)
 *   confidence below MIN_CONFIDENCE     -> UNCLEAR
 *   DECLINING                           -> NO          (DECLINED, doNotContact)
 *   COMING, extras clear (0..6)         -> YES         (COMING, seats = 1 + extras)
 *   COMING, extras unknown / ambiguous  -> YES_VAGUE   (one CLARIFY about PLUS_ONES, else seat alone: A15)
 *   UNCLEAR                             -> UNCLEAR     (one CLARIFY about ATTENDANCE, else UNCLEAR_FINAL)
 *   AUTO_REPLY                          -> not a reply at all (A11)
 *
 * Which replies change the state:
 *   - STOP, NO and YES always set the state (a newer resolving reply overrides an older one, A10).
 *   - UNCLEAR never overrides a state that is already resolved (COMING, DECLINED, OPTED_OUT, UNCLEAR_FINAL).
 *   - YES_VAGUE sets the state, except after a host override (the host's count stands).
 *   - A guest who declined or opted out and then says "coming, bringing the family" is seated alone straight away:
 *     we may not email them, so there is nobody to ask (they stay emailable only for the closing notice).
 * decidedAt is the time of the reply that made the answer final (A5).
 *
 * Events after min(now, run.closesAt) never change the answer (A9); SENT events are facts and are always counted.
 */
import type { DietaryItem, GuestEvent, GuestPhase, GuestRecord, GuestState, Reading, RunConfig } from "../types";
import { MAX_EXTRA_SEATS, MIN_CONFIDENCE } from "../types";
import { isDietaryLabel, normaliseDietaryLabel } from "../dietary";
import { cleanInline } from "./util";

export function initialGuestState(guestId: string): GuestState {
  return {
    guestId,
    phase: "NOT_CONTACTED",
    initialSent: false,
    remindersSent: 0,
    clarificationsSent: 0,
    seats: 0,
    plusOneUnknown: false,
    decidedAt: null,
    dietary: [],
    lastReplyAt: null,
    everReplied: false,
    bounced: false,
    doNotContact: false,
    hostOverride: null,
  };
}

export type ReplyKind =
  | { k: "STOP" }
  | { k: "NO" }
  | { k: "YES"; extras: number }
  | { k: "YES_VAGUE" }
  | { k: "UNCLEAR" }
  | { k: "IGNORE" };

/** What a reading means for the state machine. */
export function classifyReading(r: Reading): ReplyKind {
  if (r.intent === "AUTO_REPLY") return { k: "IGNORE" };
  if (r.intent === "OPT_OUT") return { k: "STOP" };
  if (!(typeof r.confidence === "number" && r.confidence >= MIN_CONFIDENCE)) return { k: "UNCLEAR" };
  if (r.intent === "DECLINING") return { k: "NO" };
  if (r.intent === "COMING") {
    const n = r.extraSeats;
    const clear =
      !r.extraSeatsAmbiguous && typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_EXTRA_SEATS;
    return clear ? { k: "YES", extras: n as number } : { k: "YES_VAGUE" };
  }
  return { k: "UNCLEAR" };
}

/** Canonical labels, positive whole counts, short single-line notes. */
export function cleanDietary(items: readonly DietaryItem[] | undefined): DietaryItem[] {
  const out: DietaryItem[] = [];
  for (const it of items ?? []) {
    if (!it || typeof it.label !== "string") continue;
    const count = Math.floor(Number(it.count));
    if (!Number.isFinite(count) || count < 1) continue;
    const note = typeof it.note === "string" ? cleanInline(it.note, 60) : "";
    let label: string;
    let own = note;
    if (isDietaryLabel(it.label)) {
      label = it.label;
    } else {
      label = normaliseDietaryLabel(it.label);
      if (label === "other" && own === "") own = cleanInline(it.label, 60);
    }
    out.push(label === "other" && own !== "" ? { label, count: Math.min(count, 1000), note: own } : { label, count: Math.min(count, 1000) });
  }
  return out;
}

/** "vegan", or for "other" the guest's own words (lower-cased, no colons or bars), else "other". */
export function dietaryKey(item: DietaryItem): string {
  if (item.label !== "other") return item.label;
  const own = cleanInline(item.note ?? "", 40).toLowerCase().replace(/[:|]/g, " ").replace(/\s+/g, " ").trim();
  return own === "" ? "other" : own;
}

/** At close, a guest still being asked something is resolved: extras unknown -> seated alone; else not attending. */
export function resolveAtClose(st: GuestState): GuestState {
  if (st.phase !== "CLARIFYING") return st;
  if (st.plusOneUnknown) {
    return { ...st, phase: "COMING", seats: 1, plusOneUnknown: true, decidedAt: st.decidedAt ?? st.lastReplyAt };
  }
  return { ...st, phase: "UNCLEAR_FINAL", seats: 0, plusOneUnknown: false, dietary: [], decidedAt: st.decidedAt ?? st.lastReplyAt };
}

/** Which question the clarifying email must ask, from the state alone. */
export function clarifyAboutOf(st: GuestState): "ATTENDANCE" | "PLUS_ONES" {
  return st.plusOneUnknown ? "PLUS_ONES" : "ATTENDANCE";
}

const RESOLVED: ReadonlySet<GuestPhase> = new Set<GuestPhase>(["COMING", "DECLINED", "OPTED_OUT", "UNCLEAR_FINAL"]);

/** The highest reminder number sent (0..2). A catch-up reminder numbered 2 counts as both slots used. */
function remindersSentOf(seqs: Set<number>): number {
  if (seqs.size === 0) return 0;
  return Math.min(2, Math.max(1, ...seqs));
}

export function foldGuest(run: RunConfig, guest: GuestRecord, events: GuestEvent[], now: number): GuestState {
  const cutoff = Math.min(now, run.closesAt);
  // Stable sort by time: events that share a timestamp keep the order the store gave them.
  const ordered = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.at - b.e.at || a.i - b.i)
    .map((x) => x.e);

  // One mutable record (not loose variables) so type narrowing never goes stale inside the loop.
  const cur = {
    phase: "NOT_CONTACTED" as GuestPhase,
    seats: 0,
    plusOneUnknown: false,
    decidedAt: null as number | null,
    hostOverride: null as GuestState["hostOverride"],
    doNotContact: false,
    lastDiet: [] as DietaryItem[],
    lastReplyAt: null as number | null,
    everReplied: false,
    bounced: false,
    initialSent: false,
  };
  const reminderSeqs = new Set<number>();
  const clarifySeqs = new Set<number>();

  const decide = (p: GuestPhase, s: number, unknown: boolean, at: number | null): void => {
    cur.phase = p;
    cur.seats = s;
    cur.plusOneUnknown = unknown;
    cur.decidedAt = at;
  };

  for (const ev of ordered) {
    switch (ev.type) {
      case "SENT": {
        if (ev.kind === "INITIAL") {
          cur.initialSent = true;
          if (cur.phase === "NOT_CONTACTED") cur.phase = "AWAITING";
        } else if (ev.kind === "REMINDER") reminderSeqs.add(ev.seq);
        else clarifySeqs.add(ev.seq);
        break;
      }
      case "BOUNCE": {
        if (ev.at <= now) cur.bounced = true;
        break;
      }
      case "HOST_OVERRIDE": {
        if (ev.at > cutoff) break;
        const s = Math.floor(ev.seats);
        if (!Number.isFinite(s) || s < 1) break;
        decide("COMING", s, false, ev.at);
        cur.hostOverride = { seats: s, reason: ev.reason, at: ev.at };
        break;
      }
      case "REPLY": {
        if (ev.at > cutoff) break;
        const kind = classifyReading(ev.reading);
        if (kind.k === "IGNORE") break;
        cur.everReplied = true;
        cur.lastReplyAt = ev.at;
        const clarifiedBefore = clarifySeqs.size >= 1;
        const wasNotAttending = cur.phase === "DECLINED" || cur.phase === "OPTED_OUT";
        const diet = cleanDietary(ev.reading.dietary);
        switch (kind.k) {
          case "STOP":
            decide("OPTED_OUT", 0, false, ev.at);
            cur.doNotContact = true;
            cur.hostOverride = null;
            break;
          case "NO":
            decide("DECLINED", 0, false, ev.at);
            cur.doNotContact = true;
            cur.hostOverride = null;
            break;
          case "YES":
            if (diet.length > 0) cur.lastDiet = diet;
            decide("COMING", 1 + kind.extras, false, ev.at);
            cur.doNotContact = false;
            cur.hostOverride = null;
            break;
          case "YES_VAGUE":
            if (cur.hostOverride !== null) break; // the host's explicit count stands
            if (diet.length > 0) cur.lastDiet = diet;
            if (clarifiedBefore || wasNotAttending) {
              // Asked once already, or not allowed to ask: seat the guest alone and flag it (A15).
              decide("COMING", 1, true, ev.at);
            } else {
              decide("CLARIFYING", 1, true, null);
            }
            cur.doNotContact = false;
            break;
          case "UNCLEAR":
            if (RESOLVED.has(cur.phase)) break; // an unclear reply never overrides a resolved answer
            if (cur.phase === "CLARIFYING") {
              if (clarifiedBefore) {
                if (cur.plusOneUnknown) decide("COMING", 1, true, ev.at);
                else decide("UNCLEAR_FINAL", 0, false, ev.at);
              }
            } else if (clarifiedBefore) {
              decide("UNCLEAR_FINAL", 0, false, ev.at);
            } else {
              decide("CLARIFYING", 0, false, null);
            }
            break;
        }
        break;
      }
    }
  }

  const state: GuestState = {
    guestId: guest.guestId,
    phase: cur.phase,
    initialSent: cur.initialSent,
    remindersSent: remindersSentOf(reminderSeqs),
    clarificationsSent: clarifySeqs.size,
    seats: cur.seats,
    plusOneUnknown: cur.plusOneUnknown,
    decidedAt: cur.decidedAt,
    dietary: cur.phase === "COMING" || cur.phase === "CLARIFYING" ? cur.lastDiet : [],
    lastReplyAt: cur.lastReplyAt,
    everReplied: cur.everReplied,
    bounced: cur.bounced,
    doNotContact: cur.doNotContact,
    hostOverride: cur.hostOverride,
  };
  return now >= run.closesAt ? resolveAtClose(state) : state;
}
