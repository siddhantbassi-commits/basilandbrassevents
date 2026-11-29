/**
 * THE ORACLE: a deliberately simple, differently-structured second implementation of "who is seated and what is the
 * final headcount", working from RAW EVENT LISTS. It imports nothing from src/lib/engine, only the shared types.
 *
 * How it differs from the engine on purpose:
 *   - The engine folds events forward into a state machine. The oracle scans the list BACKWARDS for the one event that
 *     decides each guest ("the last effective event") and reads everything else off that.
 *   - The engine sorts parties and walks the sorted list. The oracle repeatedly picks the best remaining party by a
 *     linear scan, one at a time.
 *   - The engine builds the email from rows. The oracle builds it from its own per-guest records with string concatenation.
 *
 * The rules it encodes are docs/CONTRACTS.md A1 to A15 (written out again here in the simplest form):
 *   - A reply is one of: auto (ignored), stop, no, yes(extras), vague (coming, extras unclear), unclear.
 *     stop = OPT_OUT at any confidence; below 0.6 confidence = unclear; DECLINING = no; COMING with extras null/ambiguous/
 *     outside 0..6 = vague; COMING otherwise = yes.
 *   - Only replies and overrides at or before closesAt count.
 *   - The deciding event is the last one that is effective: an override, yes, no or stop always; a vague one unless the
 *     nearest earlier "hard" event (override/yes/no/stop) is an override; unclear replies never decide when something
 *     harder exists.
 *   - yes -> seats 1+extras at that reply's time. no/stop -> out. override -> seats at the override's time with VIP priority.
 *   - vague -> one seat alone, flagged; the time is the vague reply's time if a clarification had already been sent before
 *     it or the guest had declined/opted out before it; otherwise the time of the first later unclear reply that came after
 *     a clarification was sent, or else the time of the last reply.
 *   - Only unclear replies -> not attending (DECLINED). No reply at all -> NO_REPLY.
 *   - Seating: VIPs (including overrides) first, then decision time, then roster index; whole parties only; keep walking.
 *   - Dietary: for seated parties only; the party's list comes from the last yes/vague reading that states one; each
 *     label is capped at the party's seats; "other" counts under the guest's own words.
 */
import type { GuestEvent, Reading } from "../src/lib/types";

export interface OracleGuest { guestId: string; idx: number; vip: boolean }
export interface OracleInput {
  capacity: number;
  closesAt: number;
  guests: OracleGuest[];
  events: Record<string, GuestEvent[]>;
}
export interface OracleRow {
  guestId: string;
  status: "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";
  seats: number;
  requested: number;
  waitlistPosition?: number;
  decidedAt: number | null;
  plusOneUnknown: boolean;
}
export interface OracleResult {
  rows: OracleRow[];
  total: number;
  waitlist: string[];
  dietary: [string, number][];
  body: string;
  silentVips: string[];
}

type Kind = "auto" | "stop" | "no" | "yes" | "vague" | "unclear";

function kindOf(r: Reading): Kind {
  if (r.intent === "AUTO_REPLY") return "auto";
  if (r.intent === "OPT_OUT") return "stop";
  if (r.confidence < 0.6) return "unclear";
  if (r.intent === "DECLINING") return "no";
  if (r.intent === "UNCLEAR") return "unclear";
  const n = r.extraSeats;
  const good = !r.extraSeatsAmbiguous && n !== null && Number.isInteger(n) && n >= 0 && n <= 6;
  return good ? "yes" : "vague";
}

interface Entry {
  at: number;
  type: "reply" | "override";
  kind: Kind; // for overrides: "yes" is never used; check `type`
  reading?: Reading;
  seats: number; // override seats, or 1 + extras for yes
  clarBefore: number; // clarifying emails sent before this entry
}

const isHard = (e: Entry): boolean => e.type === "override" || e.kind === "yes" || e.kind === "no" || e.kind === "stop";

