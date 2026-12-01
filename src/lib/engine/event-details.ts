/**
 * Optional event details (when and where): parsing from the Event sheet, hygiene, and plain-English formatting.
 * Pure: no I/O, no clock reads, no randomness, and no imports that need Node, so the browser can use it too.
 *
 * The brief's roster has no date or venue, so these columns are OPTIONAL. A bad value is only ever a WARNING
 * (code BAD_OPTIONAL_FIELD) and the field is ignored: it can never stop a valid roster.
 *
 * Time zone: every time is India time (Asia/Kolkata, UTC+05:30, no daylight saving) unless the host wrote an explicit
 * offset such as "Z" or "+01:00". A date with no time of day is "date only" (an all-day calendar entry).
 */
import type { EventDetails, Issue } from "../types";
import { cleanInline } from "./util";

export const IST_OFFSET_MIN = 330;
export const DEFAULT_DURATION_MINUTES = 180;
export const MIN_DURATION_MINUTES = 15;
export const MAX_DURATION_MINUTES = 1440;
export const MAX_VENUE_NAME = 120;
export const MAX_VENUE_ADDRESS = 240;
export const MAX_DRESS_CODE = 80;
export const MAX_NOTES = 500;

/** Header aliases (matched like every other header: case, spaces, underscores, hyphens and dots ignored). */
export const DATE_COLUMNS = ["event_date_time", "event_date", "date_time", "starts_at"] as const;
export const DURATION_COLUMN = "duration_minutes";
export const TEXT_COLUMNS = ["venue_name", "venue_address", "dress_code", "notes"] as const;
export const OPTIONAL_EVENT_COLUMNS: readonly string[] = [...DATE_COLUMNS, DURATION_COLUMN, ...TEXT_COLUMNS];

const MS_MIN = 60_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const MONTH_LOOKUP: Record<string, number> = {};
MONTH_NAMES.forEach((m, i) => {
  MONTH_LOOKUP[m.toLowerCase()] = i;
  MONTH_LOOKUP[m.slice(0, 3).toLowerCase()] = i;
});
MONTH_LOOKUP.sept = 8;

// ---------------------------------------------------------------- date and time

export interface ParsedWhen { startMs: number; dateOnly: boolean }

const daysIn = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1..12

/** Wall-clock parts (read as India time unless an offset is given) to epoch ms. Null when not a real date and time. */
function fromParts(y: number, m: number, d: number, h: number | null, min: number, offsetMin: number): ParsedWhen | null {
  if (![y, m, d, min, offsetMin].every(Number.isInteger) || (h !== null && !Number.isInteger(h))) return null;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  if (h !== null && (h < 0 || h > 23 || min < 0 || min > 59)) return null;
  const wall = Date.UTC(y, m - 1, d, h ?? 0, h === null ? 0 : min);
  return { startMs: wall - offsetMin * MS_MIN, dateOnly: h === null };
}

/** An Excel date cell reads back as a Date whose UTC parts ARE the wall clock the host typed. */
function fromExcelWall(wallMs: number): ParsedWhen | null {
  if (!Number.isFinite(wallMs)) return null;
  const rounded = Math.round(wallMs / MS_MIN) * MS_MIN;
  const d = new Date(rounded);
  if (Number.isNaN(d.getTime())) return null;
  const dateOnly = d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
  return fromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), dateOnly ? null : d.getUTCHours(), d.getUTCMinutes(), IST_OFFSET_MIN);
}

interface TimeOfDay { h: number; min: number; offsetMin: number }

function parseTimeText(raw: string): TimeOfDay | null {
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:(ist|z|utc|gmt)|([+-])(\d{2}):?(\d{2}))?$/.exec(raw);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  const mer = m[3]?.replace(/\./g, "");
  if (mer) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (mer === "pm" ? 12 : 0);
  } else if (m[2] === undefined) {
    return null; // a bare "7" is too ambiguous: ask for 7 pm or 19:00
  }
  if (h > 23 || min > 59) return null;
  let offsetMin = IST_OFFSET_MIN;
  if (m[4] === "z" || m[4] === "utc" || m[4] === "gmt") offsetMin = 0;
  else if (m[5]) {
    const off = Number(m[6]) * 60 + Number(m[7]);
    if (Number(m[6]) > 14 || Number(m[7]) > 59) return null;
    offsetMin = (m[5] === "-" ? -1 : 1) * off;
  }
  return { h, min, offsetMin };
}

