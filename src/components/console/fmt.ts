/** Small pure formatting helpers shared by the console. Browser-safe, no I/O. */
import type { GuestRow, GuestStatus, MessageKind, MessageRecord, RunPhase } from "@/lib/types";

const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "5:45 pm" in India time. */
export function istClock(ms: number): string {
  if (!Number.isFinite(ms)) return "?";
  const d = new Date(Math.floor(ms / 60000) * 60000 + IST_OFFSET_MS);
  const h = d.getUTCHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}`;
}

/** "29 Nov, 5:45 pm" in India time. */
export function istStamp(ms: number): string {
  if (!Number.isFinite(ms)) return "?";
  const d = new Date(Math.floor(ms / 60000) * 60000 + IST_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${istClock(ms)}`;
}

/** 90 -> "1 min 30 s"; 3700 -> "1 h 1 min". Input in seconds. */
export function durationWords(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 === 0 || m >= 10 ? `${m} min` : `${m} min ${s % 60} s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 48) return rm ? `${h} h ${rm} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return `${d} d ${h % 24} h`;
}

export const minutesWords = (min: number): string => durationWords(min * 60);

/** Minutes of virtual time left, as words, given virtual now and close. */
export function remainingWords(now: number, closesAt: number): string {
  const left = closesAt - now;
  if (left <= 0) return "closed";
  return `${durationWords(left / 1000)} left`;
}

export const STATUS_LABEL: Record<GuestStatus, string> = {
  ATTENDING: "Attending",
  DECLINED: "Declined",
  WAITLISTED: "Waitlisted",
  NO_REPLY: "No reply",
};

export const PHASE_LABEL: Record<RunPhase, string> = { OPEN: "Open", CLOSING: "Closing", CLOSED: "Closed", CANCELLED: "Cancelled" };

export const KIND_LABEL: Record<MessageKind, string> = {
  INITIAL: "First invitation",
  REMINDER: "Reminder",
  CLARIFY: "Clarifying question",
  CONFIRMED: "Seat confirmed",
  WAITLISTED_NOTICE: "Waitlist notice",
  FINAL_HEADCOUNT: "Final headcount",
  ESCALATION: "VIP escalation",
  ROSTER_PROBLEM: "Roster problem",
  REPLY: "Guest reply",
  BOUNCE: "Bounce",
  OTHER: "Other",
};

/** Plain words for what a status means, used in "Why this number". */
export function ruleForRow(row: GuestRow, closed: boolean): string {
  switch (row.status) {
    case "ATTENDING":
      if (row.phase === "COMING" && row.reason.startsWith("Host")) return "The host counted this guest in by hand, with a reason on record.";
      return `Replied yes and the whole party of ${row.requestedSeats} fits in the room, so ${row.seats} ${row.seats === 1 ? "seat is" : "seats are"} ${closed ? "confirmed" : "held for now (seats are only frozen when the window closes)"}.`;
    case "WAITLISTED":
      return `Replied yes, but the party of ${row.requestedSeats} did not fit whole in the seats left at their turn. Parties are never split. They stand ${row.waitlistPosition ? `number ${row.waitlistPosition}` : "in the queue"} on the waitlist and are told so when the window closes.`;
    case "DECLINED":
      if (row.phase === "OPTED_OUT") return "Asked not to be contacted. No email of any kind goes to them again, and they are listed as DECLINED with 0 seats.";
      if (row.phase === "UNCLEAR_FINAL") return "Still unclear after the one clarifying email, so they are counted as not attending (DECLINED with 0 seats).";
      return "Said they cannot come. They are never emailed again. If they write again inside the window, they are read again.";
    case "NO_REPLY":
      if (row.silentVip) return "A VIP who has not replied. Their seat is not counted. When the window closes the host gets a separate escalation email, or the host can count them in by hand.";
      if (row.bounced) return "Their invitation bounced, so no reminders go to this address. They are listed as NO_REPLY with 0 seats.";
      return "No reply yet. Up to two reminders go out, only before the window closes. No reply by the close means NO_REPLY with 0 seats.";
  }
}

export function statusIconName(s: GuestStatus): "check" | "x" | "clock" | "mail" {
  return s === "ATTENDING" ? "check" : s === "DECLINED" ? "x" : s === "WAITLISTED" ? "clock" : "mail";
}

/** Run time from a real timestamp (stored message times are real; the run's own clock may be faster). */
export function toRunTime(run: { startedAt: number; clockSpeed: number }, realMs: number): number {
  return run.clockSpeed > 1 ? Math.round(run.startedAt + (realMs - run.startedAt) * run.clockSpeed) : realMs;
}

export function sortMessagesByTime(list: MessageRecord[]): MessageRecord[] {
  return [...list].sort((a, b) => a.at - b.at || a.seq - b.seq);
}

/** Safe single-line display of untrusted text. */
export function oneLine(s: string, max = 140): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function initials(name: string): string {
  const parts = name.replace(/^[=+\-@]+/, "").split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1]![0]! : "")).toUpperCase();
}

/** Display-safe name: a leading =,+,-,@ is neutralised (as the contract says). */
export function safeName(name: string): string {
  return /^[=+\-@]/.test(name) ? `'${name}` : name;
}
