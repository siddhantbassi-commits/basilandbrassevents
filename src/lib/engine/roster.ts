/**
 * parseAndValidateRoster: .xlsx bytes -> Roster, or every problem found, in one pass. Never throws.
 *
 * The file is untrusted. Before exceljs sees it we check, without trusting any header: size, that it is a zip (not an
 * OLE / password-protected container), the zip central directory (entry count, total uncompressed size, ratio), and
 * that each entry really inflates to the size it claims (bounded inflate, so a zip bomb or a lying header is refused
 * before any big allocation). Rules and wording: docs/CONTRACTS.md, "Validation".
 */
import ExcelJS from "exceljs";
import { inflateRawSync } from "node:zlib";
import type { EventSettings, Issue, Roster, RosterGuest, ValidationResult } from "../types";
import { isValidEmail, normaliseEmail } from "../addresses";
import { cleanInline, startsLikeFormula } from "./util";
import { DATE_COLUMNS, DURATION_COLUMN, OPTIONAL_EVENT_COLUMNS, TEXT_COLUMNS, readEventDetails, type RawDetailsRow } from "./event-details";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_GUESTS = 2000;
const MAX_ZIP_ENTRIES = 500;
const MAX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_RATIO = 100; // uncompressed / compressed, checked once the archive is bigger than 1 MB uncompressed
const MAX_MINUTES = 1_051_200; // two years
const MAX_CAPACITY = 1_000_000;
const MAX_ID_LENGTH = 64;

const GUEST_COLUMNS = ["guest_id", "name", "email", "vip"] as const;
const EVENT_COLUMNS = [
  "event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes",
] as const;

const err = (code: string, message: string, extra: Partial<Issue> = {}): Issue => ({ severity: "error", code, message, ...extra });
const warn = (code: string, message: string, extra: Partial<Issue> = {}): Issue => ({ severity: "warning", code, message, ...extra });
const fileFail = (issue: Issue): ValidationResult => ({ ok: false, errors: [issue], warnings: [] });

// ---------------------------------------------------------------- the file as a zip