/** Text such as "2026-12-12 19:30", "2026-12-12T19:30", "12 Dec 2026 7:30 pm", "Saturday, 12 December 2026", "12/12/2026 19:30". */
export function parseWhenText(input: string): ParsedWhen | null {
  let s = input.toLowerCase().replace(/[,]/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/^(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?\s+/, "");
  s = s.replace(/\s+(?:at|@)\s+/, " ").replace(/\bhrs?\b/g, "").replace(/\s+/g, " ").trim();
  let y: number, mo: number, d: number, rest: string;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:t|\s+)?(.*)$/.exec(s))) {
    [y, mo, d, rest] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ""];
  } else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s+(.*))?$/.exec(s))) {
    // India writes day first. Only when the second number cannot be a month is it read month first.
    let a = Number(m[1]);
    let b = Number(m[2]);
    if (b > 12 && a <= 12) [a, b] = [b, a];
    [y, mo, d, rest] = [Number(m[3]), b, a, m[4] ?? ""];
  } else if ((m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]+)\.?[\s-]+(\d{4})(?:\s+(.*))?$/.exec(s)) && m[2] !== undefined && MONTH_LOOKUP[m[2]] !== undefined) {
    [y, mo, d, rest] = [Number(m[3]), (MONTH_LOOKUP[m[2]] as number) + 1, Number(m[1]), m[4] ?? ""];
  } else if ((m = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{4})(?:\s+(.*))?$/.exec(s)) && m[1] !== undefined && MONTH_LOOKUP[m[1]] !== undefined) {
    [y, mo, d, rest] = [Number(m[3]), (MONTH_LOOKUP[m[1]] as number) + 1, Number(m[2]), m[4] ?? ""];
  } else return null;
  rest = rest.trim();
  if (rest === "") return fromParts(y, mo, d, null, 0, IST_OFFSET_MIN);
  const t = parseTimeText(rest);
  return t ? fromParts(y, mo, d, t.h, t.min, t.offsetMin) : null;
}

/** Any cell value the Event sheet can hold: a Date, an Excel serial number, or text. Null when it is not a usable date. */
export function parseWhen(value: unknown): ParsedWhen | null {
  if (value instanceof Date) return fromExcelWall(value.getTime());
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 20_000 || value > 80_000) return null; // 1954 to 2118 as an Excel serial
    return fromExcelWall(Math.round((value - 25_569) * 86_400_000));
  }
  if (typeof value === "string") {
    const t = value.trim();
    return t === "" ? null : parseWhenText(t);
  }
  return null;
}

// ---------------------------------------------------------------- duration

/** 180, "180", "90 min", "2 h", "1.5 hours" -> minutes. Null when it is not a number of minutes at all. */
export function parseDurationValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const m = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$/i.exec(value.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? "m").toLowerCase();
  return unit.startsWith("h") ? n * 60 : n;
}

// ---------------------------------------------------------------- the Event sheet row

export interface RawDetailsRow {
  /** Raw values of the date columns found in the sheet, in column order (blank cells included as ""/null). */
  dates: { column: string; value: unknown }[];
  duration?: { column: string; value: unknown };
  venue_name?: unknown;
  venue_address?: unknown;
  dress_code?: unknown;
  notes?: unknown;
}

const blank = (v: unknown): boolean => v === null || v === undefined || (typeof v === "string" && v.trim() === "");

function textOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}

/**
 * Reads the optional columns of the single Event row. Never an error: each problem becomes a BAD_OPTIONAL_FIELD
 * warning and that one field is ignored. Returns `details` only when something displayable is left.
 */