function entriesOf(events: GuestEvent[], closesAt: number): Entry[] {
  const out: Entry[] = [];
  const clarSeqs = new Set<number>();
  for (const ev of events) {
    if (ev.type === "SENT" && ev.kind === "CLARIFY") clarSeqs.add(ev.seq);
    if (ev.type === "REPLY" && ev.at <= closesAt) {
      const kind = kindOf(ev.reading);
      if (kind === "auto") continue;
      out.push({
        at: ev.at, type: "reply", kind, reading: ev.reading,
        seats: kind === "yes" ? 1 + (ev.reading.extraSeats as number) : 0, clarBefore: clarSeqs.size,
      });
    }
    if (ev.type === "HOST_OVERRIDE" && ev.at <= closesAt && Math.floor(ev.seats) >= 1) {
      out.push({ at: ev.at, type: "override", kind: "yes", seats: Math.floor(ev.seats), clarBefore: clarSeqs.size });
    }
  }
  return out;
}

/** A vague reply is ignored when the nearest earlier hard event is a host override. */
function ignoredVague(es: Entry[], i: number): boolean {
  if (es[i].type !== "reply" || es[i].kind !== "vague") return false;
  for (let j = i - 1; j >= 0; j--) if (isHard(es[j])) return es[j].type === "override";
  return false;
}

function effective(es: Entry[], i: number): boolean {
  const e = es[i];
  if (isHard(e)) return true;
  if (e.kind === "vague") return !ignoredVague(es, i);
  return false;
}

interface Verdict {
  status: "COMING" | "OUT" | "NONE";
  seats: number;
  at: number | null;
  vip: boolean; // override priority
  unknown: boolean;
  replied: boolean;
  diet: { key: string; count: number }[];
}