function inspectZip(u8: Uint8Array): Issue | null {
  const len = u8.byteLength;
  const dv = new DataView(u8.buffer, u8.byteOffset, len);
  const corrupt = (why: string): Issue =>
    err("CORRUPT_FILE", `The file looks damaged (${why}). Please re-save it from Excel as an .xlsx workbook and upload it again.`, { sheet: "File" });
  const tooBig = (why: string): Issue =>
    err("TOO_LARGE", `The file is not accepted: ${why}. A roster is a small spreadsheet (up to 2 MB and ${MAX_GUESTS} guests).`, { sheet: "File" });

  let eocd = -1;
  for (let i = len - 22; i >= Math.max(0, len - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return corrupt("the end of the zip archive is missing");
  const entries = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return corrupt("it uses an unsupported zip format");
  if (entries === 0) return err("NOT_XLSX", "The file is an empty zip archive, not an Excel workbook. Please upload an .xlsx file.", { sheet: "File" });
  if (entries > MAX_ZIP_ENTRIES) return tooBig(`it contains ${entries} internal parts`);
  if (cdOffset + cdSize > eocd) return corrupt("its table of contents is out of range");

  interface Entry { name: string; method: number; comp: number; uncomp: number; lh: number }
  const list: Entry[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let p = cdOffset;
  let totalUncomp = 0;
  let totalComp = 0;
  for (let i = 0; i < entries; i++) {
    if (p + 46 > cdOffset + cdSize || dv.getUint32(p, true) !== 0x02014b50) return corrupt("its table of contents is broken");
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const comp = dv.getUint32(p + 20, true);
    const uncomp = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const lh = dv.getUint32(p + 42, true);
    if (p + 46 + nameLen > cdOffset + cdSize) return corrupt("an entry name runs past the table of contents");
    if ((flags & 1) !== 0) {
      return err("NOT_XLSX", "The file is encrypted or password-protected. Please remove the password (or upload an unprotected copy) and try again.", { sheet: "File" });
    }
    if (comp === 0xffffffff || uncomp === 0xffffffff) return corrupt("it uses an unsupported zip format");
    list.push({ name: decoder.decode(u8.subarray(p + 46, p + 46 + nameLen)), method, comp, uncomp, lh });
    totalUncomp += uncomp;
    totalComp += comp;
    p += 46 + nameLen + extraLen + commentLen;
    if (totalUncomp > MAX_UNCOMPRESSED_BYTES) return tooBig("it expands to far more data than a roster can hold (it looks like a decompression bomb)");
  }
  if (totalUncomp > 1024 * 1024 && totalUncomp / Math.max(1, totalComp) > MAX_RATIO) {
    return tooBig("it is compressed far more than a real spreadsheet ever is (it looks like a decompression bomb)");
  }
  const names = new Set(list.map((e) => e.name));
  if (!names.has("[Content_Types].xml") || !names.has("xl/workbook.xml")) {
    return err("NOT_XLSX", "The file is a zip archive but not an Excel workbook. Please save your roster as an .xlsx file (File, Save As, Excel Workbook) and upload that.", { sheet: "File" });
  }

  // Do not trust the sizes in the headers: inflate every entry with a hard output limit.
  for (const e of list) {
    if (e.lh + 30 > len || dv.getUint32(e.lh, true) !== 0x04034b50) return corrupt("an internal part is missing");
    const start = e.lh + 30 + dv.getUint16(e.lh + 26, true) + dv.getUint16(e.lh + 28, true);
    const end = start + e.comp;
    if (end > len) return corrupt("an internal part is cut short");
    const data = u8.subarray(start, end);
    if (e.method === 0) {
      if (e.comp !== e.uncomp) return corrupt("an internal part has inconsistent sizes");
    } else if (e.method === 8) {
      try {
        const out = inflateRawSync(data, { maxOutputLength: e.uncomp + 1 });
        if (out.length !== e.uncomp) return corrupt("an internal part has inconsistent sizes");
      } catch (ex) {
        const code = (ex as { code?: string } | null)?.code;
        if (code === "ERR_BUFFER_TOO_LARGE") return tooBig("an internal part expands to more than it declares (it looks like a decompression bomb)");
        return corrupt("an internal part cannot be decompressed");
      }
    } else {
      return corrupt("it uses an unsupported compression method");
    }
  }
  return null;
}

// ---------------------------------------------------------------- cells

/** The text a person sees: numbers, dates, booleans, rich text, hyperlinks and formula results all become text. */
function cellText(v: unknown, depth = 0): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "object" && depth < 4) {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.richText)) {
      return o.richText.map((t) => (t && typeof (t as { text?: unknown }).text === "string" ? (t as { text: string }).text : "")).join("");
    }
    if ("formula" in o || "sharedFormula" in o) return cellText(o.result, depth + 1);
    if ("error" in o) return String(o.error);
    if ("text" in o) return cellText(o.text, depth + 1);
  }
  return "";
}

/** Trim, and drop zero-width characters and non-breaking spaces that make equal-looking values differ. */
const ZERO_WIDTH_RE = new RegExp("[\\u200b-\\u200d\\u2060\\ufeff]", "g");
const NBSP_RE = new RegExp("\\u00a0", "g");

function tidy(s: string): string {
  return s.replace(ZERO_WIDTH_RE, "").replace(NBSP_RE, " ").trim();
}

// eslint-disable-next-line no-control-regex
const HAS_CONTROL = /[\u0000-\u001f\u007f]/;

const normHeader = (s: string): string => tidy(s).toLowerCase().replace(/[\s_\-.]+/g, "");
const normSheet = (s: string): string => tidy(s).toLowerCase().replace(/[\s_\-.]+/g, "");

interface Header { cols: Map<string, number>; shown: string[]; extras: string[]; dupes: string[] }