export function readEventDetails(raw: RawDetailsRow, loc: (column: string) => Partial<Issue>): { details?: EventDetails; warnings: Issue[] } {
  const warnings: Issue[] = [];
  const bad = (column: string, message: string): void => {
    warnings.push({ severity: "warning", code: "BAD_OPTIONAL_FIELD", message, ...loc(column) });
  };
  const d: EventDetails = {};

  // ---- date and time: the first date column that has anything in it
  const dateCell = raw.dates.find((c) => !blank(c.value));
  if (dateCell) {
    const parsed = parseWhen(dateCell.value);
    if (parsed) {
      d.startMs = parsed.startMs;
      d.dateOnly = parsed.dateOnly;
    } else {
      const shown = cleanInline(typeof dateCell.value === "string" ? dateCell.value : String(dateCell.value ?? ""), 40);
      bad(dateCell.column, `${dateCell.column} "${shown}" is not a date I can read, so the event will be sent without a date. Try 2026-12-12 19:30 or 12 Dec 2026 7:30 pm (India time).`);
    }
  }

  // ---- duration
  if (raw.duration && !blank(raw.duration.value)) {
    const mins = parseDurationValue(raw.duration.value);
    const shown = cleanInline(typeof raw.duration.value === "string" ? raw.duration.value : String(raw.duration.value ?? ""), 40);
    if (mins === null || !Number.isInteger(mins)) {
      bad(raw.duration.column, `duration_minutes "${shown}" must be a whole number of minutes, so the default of ${DEFAULT_DURATION_MINUTES} minutes is used.`);
    } else if (mins < MIN_DURATION_MINUTES || mins > MAX_DURATION_MINUTES) {
      bad(raw.duration.column, `duration_minutes ${mins} must be between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES}, so the default of ${DEFAULT_DURATION_MINUTES} minutes is used.`);
    } else d.durationMinutes = mins;
  }

  // ---- text fields: one clean line, capped, with a warning when something was cut
  const text = (column: (typeof TEXT_COLUMNS)[number], value: unknown, max: number, key: "venueName" | "venueAddress" | "dressCode" | "notes"): void => {
    const original = textOf(value);
    if (blank(original)) return;
    const full = cleanInline(original, original.length + 8);
    if (full === "") return;
    const capped = cleanInline(original, max);
    if (Array.from(full).length > max) bad(column, `${column} is longer than ${max} characters, so it was shortened.`);
    d[key] = capped;
  };
  text("venue_name", raw.venue_name, MAX_VENUE_NAME, "venueName");
  text("venue_address", raw.venue_address, MAX_VENUE_ADDRESS, "venueAddress");
  text("dress_code", raw.dress_code, MAX_DRESS_CODE, "dressCode");
  text("notes", raw.notes, MAX_NOTES, "notes");

  return { ...(hasEventDetails(d) ? { details: d } : {}), warnings };
}

// ---------------------------------------------------------------- hygiene for stored or foreign values

/** A defensive copy of whatever the database or an API returns: caps, one clean line each, nothing else survives. */
export function sanitizeDetails(raw: unknown): EventDetails | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: EventDetails = {};
  if (typeof r.startMs === "number" && Number.isFinite(r.startMs)) {
    out.startMs = Math.trunc(r.startMs);
    out.dateOnly = r.dateOnly === true;
  }
  if (typeof r.durationMinutes === "number" && Number.isInteger(r.durationMinutes) && r.durationMinutes >= MIN_DURATION_MINUTES && r.durationMinutes <= MAX_DURATION_MINUTES) {
    out.durationMinutes = r.durationMinutes;
  }
  const line = (v: unknown, max: number): string | undefined => {
    const s = cleanInline(v, max);
    return s === "" ? undefined : s;
  };
  const venueName = line(r.venueName, MAX_VENUE_NAME);
  const venueAddress = line(r.venueAddress, MAX_VENUE_ADDRESS);
  const dressCode = line(r.dressCode, MAX_DRESS_CODE);
  const notes = line(r.notes, MAX_NOTES);
  if (venueName) out.venueName = venueName;
  if (venueAddress) out.venueAddress = venueAddress;
  if (dressCode) out.dressCode = dressCode;
  if (notes) out.notes = notes;
  return hasEventDetails(out) ? out : undefined;
}

