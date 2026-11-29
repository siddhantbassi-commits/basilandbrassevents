import type { GuestRow, GuestStatus } from "@/lib/types";

export interface StatusStyle {
  word: string;
  /** Colour for rings and fills (CSS variable). */
  ring: string;
  tint: string;
  /** Ink for text on the ivory card (CSS variable), AA on the card in both themes. */
  ink: string;
  /** Ink for text on the room's background. */
  text: string;
}

export const STATUS: Record<GuestStatus, StatusStyle> = {
  ATTENDING: { word: "Attending", ring: "var(--attending)", tint: "var(--attending-bg)", ink: "var(--on-card-attending)", text: "var(--attending-text)" },
  DECLINED: { word: "Declined", ring: "var(--declined)", tint: "var(--declined-bg)", ink: "var(--on-card-declined)", text: "var(--declined-text)" },
  WAITLISTED: { word: "Waitlisted", ring: "var(--waitlist)", tint: "var(--waitlist-bg)", ink: "var(--on-card-waitlist)", text: "var(--waitlist-text)" },
  NO_REPLY: { word: "No reply", ring: "var(--noreply)", tint: "var(--noreply-bg)", ink: "var(--on-card-noreply)", text: "var(--noreply-text)" },
};

/** "Neha Rao" gives "NR"; one word gives its first two letters. Strips a neutralising apostrophe and symbols. */
export function initials(name: string): string {
  const words = name
    .replace(/^'+/, "")
    .split(/\s+/)
    .map((w) => Array.from(w).filter((ch) => /\p{L}|\p{N}/u.test(ch)).join(""))
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join("").toUpperCase();
  return (Array.from(words[0])[0] + Array.from(words[words.length - 1])[0]).toUpperCase();
}

/** Fits a name on a card: the first name, plus a last initial when there is room. Always at most `max` characters. */
export function shortName(name: string, max = 11): string {
  const clean = name.replace(/^'+/, "").replace(/\s+/g, " ").trim();
  if (!clean) return "Guest";
  const parts = clean.split(" ");
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const withInitial = last ? `${first} ${Array.from(last)[0]}.` : first;
  const chars = Array.from(withInitial);
  if (chars.length <= max) return withInitial;
  const f = Array.from(first);
  if (f.length <= max) return first;
  return f.slice(0, max - 1).join("") + "…";
}

export function firstName(name: string): string {
  return name.replace(/^'+/, "").trim().split(/\s+/)[0] || "guest";
}

/** Plain-language one-liner used for aria-labels and the table view. */
export function describeRow(r: GuestRow): string {
  const bits = [r.name, STATUS[r.status].word.toLowerCase()];
  if (r.status === "WAITLISTED" && r.waitlistPosition) bits.push(`number ${r.waitlistPosition} in the queue`);
  if (r.status === "ATTENDING") bits.push(r.seats === 1 ? "1 seat" : `${r.seats} seats`);
  if (r.vip) bits.push("VIP");
  return bits.join(", ");
}

export function dietarySummary(r: Pick<GuestRow, "dietary">): string {
  if (r.dietary.length === 0) return "none";
  return r.dietary.map((d) => (d.label === "other" && d.note ? d.note : d.label) + (d.count > 1 ? ` ×${d.count}` : "")).join(", ");
}
