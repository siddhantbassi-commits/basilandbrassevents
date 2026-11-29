/**
 * Small pure helpers shared by the engine files: text hygiene, HTML escaping, IST time formatting.
 * No I/O, no clock reads, no randomness.
 */

export const BRAND_NAME = "Basil & Brass Events, Pune";

const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "5:45 pm IST on 29 Nov". Minutes are floored, so a guest is never told a later time than the real one. */
export function formatIst(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return "the closing time";
  const d = new Date(Math.floor(epochMs / 60000) * 60000 + IST_OFFSET_MS);
  const h24 = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const suffix = h24 >= 12 ? "pm" : "am";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(minutes).padStart(2, "0")} ${suffix} IST on ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

// Control characters, zero-width and bidi characters, line and paragraph separators.
// eslint-disable-next-line no-control-regex
const INVISIBLE_RE = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff]", "g");

/**
 * Single-line, safe-to-print version of untrusted text: control and invisible characters become spaces,
 * runs of whitespace collapse, and the result is at most `max` characters (ending in "…" when it was cut).
 */
export function cleanInline(raw: unknown, max = 200): string {
  if (typeof raw !== "string" && typeof raw !== "number") return "";
  let s = String(raw).slice(0, Math.max(max * 4, 64));
  s = s.replace(INVISIBLE_RE, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  return chars.slice(0, Math.max(0, max - 1)).join("").trimEnd() + "…";
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Neutralises spreadsheet formula injection for display and export: a cell that would start with = + - @
 * (or a tab / carriage return) gets a leading apostrophe so Excel and Sheets read it as text.
 */
export function neutraliseCell(s: string): string {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function startsLikeFormula(s: string): boolean {
  return /^[=+\-@]/.test(s.trim());
}

/** The event id as it appears in a subject line: one line, no control characters. */
export function subjectEventId(eventId: string | undefined | null): string {
  const id = cleanInline(eventId ?? "", 64).replace(/[[\]]/g, "");
  return id.length > 0 ? id : "NO-EVENT-ID";
}

/** Plural helper for plain English. */
export function plural(n: number, one: string, many: string): string {
  return n === 1 ? `${n} ${one}` : `${n} ${many}`;
}

/** Locale-independent string comparison (code unit order). */
export function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