// ---------------------------------------------------------------- what is there

/** True when there is anything to show a guest: a date, a venue, a dress code or a note (a duration alone is not enough). */
export function hasEventDetails(d: EventDetails | null | undefined): d is EventDetails {
  if (!d) return false;
  return hasCalendarInvite(d) || [d.venueName, d.venueAddress, d.dressCode, d.notes].some((x) => typeof x === "string" && x.trim() !== "");
}

/** A calendar invite needs a start. */
export function hasCalendarInvite(d: EventDetails | null | undefined): d is EventDetails & { startMs: number } {
  return !!d && typeof d.startMs === "number" && Number.isFinite(d.startMs);
}

// ---------------------------------------------------------------- plain English

const istParts = (ms: number) => {
  const d = new Date(Math.floor(ms / MS_MIN) * MS_MIN + IST_OFFSET_MIN * MS_MIN);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), day: d.getUTCDate(), wd: d.getUTCDay(), h: d.getUTCHours(), min: d.getUTCMinutes() };
};

/** "Saturday 12 December 2026" in India time. */
export function formatEventDate(startMs: number): string {
  const p = istParts(startMs);
  return `${WEEKDAYS[p.wd]} ${p.day} ${MONTH_NAMES[p.mo]} ${p.y}`;
}

/** "7:30 pm" in India time. */
export function formatEventClock(startMs: number): string {
  const p = istParts(startMs);
  return `${p.h % 12 === 0 ? 12 : p.h % 12}:${String(p.min).padStart(2, "0")} ${p.h >= 12 ? "pm" : "am"}`;
}

/** "Saturday 12 December 2026, 7:30 pm IST", or "Saturday 12 December 2026" for a date-only event. Null without a date. */
export function formatEventWhen(d: EventDetails | null | undefined): string | null {
  if (!hasCalendarInvite(d)) return null;
  return d.dateOnly === true ? formatEventDate(d.startMs) : `${formatEventDate(d.startMs)}, ${formatEventClock(d.startMs)} IST`;
}

/** "Venue name, address" (either may be missing). Null when neither is given. */
export function formatEventWhere(d: EventDetails | null | undefined): string | null {
  const parts = [d?.venueName, d?.venueAddress].map((x) => (typeof x === "string" ? x.trim() : "")).filter((x) => x !== "");
  return parts.length > 0 ? parts.join(", ") : null;
}

export interface DetailLine { label: "When" | "Where" | "Dress code" | "Note"; value: string }

/** The lines shown to people, in order. Every value is one clean line. */
export function detailLines(d: EventDetails | null | undefined): DetailLine[] {
  if (!hasEventDetails(d)) return [];
  const out: DetailLine[] = [];
  const when = formatEventWhen(d);
  const where = formatEventWhere(d);
  if (when) out.push({ label: "When", value: when });
  if (where) out.push({ label: "Where", value: cleanInline(where, MAX_VENUE_NAME + MAX_VENUE_ADDRESS + 4) });
  if (d.dressCode) out.push({ label: "Dress code", value: cleanInline(d.dressCode, MAX_DRESS_CODE) });
  if (d.notes) out.push({ label: "Note", value: cleanInline(d.notes, MAX_NOTES) });
  return out;
}

/** One short phrase for the host: "Saturday 12 December 2026, 7:30 pm IST at Taj Hall, 12 MG Road". Null when nothing. */
export function summariseEventDetails(d: EventDetails | null | undefined): string | null {
  if (!hasEventDetails(d)) return null;
  const when = formatEventWhen(d);
  const where = formatEventWhere(d);
  if (when && where) return `${when} at ${where}`;
  return when ?? (where ? `at ${where}` : null) ?? d.dressCode ?? d.notes ?? null;
}
