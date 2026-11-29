/**
 * Builds .xlsx rosters for tests (engine, service and API tests can all use this).
 *
 *   const bytes = await buildRosterXlsx();                                  // the template's shape, 3 guests
 *   await buildRosterXlsx({ guests: makeGuests(40, { vipEvery: 5 }) });
 *   await buildRosterXlsx({ guestsSheet: null });                           // drop the Guests sheet
 *   await buildRosterXlsx({ blank: [{ sheet: "Guests", row: 3, column: "email" }] });
 *   await buildRosterXlsx({ renameHeaders: { Guests: { email: "E-Mail" } } });
 *   await buildRosterXlsx({ extraSheets: ["Notes"] });
 *   await buildRosterXlsx({ cells: [{ sheet: "Event", row: 2, column: "venue_capacity", value: { formula: "6*10", result: 60 } }] });
 *
 * Rows are 1-based as the host sees them (row 1 is the header, the first guest is row 2).
 * Also exports small generators of hostile files: a password-protected container, a zip bomb, a lying zip header.
 */
import ExcelJS from "exceljs";
import JSZip from "jszip";

export interface GuestInput {
  guest_id?: unknown;
  name?: unknown;
  email?: unknown;
  vip?: unknown;
  [extra: string]: unknown;
}

export interface EventInput {
  event_id?: unknown;
  event_name?: unknown;
  venue_capacity?: unknown;
  host_email?: unknown;
  reminder_gap_minutes?: unknown;
  rsvp_window_minutes?: unknown;
  [extra: string]: unknown;
}

export type SheetKey = "Guests" | "Event";

export interface BuildRosterOptions {
  /** Guest rows. Default: three sample guests, one VIP. */
  guests?: GuestInput[];
  /** The event data row, merged over the defaults. `null` writes no data row at all. */
  event?: EventInput | null;
  /** Several event data rows (overrides `event`), to test "one event per file". */
  eventRows?: EventInput[];
  /** Sheet names; `null` leaves that sheet out of the workbook. */
  guestsSheet?: string | null;
  eventSheet?: string | null;
  /** Remove these columns (by canonical name) from a sheet. */
  dropColumns?: Partial<Record<SheetKey, string[]>>;
  /** Rename headers: { Guests: { email: "E-Mail" } }. */
  renameHeaders?: Partial<Record<SheetKey, Record<string, string>>>;
  /** Blank out single cells (sheet row as the host sees it, canonical column name). */
  blank?: { sheet: SheetKey; row: number; column: string }[];
  /** Overwrite single cells with any exceljs value: numbers, Dates, richText, { formula, result }, hyperlinks. */
  cells?: { sheet: SheetKey; row: number; column: string; value: unknown }[];
  /** Extra columns appended to a sheet. */
  extraColumns?: Partial<Record<SheetKey, { header: string; values: unknown[] }[]>>;
  /** Extra sheets with a couple of cells each. */
  extraSheets?: string[];
  /** Empty (formatted) rows appended after the data. */
  trailingBlankRows?: number;
  /** Leave a fully blank row between guests at this guest index (0-based position in `guests`). */
  blankRowBefore?: number[];
}

export const GUEST_HEADERS = ["guest_id", "name", "email", "vip"] as const;
export const EVENT_HEADERS = [
  "event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes",
] as const;

export const DEFAULT_EVENT: Required<Pick<EventInput, (typeof EVENT_HEADERS)[number]>> = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  venue_capacity: 60,
  host_email: "host@example.com",
  reminder_gap_minutes: 15,
  rsvp_window_minutes: 45,
};

export function sampleGuests(): GuestInput[] {
  return [
    { guest_id: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: "Yes" },
    { guest_id: "G002", name: "Arjun Mehta", email: "arjun.mehta@example.com", vip: "No" },
    { guest_id: "G003", name: "Priya Nair", email: "priya.nair@example.com", vip: "" },
  ];
}

/** n guests G001.. with unique example.com addresses; every `vipEvery`-th guest is a VIP. */
export function makeGuests(n: number, opts: { vipEvery?: number; prefix?: string } = {}): GuestInput[] {
  const prefix = opts.prefix ?? "G";
  return Array.from({ length: n }, (_, i) => {
    const num = String(i + 1).padStart(3, "0");
    const vip = opts.vipEvery && (i + 1) % opts.vipEvery === 0 ? "Yes" : "No";
    return { guest_id: `${prefix}${num}`, name: `Guest ${num}`, email: `guest${num}@example.com`, vip };
  });
}