function readHeader(ws: ExcelJS.Worksheet, required: readonly string[]): Header {
  const cols = new Map<string, number>();
  const shown: string[] = [];
  const extras: string[] = [];
  const dupes: string[] = [];
  const wanted = new Set(required.map(normHeader));
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    const raw = tidy(cellText(cell.value));
    if (raw === "") return;
    shown.push(raw);
    const key = normHeader(raw);
    if (wanted.has(key)) {
      if (cols.has(key)) dupes.push(raw);
      else cols.set(key, col);
    } else {
      extras.push(raw);
    }
  });
  return { cols, shown, extras, dupes };
}

interface SheetRow { n: number; get: (col: number | undefined) => string; raw: (col: number | undefined) => unknown; hasAny: boolean }

/** A cell as the program sees it: a Date, a number or text (formula results and rich text unwrapped). */
function rawValue(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v === "number" || typeof v === "string") return v;
  if (typeof v === "object" && depth < 4) {
    const o = v as Record<string, unknown>;
    if ("formula" in o || "sharedFormula" in o) return rawValue(o.result, depth + 1);
    if (Array.isArray(o.richText)) return cellText(v);
    if ("text" in o) return rawValue(o.text, depth + 1);
  }
  return null;
}

/** Rows below the header that contain anything at all. Blank rows (including trailing ones) are skipped. */
function readRows(ws: ExcelJS.Worksheet, limit: number): { rows: SheetRow[]; overflow: boolean } {
  const rows: SheetRow[] = [];
  let overflow = false;
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n < 2) return;
    if (rows.length >= limit) { overflow = true; return; }
    const cells = new Map<number, string>();
    const raws = new Map<number, unknown>();
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const t = tidy(cellText(cell.value));
      if (t !== "") {
        cells.set(col, t);
        raws.set(col, rawValue(cell.value));
      }
    });
    if (cells.size === 0) return;
    rows.push({ n, get: (col) => (col === undefined ? "" : cells.get(col) ?? ""), raw: (col) => (col === undefined ? null : raws.get(col) ?? null), hasAny: true });
  });
  return { rows, overflow };
}

function findSheet(sheets: ExcelJS.Worksheet[], want: string): ExcelJS.Worksheet | undefined {
  return sheets.find((s) => normSheet(s.name) === want);
}

function parsePositiveInt(raw: string, max: number): { ok: true; n: number } | { ok: false; why: "blank" | "bad" | "big" } {
  if (raw === "") return { ok: false, why: "blank" };
  if (!/^\+?\d+(\.0*)?$/.test(raw)) return { ok: false, why: "bad" };
  const n = Number(raw.replace(/^\+/, ""));
  if (!Number.isSafeInteger(n) || n < 1) return { ok: false, why: "bad" };
  if (n > max) return { ok: false, why: "big" };
  return { ok: true, n };
}

function parseVip(raw: string): boolean | null {
  const t = raw.toLowerCase();
  if (t === "" || t === "no" || t === "n" || t === "false" || t === "0") return false;
  if (t === "yes" || t === "y" || t === "true" || t === "1" || t === "vip") return true;
  return null;
}

const quote = (s: string): string => `"${cleanInline(s, 60)}"`;
const list = (xs: string[]): string => xs.map(quote).join(", ");

// ---------------------------------------------------------------- the main function

export async function parseAndValidateRoster(bytes: Uint8Array): Promise<ValidationResult> {
  try {
    return await parse(bytes);
  } catch {
    return fileFail(err("CORRUPT_FILE", "The file could not be read as an Excel workbook. Please re-save it as an .xlsx file and upload it again.", { sheet: "File" }));
  }
}

