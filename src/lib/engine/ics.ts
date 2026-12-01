/**
 * A calendar invite (RFC 5545 iCalendar). Pure: no I/O and no clock reads. The caller passes the DTSTAMP moment in.
 *
 *  - CRLF line endings, content lines folded at 75 octets (never inside a multi-byte character).
 *  - TEXT values escape backslash, semicolon, comma and newline; every other control character is replaced by a
 *    space first, so no text from a spreadsheet can start a new property or close the event early.
 *  - A timed event is DTSTART;TZID=Asia/Kolkata with a VTIMEZONE block (India has no daylight saving); a date-only event
 *    is an all-day VALUE=DATE entry.
 *  - No ORGANIZER and no ATTENDEE: the host's address is never exposed in the file (hostEmail is accepted so callers
 *    have one signature, and deliberately never written).
 *  - The UID is stable (run short code plus guest id), so a re-sent invite updates the same entry; SEQUENCE says which.
 */
import type { EventDetails } from "../types";
import { DEFAULT_DURATION_MINUTES, IST_OFFSET_MIN, formatEventWhere, hasCalendarInvite } from "./event-details";
import { cleanInline } from "./util";

export const ICS_FILENAME = "invite.ics";
export const ICS_CONTENT_TYPE = "text/calendar; charset=utf-8; method=PUBLISH";
/** The line the stored message keeps so the Mail Room (and a sandbox run) can see an invite was attached. */
export const ICS_ATTACHMENT_LINE = `[attachment: ${ICS_FILENAME}]`;
const PRODID = "-//Basil & Brass Events//RSVP Desk//EN";
const MS_MIN = 60_000;
const MS_DAY = 86_400_000;

export interface BuildIcsInput {
  /** Stable unique id, see calendarUid. */
  uid: string;
  eventName: string;
  details: EventDetails;
  /** Accepted, never written (no ORGANIZER email exposure). */
  hostEmail?: string;
  /** 0 for the first version of this invite; raise it when the details change. */
  sequence: number;
  /** The DTSTAMP moment, epoch ms (an injected clock value). */
  now: number;
}

/** run short code + guest id, made safe for a UID (injective: different ids never collide). */
export function calendarUid(shortCode: string, guestId: string): string {
  const safe = (s: string): string => encodeURIComponent(s).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
  return `${safe(shortCode)}-${safe(guestId)}@basilandbrassevents`;
}

/**
 * TEXT value escaping (RFC 5545 3.3.11). A line break (CRLF, CR or LF) becomes the two characters backslash-n; every
 * other control character becomes a space. So no value can ever contain a real line break and start a new property.
 */
export function escapeIcsText(s: string): string {
  const flat = s
    .replace(/\r\n|\r|\n|\u2028|\u2029/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, " ");
  return flat.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

/** Escapes text that is meant to span several lines: the caller joins the lines with a real "\n" which becomes "\\n". */
function escapeMultiline(lines: string[]): string {
  return lines.map(escapeIcsText).join("\\n");
}

/** Folds one content line at 75 octets, continuing with CRLF + one space, never splitting a character. */
export function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let used = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (used + n > limit) {
      out.push(cur);
      cur = "";
      used = 0;
      limit = 74; // the leading space of a continuation line takes one octet
    }
    cur += ch;
    used += n;
  }
  if (cur !== "") out.push(cur);
  return out.join("\r\n ");
}

const p2 = (n: number): string => String(n).padStart(2, "0");

/** "20261212T193000" for an instant, read as India time. */
function istStamp(ms: number): string {
  const d = new Date(ms + IST_OFFSET_MIN * MS_MIN);
  return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}T${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}`;
}
function istDate(ms: number): string {
  return istStamp(ms).slice(0, 8);
}
function utcStamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}T${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z`;
}

/** The .ics text. Throws only when the event has no start (the caller checks hasCalendarInvite first). */
export function buildIcs(input: BuildIcsInput): string {
  const d = input.details;
  if (!hasCalendarInvite(d)) throw new Error("A calendar invite needs an event date");
  const dateOnly = d.dateOnly === true;
  const minutes = Number.isInteger(d.durationMinutes) && (d.durationMinutes as number) > 0 ? (d.durationMinutes as number) : DEFAULT_DURATION_MINUTES;
  const summary = cleanInline(input.eventName, 200) || "Event";
  const where = formatEventWhere(d);
  const descLines: string[] = [];
  if (d.notes) descLines.push(cleanInline(d.notes, 500));
  if (d.dressCode) descLines.push(`Dress code: ${cleanInline(d.dressCode, 80)}`);

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  if (!dateOnly) {
    lines.push(
      "BEGIN:VTIMEZONE",
      "TZID:Asia/Kolkata",
      "BEGIN:STANDARD",
      "DTSTART:19700101T000000",
      "TZOFFSETFROM:+0530",
      "TZOFFSETTO:+0530",
      "TZNAME:IST",
      "END:STANDARD",
      "END:VTIMEZONE",
    );
  }
  lines.push("BEGIN:VEVENT", `UID:${escapeIcsText(input.uid)}`, `DTSTAMP:${utcStamp(input.now)}`, `SEQUENCE:${Math.max(0, Math.trunc(input.sequence) || 0)}`);
  if (dateOnly) {
    const days = Math.max(1, Math.ceil(minutes / 1440));
    lines.push(`DTSTART;VALUE=DATE:${istDate(d.startMs)}`, `DTEND;VALUE=DATE:${istDate(d.startMs + days * MS_DAY)}`);
  } else {
    lines.push(`DTSTART;TZID=Asia/Kolkata:${istStamp(d.startMs)}`, `DTEND;TZID=Asia/Kolkata:${istStamp(d.startMs + minutes * MS_MIN)}`);
  }
  lines.push(`SUMMARY:${escapeIcsText(summary)}`);
  if (where) lines.push(`LOCATION:${escapeIcsText(where)}`);
  if (descLines.length > 0) lines.push(`DESCRIPTION:${escapeMultiline(descLines)}`);
  lines.push("STATUS:CONFIRMED", "TRANSP:OPAQUE", "END:VEVENT", "END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}