function ownKey(label: string, note: string | undefined): string {
  if (label !== "other") return label;
  const own = (note ?? "").replace(/[:|]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return own === "" ? "other" : own;
}

function decide(events: GuestEvent[], closesAt: number): Verdict {
  const es = entriesOf(events, closesAt);
  const replied = es.some((e) => e.type === "reply");
  const verdict: Verdict = { status: "NONE", seats: 0, at: null, vip: false, unknown: false, replied, diet: [] };

  // the dietary list: the last yes/vague reading (not ignored) that states one
  for (let i = es.length - 1; i >= 0; i--) {
    const e = es[i];
    if (e.type !== "reply" || !(e.kind === "yes" || e.kind === "vague") || ignoredVague(es, i)) continue;
    const items = (e.reading?.dietary ?? []).filter((d) => Math.floor(d.count) >= 1);
    if (items.length > 0) {
      verdict.diet = items.map((d) => ({ key: ownKey(d.label, d.note), count: Math.floor(d.count) }));
      break;
    }
  }

  // the deciding event: the last effective one
  let p = -1;
  for (let i = es.length - 1; i >= 0; i--) {
    if (effective(es, i)) { p = i; break; }
  }
  if (p < 0) {
    if (replied) { verdict.status = "OUT"; verdict.at = es[es.length - 1].at; } // only unclear replies: not attending
    return verdict;
  }
  const e = es[p];
  if (e.type === "override") return { ...verdict, status: "COMING", seats: e.seats, at: e.at, vip: true };
  if (e.kind === "no" || e.kind === "stop") return { ...verdict, status: "OUT", at: e.at };
  if (e.kind === "yes") return { ...verdict, status: "COMING", seats: e.seats, at: e.at };

  // vague: seated alone, flagged. Work out who it was decided by.
  let before: Entry | null = null;
  for (let j = p - 1; j >= 0; j--) if (effective(es, j) && (isHard(es[j]) || es[j].kind === "vague")) { before = es[j]; break; }
  const wasOut = before !== null && before.type === "reply" && (before.kind === "no" || before.kind === "stop");
  let at: number;
  if (e.clarBefore >= 1 || wasOut) at = e.at;
  else {
    const later = es.slice(p + 1).find((x) => x.type === "reply" && x.kind === "unclear" && x.clarBefore >= 1);
    at = later ? later.at : es[es.length - 1].at;
  }
  return { ...verdict, status: "COMING", seats: 1, at, unknown: true };
}

export function oracle(input: OracleInput): OracleResult {
  const guests = [...input.guests].sort((a, b) => a.idx - b.idx);
  const verdicts = new Map<string, Verdict>();
  for (const g of guests) verdicts.set(g.guestId, decide(input.events[g.guestId] ?? [], input.closesAt));

  // seating: pick the best remaining party, one at a time
  let remaining = guests.filter((g) => verdicts.get(g.guestId)!.status === "COMING");
  const priorityVip = (g: OracleGuest): boolean => g.vip || verdicts.get(g.guestId)!.vip;
  const better = (a: OracleGuest, b: OracleGuest): boolean => {
    if (priorityVip(a) !== priorityVip(b)) return priorityVip(a);
    const ta = verdicts.get(a.guestId)!.at ?? 0;
    const tb = verdicts.get(b.guestId)!.at ?? 0;
    if (ta !== tb) return ta < tb;
    return a.idx < b.idx;
  };
  const cap = Math.max(0, Math.floor(input.capacity));
  const seatedIds = new Set<string>();
  const waitIds: string[] = [];
  let used = 0;
  while (remaining.length > 0) {
    let best = remaining[0];
    for (const g of remaining) if (better(g, best)) best = g;
    remaining = remaining.filter((g) => g !== best);
    const need = verdicts.get(best.guestId)!.seats;
    if (used + need <= cap) { used += need; seatedIds.add(best.guestId); } else waitIds.push(best.guestId);
  }

  const rows: OracleRow[] = guests.map((g) => {
    const v = verdicts.get(g.guestId)!;
    const base = { guestId: g.guestId, decidedAt: v.at, plusOneUnknown: v.status === "COMING" && v.unknown };
    if (v.status === "COMING") {
      if (seatedIds.has(g.guestId)) return { ...base, status: "ATTENDING" as const, seats: v.seats, requested: v.seats };
      return { ...base, status: "WAITLISTED" as const, seats: 0, requested: v.seats, waitlistPosition: waitIds.indexOf(g.guestId) + 1 };
    }
    if (v.status === "OUT") return { ...base, status: "DECLINED" as const, seats: 0, requested: 0 };
    return { ...base, status: "NO_REPLY" as const, seats: 0, requested: 0 };
  });

  const counts = new Map<string, number>();
  for (const g of guests) {
    if (!seatedIds.has(g.guestId)) continue;
    const v = verdicts.get(g.guestId)!;
    const party = new Map<string, number>();
    for (const d of v.diet) party.set(d.key, (party.get(d.key) ?? 0) + d.count);
    for (const [k, c] of party) counts.set(k, (counts.get(k) ?? 0) + Math.min(c, v.seats));
  }
  const dietary = [...counts.entries()].filter(([, c]) => c > 0).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  let body = "";
  for (const r of rows) body += `${r.guestId} | ${r.status} | ${r.status === "ATTENDING" ? r.seats : 0}\n`;
  body += `\nTotal headcount: ${used}\n\nDietary requirements:\n`;
  body += dietary.length === 0 ? "none" : dietary.map(([k, c]) => `${k}: ${c}`).join("\n");

  const silentVips = guests
    .filter((g) => g.vip && !verdicts.get(g.guestId)!.replied && !verdicts.get(g.guestId)!.vip)
    .map((g) => g.guestId);

  return { rows, total: used, waitlist: waitIds, dietary, body, silentVips };
}

// ---------------------------------------------------------------- independent classification used by the send checks

/** The kind of a reading, exported so the planning tests can judge sends without touching the engine's fold. */
export function replyKind(r: Reading): Kind {
  return kindOf(r);
}