async function parse(input: Uint8Array): Promise<ValidationResult> {
  if (!(input instanceof Uint8Array)) {
    return fileFail(err("EMPTY_FILE", "No file was received. Please upload your roster as an .xlsx file.", { sheet: "File" }));
  }
  if (input.byteLength === 0) {
    return fileFail(err("EMPTY_FILE", "The file is empty. Please upload your roster as an .xlsx file.", { sheet: "File" }));
  }
  if (input.byteLength > MAX_FILE_BYTES) {
    return fileFail(err("TOO_LARGE", `The file is ${(input.byteLength / 1048576).toFixed(1)} MB; the limit is 2 MB. A roster of up to ${MAX_GUESTS} guests is far smaller than that.`, { sheet: "File" }));
  }
  const isOle = input.byteLength >= 8 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => input[i] === b);
  if (isOle) {
    return fileFail(err("NOT_XLSX", "The file is password-protected or in the old Excel format (.xls). Please remove the password and save it as a plain .xlsx workbook, then upload it again.", { sheet: "File" }));
  }
  const isZip = input.byteLength >= 4 && input[0] === 0x50 && input[1] === 0x4b && input[2] === 0x03 && input[3] === 0x04;
  if (!isZip) {
    return fileFail(err("NOT_XLSX", "This is not an Excel .xlsx file. Please save your roster as an Excel workbook (.xlsx) and upload that.", { sheet: "File" }));
  }
  const zipProblem = inspectZip(input);
  if (zipProblem) return fileFail(zipProblem);

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(input) as unknown as Parameters<typeof wb.xlsx.load>[0]);
  } catch {
    return fileFail(err("CORRUPT_FILE", "The workbook could not be opened; it looks damaged. Please re-save it from Excel as an .xlsx file and upload it again.", { sheet: "File" }));
  }

  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const sheets = wb.worksheets;
  const sheetNames = sheets.map((s) => s.name);
  const guestsWs = findSheet(sheets, "guests");
  const eventWs = findSheet(sheets, "event");

  const found = sheetNames.length > 0 ? `The sheets I found are: ${list(sheetNames)}.` : "The workbook has no sheets at all.";
  if (!guestsWs) errors.push(err("MISSING_SHEET", `The workbook has no sheet named "Guests". ${found} Please add a sheet called Guests with the columns guest_id, name, email and vip.`, { sheet: "Guests" }));
  if (!eventWs) errors.push(err("MISSING_SHEET", `The workbook has no sheet named "Event". ${found} Please add a sheet called Event with one row describing the event.`, { sheet: "Event" }));
  const extraSheets = sheets.filter((s) => s !== guestsWs && s !== eventWs).map((s) => s.name);
  if (extraSheets.length > 0) {
    warnings.push(warn("EXTRA_SHEETS", `The workbook has other sheets that will be ignored: ${list(extraSheets)}. Only Guests and Event are used.`, { sheet: "File" }));
  }

  // ---- Event sheet
  let eventId: string | undefined;
  let hostEmail: string | undefined;
  let event: EventSettings | null = null;
  if (eventWs) {
    const r = readEvent(eventWs, errors, warnings);
    eventId = r.eventId;
    hostEmail = r.hostEmail;
    event = r.event;
  }

  // ---- Guests sheet
  const guests: RosterGuest[] = [];
  if (guestsWs) readGuests(guestsWs, errors, warnings, guests);

  // ---- cross-sheet warnings
  if (event && guests.length > event.venueCapacity) {
    warnings.push(warn("OVER_CAPACITY", `There are ${guests.length} guests but the venue holds ${event.venueCapacity}. If everyone comes, the waitlist will be used (VIPs first, then in the order people reply).`, { sheet: "Event", column: "venue_capacity" }));
  }

  if (errors.length > 0) {
    const out: ValidationResult = { ok: false, errors, warnings };
    if (eventId) out.eventId = eventId;
    if (hostEmail) out.hostEmail = hostEmail;
    return out;
  }
  if (!event) return fileFail(err("CORRUPT_FILE", "The Event sheet could not be read.", { sheet: "Event" }));
  const roster: Roster = { event, guests };
  return { ok: true, roster, warnings };
}

// ---------------------------------------------------------------- Event sheet