function colOf(headers: string[], canonical: string): number {
  return headers.indexOf(canonical) + 1;
}

export async function buildRosterXlsx(opts: BuildRosterOptions = {}): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const guests = opts.guests ?? sampleGuests();
  const eventRows: EventInput[] =
    opts.eventRows ?? (opts.event === null ? [] : [{ ...DEFAULT_EVENT, ...(opts.event ?? {}) }]);

  const build = (key: SheetKey, name: string, canonical: readonly string[], rows: Record<string, unknown>[]): void => {
    const drop = new Set(opts.dropColumns?.[key] ?? []);
    const kept = canonical.filter((c) => !drop.has(c));
    const rename = opts.renameHeaders?.[key] ?? {};
    const extras = opts.extraColumns?.[key] ?? [];
    const ws = wb.addWorksheet(name);
    const headerCells: unknown[] = [...kept.map((c) => rename[c] ?? c), ...extras.map((e) => e.header)];
    ws.addRow(headerCells);
    const blanksBefore = key === "Guests" ? new Set(opts.blankRowBefore ?? []) : new Set<number>();
    rows.forEach((r, i) => {
      if (blanksBefore.has(i)) ws.addRow([]);
      ws.addRow([...kept.map((c) => r[c] ?? null), ...extras.map((e) => e.values[i] ?? null)]);
    });
    for (let i = 0; i < (opts.trailingBlankRows ?? 0); i++) {
      const row = ws.addRow([]);
      row.getCell(1).style = { font: { name: "Calibri" } }; // formatted but empty, like a real sheet
    }
    for (const c of opts.cells ?? []) {
      if (c.sheet !== key) continue;
      const col = colOf(kept, c.column);
      if (col > 0) ws.getCell(c.row, col).value = c.value as ExcelJS.CellValue;
    }
    for (const b of opts.blank ?? []) {
      if (b.sheet !== key) continue;
      const col = colOf(kept, b.column);
      if (col > 0) ws.getCell(b.row, col).value = null;
    }
  };

  if (opts.guestsSheet !== null) build("Guests", opts.guestsSheet ?? "Guests", GUEST_HEADERS, guests);
  if (opts.eventSheet !== null) build("Event", opts.eventSheet ?? "Event", EVENT_HEADERS, eventRows);
  for (const name of opts.extraSheets ?? []) {
    const ws = wb.addWorksheet(name);
    ws.addRow(["note"]);
    ws.addRow(["not part of the roster"]);
  }
  if (wb.worksheets.length === 0) wb.addWorksheet("Sheet1");
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

// ---------------------------------------------------------------- hostile files

/** The 8-byte signature of an OLE / CFB container: what a password-protected .xlsx (or an old .xls) starts with. */
export function oleContainerBytes(totalLength = 4096): Uint8Array {
  const out = new Uint8Array(totalLength);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  return out;
}

/** A valid zip that is a decompression bomb: an .xlsx skeleton plus one entry of `megabytes` MB of zeros. */
export async function zipBombBytes(megabytes = 40): Promise<Uint8Array> {
  const base = await buildRosterXlsx();
  const zip = await JSZip.loadAsync(base);
  zip.file("xl/bomb.bin", new Uint8Array(megabytes * 1024 * 1024));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
}

/** A zip whose central directory claims a tiny uncompressed size for an entry that is really large. */
export async function lyingZipBytes(realMegabytes = 8): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("xl/workbook.xml", "<workbook/>");
  zip.file("xl/big.bin", new Uint8Array(realMegabytes * 1024 * 1024));
  const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Walk the central directory and shrink the declared uncompressed size of "xl/big.bin".
  let eocd = bytes.length - 22;
  while (eocd > 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  let p = dv.getUint32(eocd + 16, true);
  const n = dv.getUint16(eocd + 10, true);
  for (let i = 0; i < n; i++) {
    const nameLen = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (name === "xl/big.bin") dv.setUint32(p + 24, 1000, true);
    p += 46 + nameLen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return bytes;
}

/** A real zip that is not a workbook (like a .docx or a renamed archive). */
export async function plainZipBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("hello.txt", "hello");
  return zip.generateAsync({ type: "uint8array" });
}

export function truncated(bytes: Uint8Array, keep = 0.5): Uint8Array {
  return bytes.slice(0, Math.max(1, Math.floor(bytes.length * keep)));
}
