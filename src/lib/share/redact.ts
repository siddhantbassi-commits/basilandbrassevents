/**
 * The privacy core of the client view. `redactRunView` turns a RunView into a ShareView by COPYING a short allow-list of
 * fields into a fresh object. Nothing is deleted from the RunView and passed on, so a field added to the RunView later
 * cannot leak by accident. It never carries: email addresses (guests or host), roster guest ids, free-text dietary notes,
 * reasons, audit or message content, mail counts, warnings, the host address, the Final headcount email text, escalation
 * details, bounce or check-in flags, the mail mode or the run id. Pure and deterministic.
 */
import { createHash, createHmac } from "node:crypto";
import { isDietaryLabel } from "../dietary";
import type { GuestRow, RunView } from "../types";
import type { ShareGuest, ShareView } from "./types";

/** A short opaque id for a guest in this run's view. With a secret it cannot be guessed back to a roster id. */
export function opaqueGuestId(runId: string, guestId: string, secret?: string | null): string {
  const data = `${runId}:${guestId}`;
  const h = secret ? createHmac("sha256", secret).update(`view-guest:${data}`) : createHash("sha256").update(`view-guest:${data}`);
  return h.digest("hex").slice(0, 10);
}

const LETTER = /\p{L}|\p{N}/u;

/** "Meera Iyer" gives "Meera I."; one word gives that word; anything that looks like an address or has no letters gives "Guest". */
export function displayName(raw: string): string {
  const name = (raw ?? "").replace(/^[=+\-@'\s]+/, "").replace(/\s+/g, " ").trim();
  if (!name || name.includes("@") || /\bhttps?:|www\./i.test(name)) return "Guest";
  const clean = (w: string): string => Array.from(w).filter((ch) => LETTER.test(ch) || ch === "'" || ch === "-" || ch === "’").join("").replace(/^[-'’]+|[-'’]+$/g, "");
  const words = name.split(" ").map(clean).filter(Boolean);
  if (words.length === 0) return "Guest";
  const first = Array.from(words[0]!).slice(0, 18).join("");
  if (words.length === 1) return first;
  const lastInitial = Array.from(words[words.length - 1]!).find((ch) => LETTER.test(ch));
  return lastInitial ? `${first} ${lastInitial.toUpperCase()}.` : first;
}

function dietLabels(r: GuestRow): string[] {
  const out: string[] = [];
  for (const d of r.dietary ?? []) {
    const label = isDietaryLabel(d.label) ? d.label : "other";
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

/** Event names are typed by the host; an address pasted into one must not travel. */
const scrub = (s: unknown): string => String(s ?? "").replace(/\S*@\S*/g, "").replace(/\s+/g, " ").trim();

const finiteInt = (n: unknown): number => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);

export function redactRunView(view: RunView, opts: { secret?: string | null; generatedAt?: number } = {}): ShareView {
  const { run, outcome } = view;
  const speed = Number.isFinite(run.clockSpeed) && run.clockSpeed > 1 ? run.clockSpeed : 1;
  const rows = outcome.rows.map((r, i) => ({ r, i }));
  const make = (r: GuestRow): ShareGuest => ({
    id: opaqueGuestId(run.runId, r.guestId, opts.secret),
    name: displayName(r.name),
    status: r.status,
    seats: r.status === "ATTENDING" ? finiteInt(r.seats) : 0,
    vip: r.vip === true,
    dietary: dietLabels(r),
    ...(r.status === "WAITLISTED" ? { ...(r.waitlistPosition ? { waitlistPosition: finiteInt(r.waitlistPosition) } : {}), partySize: Math.max(1, finiteInt(r.requestedSeats)) } : {}),
  });
  const byOpaque = (a: ShareGuest, b: ShareGuest) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  // Seated guests in seating order (VIPs first, then the order they answered, roster order as the last tie-break). The
  // order is all that survives: the timestamps and roster positions that produced it are not sent.
  const seated = rows
    .filter(({ r }) => r.status === "ATTENDING")
    .sort((a, b) => {
      if (a.r.vip !== b.r.vip) return a.r.vip ? -1 : 1;
      const da = a.r.decidedAt ?? Number.POSITIVE_INFINITY;
      const db = b.r.decidedAt ?? Number.POSITIVE_INFINITY;
      return da !== db ? (da < db ? -1 : 1) : a.i - b.i;
    })
    .map(({ r }) => make(r));
  const waiting = rows
    .filter(({ r }) => r.status === "WAITLISTED")
    .sort((a, b) => (a.r.waitlistPosition ?? 1e9) - (b.r.waitlistPosition ?? 1e9) || a.i - b.i)
    .map(({ r }) => make(r));
  const others = rows.filter(({ r }) => r.status === "DECLINED" || r.status === "NO_REPLY").map(({ r }) => make(r)).sort(byOpaque);

  const closed = run.phase === "CLOSED" || run.phase === "CLOSING" || run.phase === "CANCELLED";
  return {
    eventName: scrub(run.eventName),
    eventId: scrub(run.eventId),
    phase: run.phase,
    startedAt: run.startedAt,
    closesAt: run.closesAt,
    closedAt: run.closedAt ?? null,
    now: view.now,
    clockSpeed: speed,
    secondsRemaining: closed && run.phase !== "CLOSING" ? 0 : Math.max(0, Math.floor((run.closesAt - view.now) / speed / 1000)),
    generatedAt: opts.generatedAt ?? Date.now(),
    capacity: finiteInt(outcome.capacity),
    totalHeadcount: finiteInt(outcome.totalHeadcount),
    seatsFree: finiteInt(outcome.seatsFree),
    projectedMin: finiteInt(outcome.projectedMin),
    projectedMax: finiteInt(outcome.projectedMax),
    guests: [...seated, ...waiting, ...others],
  };
}