function readEvent(
  ws: ExcelJS.Worksheet, errors: Issue[], warnings: Issue[],
): { event: EventSettings | null; eventId?: string; hostEmail?: string } {
  const header = readHeader(ws, [...EVENT_COLUMNS, ...OPTIONAL_EVENT_COLUMNS]);
  for (const c of EVENT_COLUMNS) {
    if (!header.cols.has(normHeader(c))) {
      errors.push(err("MISSING_COLUMN", `The Event sheet is missing the required column "${c}". ${header.shown.length > 0 ? `The columns I found are: ${list(header.shown)}.` : "Row 1 has no column headings."}`, { sheet: "Event", row: 1, column: c }));
    }
  }
  if (header.extras.length > 0) {
    warnings.push(warn("EXTRA_COLUMNS", `The Event sheet has extra columns that will be ignored: ${list(header.extras)}.`, { sheet: "Event" }));
  }
  if (header.dupes.length > 0) {
    warnings.push(warn("DUPLICATE_COLUMN", `The Event sheet repeats the column ${list(header.dupes)}; only the first one is used.`, { sheet: "Event" }));
  }

  const { rows } = readRows(ws, 5);
  let out: { event: EventSettings | null; eventId?: string; hostEmail?: string } = { event: null };
  if (rows.length === 0) {
    errors.push(err("EVENT_NO_DATA", "The Event sheet has no data row. Row 2 must describe the event (event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes).", { sheet: "Event", row: 2 }));
    return out;
  }
  if (rows.length > 1) {
    errors.push(err("MULTIPLE_EVENT_ROWS", `The Event sheet has ${rows.length} data rows (rows ${rows.map((r) => r.n).join(", ")}). Only one event per file is allowed, so please keep a single row.`, { sheet: "Event", row: rows[1].n }));
  }
  const row = rows[0];
  const at = (c: (typeof EVENT_COLUMNS)[number]): number | undefined => header.cols.get(normHeader(c));
  const where = `Event sheet, row ${row.n}`;
  const loc = (column: string): Partial<Issue> => ({ sheet: "Event", row: row.n, column });

  // event_id
  let eventId: string | undefined;
  if (at("event_id") !== undefined) {
    const raw = row.get(at("event_id"));
    if (raw === "") errors.push(err("MISSING_EVENT_ID", `${where}: event_id is missing. Every event needs an id such as EV-01; it starts every email subject.`, loc("event_id")));
    else if (HAS_CONTROL.test(raw) || raw.length > MAX_ID_LENGTH) {
      errors.push(err("BAD_EVENT_ID", `${where}: event_id ${quote(raw)} must be one short line of text (at most ${MAX_ID_LENGTH} characters, no line breaks).`, loc("event_id")));
    } else eventId = raw;
  }
  // event_name
  let eventName: string | undefined;
  if (at("event_name") !== undefined) {
    const raw = row.get(at("event_name"));
    if (raw === "") errors.push(err("MISSING_EVENT_NAME", `${where}: event_name is missing.`, loc("event_name")));
    else eventName = cleanInline(raw, 200);
  }
  // host_email
  let host: string | undefined;
  let hostForNotice: string | undefined;
  if (at("host_email") !== undefined) {
    const raw = row.get(at("host_email"));
    if (raw === "") errors.push(err("NO_HOST_EMAIL", `${where}: host_email is missing, so there is nobody to send the final headcount to.`, loc("host_email")));
    else if (!isValidEmail(raw)) errors.push(err("BAD_HOST_EMAIL", `${where}: host_email ${quote(raw)} is not a valid email address.`, loc("host_email")));
    else { host = normaliseEmail(raw); hostForNotice = host; }
  }
  // numbers
  const num = (c: "venue_capacity" | "reminder_gap_minutes" | "rsvp_window_minutes", max: number): number | undefined => {
    if (at(c) === undefined) return undefined;
    const raw = row.get(at(c));
    const r = parsePositiveInt(raw, max);
    if (r.ok) return r.n;
    const what = r.why === "blank" ? "is blank" : r.why === "big" ? `${quote(raw)} is too large (the most allowed is ${max})` : `is ${quote(raw)}`;
    errors.push(err("BAD_NUMBER", `${where}: ${c} must be a positive whole number but ${what}.`, loc(c)));
    return undefined;
  };
  const capacity = num("venue_capacity", MAX_CAPACITY);
  const gap = num("reminder_gap_minutes", MAX_MINUTES);
  const windowMin = num("rsvp_window_minutes", MAX_MINUTES);

  if (gap !== undefined && windowMin !== undefined && gap >= windowMin) {
    warnings.push(warn("GAP_NOT_BEFORE_WINDOW", `reminder_gap_minutes (${gap}) is not shorter than rsvp_window_minutes (${windowMin}), so no reminder can be sent before the window closes.`, loc("reminder_gap_minutes")));
  }

  // Optional when and where: never an error, a bad value is a warning and that field is ignored.
  const raw: RawDetailsRow = {
    dates: DATE_COLUMNS.flatMap((c) => {
      const col = header.cols.get(normHeader(c));
      return col === undefined ? [] : [{ column: c, col }];
    }).sort((a, b) => a.col - b.col).map((c) => ({ column: c.column, value: row.raw(c.col) })),
  };
  const durCol = header.cols.get(normHeader(DURATION_COLUMN));
  if (durCol !== undefined) raw.duration = { column: DURATION_COLUMN, value: row.raw(durCol) };
  for (const c of TEXT_COLUMNS) {
    const col = header.cols.get(normHeader(c));
    if (col !== undefined) raw[c] = row.raw(col);
  }
  const found = readEventDetails(raw, loc);
  warnings.push(...found.warnings);

  out = { event: null, eventId, hostEmail: hostForNotice };
  if (eventId && eventName && host && capacity !== undefined && gap !== undefined && windowMin !== undefined) {
    out.event = { eventId, eventName, venueCapacity: capacity, hostEmail: host, reminderGapMinutes: gap, rsvpWindowMinutes: windowMin, ...(found.details ? { details: found.details } : {}) };
  }
  return out;
}

// ---------------------------------------------------------------- Guests sheet

function readGuests(ws: ExcelJS.Worksheet, errors: Issue[], warnings: Issue[], out: RosterGuest[]): void {
  const header = readHeader(ws, GUEST_COLUMNS);
  for (const c of GUEST_COLUMNS) {
    if (!header.cols.has(normHeader(c))) {
      errors.push(err("MISSING_COLUMN", `The Guests sheet is missing the required column "${c}". ${header.shown.length > 0 ? `The columns I found are: ${list(header.shown)}.` : "Row 1 has no column headings."}`, { sheet: "Guests", row: 1, column: c }));
    }
  }
  if (header.extras.length > 0) {
    warnings.push(warn("EXTRA_COLUMNS", `The Guests sheet has extra columns that will be ignored: ${list(header.extras)}.`, { sheet: "Guests" }));
  }
  if (header.dupes.length > 0) {
    warnings.push(warn("DUPLICATE_COLUMN", `The Guests sheet repeats the column ${list(header.dupes)}; only the first one is used.`, { sheet: "Guests" }));
  }

  const { rows, overflow } = readRows(ws, MAX_GUESTS);
  if (overflow) {
    errors.push(err("TOO_LARGE", `The Guests sheet has more than ${MAX_GUESTS} guests. Please split the roster into smaller files of up to ${MAX_GUESTS} guests.`, { sheet: "Guests" }));
    return;
  }
  if (rows.length === 0) {
    errors.push(err("EMPTY_GUESTS", "The Guests sheet has no guests. Please add one guest per row under the column headings.", { sheet: "Guests", row: 2 }));
    return;
  }

  const colId = header.cols.get("guestid");
  const colName = header.cols.get("name");
  const colEmail = header.cols.get("email");
  const colVip = header.cols.get("vip");

  const firstRowOfId = new Map<string, number>();
  const firstRowOfIdLower = new Map<string, { id: string; row: number }>();
  const emailRows = new Map<string, { id: string; row: number }[]>();
  const sink: RosterGuest[] = [];

  for (const row of rows) {
    const id = row.get(colId);
    const label = id !== "" ? `Guests sheet, row ${row.n} (guest ${cleanInline(id, MAX_ID_LENGTH)})` : `Guests sheet, row ${row.n}`;
    const at = (column: string): Partial<Issue> => ({ sheet: "Guests", row: row.n, column, ...(id !== "" ? { guestId: cleanInline(id, MAX_ID_LENGTH) } : {}) });

    if (colId !== undefined) {
      if (id === "") errors.push(err("GUEST_NO_ID", `${label}: guest_id is missing. Every guest needs a unique id such as G001.`, at("guest_id")));
      else if (HAS_CONTROL.test(id) || id.includes("|") || id.length > MAX_ID_LENGTH) {
        errors.push(err("BAD_GUEST_ID", `${label}: guest_id ${quote(id)} must be short plain text (at most ${MAX_ID_LENGTH} characters, no line breaks and no "|").`, at("guest_id")));
      } else if (firstRowOfId.has(id)) {
        errors.push(err("DUPLICATE_GUEST_ID", `${label}: guest_id ${quote(id)} is already used on row ${firstRowOfId.get(id)}. Every guest needs a unique id.`, at("guest_id")));
      } else {
        firstRowOfId.set(id, row.n);
        const lower = id.toLowerCase();
        const prior = firstRowOfIdLower.get(lower);
        if (prior) {
          warnings.push(warn("GUEST_ID_DIFFERS_BY_CASE", `${label}: guest_id ${quote(id)} differs only by capital letters from ${quote(prior.id)} on row ${prior.row}. They are treated as two different guests; check this is intended.`, at("guest_id")));
        } else firstRowOfIdLower.set(lower, { id, row: row.n });
      }
    }

    let name = "";
    if (colName !== undefined) {
      const raw = row.get(colName);
      name = cleanInline(raw, 200);
      if (name === "") errors.push(err("GUEST_NO_NAME", `${label}: name is missing.`, at("name")));
      else if (startsLikeFormula(name)) {
        warnings.push(warn("NAME_LOOKS_LIKE_FORMULA", `${label}: the name ${quote(name)} starts with = + - or @. It is kept as plain text and shown safely, never run as a formula.`, at("name")));
      }
    }

    let email = "";
    if (colEmail !== undefined) {
      const raw = row.get(colEmail);
      if (raw === "") errors.push(err("GUEST_NO_EMAIL", `${label}: the email address is missing. Guests can only be reached by email.`, at("email")));
      else if (!isValidEmail(raw)) errors.push(err("GUEST_BAD_EMAIL", `${label}: ${quote(raw)} is not a valid email address.`, at("email")));
      else {
        email = normaliseEmail(raw);
        const bucket = emailRows.get(email) ?? [];
        bucket.push({ id: id || `row ${row.n}`, row: row.n });
        emailRows.set(email, bucket);
      }
    }

    let vip = false;
    if (colVip !== undefined) {
      const raw = row.get(colVip);
      const v = parseVip(raw);
      if (v === null) errors.push(err("BAD_VIP", `${label}: vip is ${quote(raw)}. Please use Yes or No (or leave it blank for No).`, at("vip")));
      else vip = v;
    }

    sink.push({ guestId: id, name, email, vip });
  }

  for (const [email, where] of emailRows) {
    if (where.length > 1) {
      warnings.push(warn("DUPLICATE_EMAIL", `The email address ${quote(email)} is used by more than one guest: ${where.map((w) => `${w.id} (row ${w.row})`).join(", ")}. Each of them will be emailed.`, { sheet: "Guests", row: where[1].row, column: "email" }));
    }
  }
  out.push(...sink);
}
