/**
 * Builds roster workbooks for the grader simulator. Deliberately independent of the engine's own helpers:
 * a model of sheets/rows is built first, mutations break it in specific ways, then exceljs writes the bytes.
 */
import ExcelJS from "exceljs";

export type Cell = string | number | boolean | Date | null | undefined;

export interface SheetModel {
  name: string;
  header: string[];
  /** Each row aligns with `header`; longer rows write extra cells to the right. */
  rows: Cell[][];
}
export interface WorkbookModel {
  sheets: SheetModel[];
}

export const GUEST_HEADER = ["guest_id", "name", "email", "vip"] as const;
export const EVENT_HEADER = ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"] as const;

export interface EventInput {
  event_id: Cell;
  event_name: Cell;
  venue_capacity: Cell;
  host_email: Cell;
  reminder_gap_minutes: Cell;
  rsvp_window_minutes: Cell;
}
export interface GuestInput {
  guest_id: Cell;
  name: Cell;
  email: Cell;
  vip?: Cell;
}
export interface RosterInput {
  event: EventInput;
  guests: GuestInput[];
}

export function modelOf(r: RosterInput): WorkbookModel {
  return {
    sheets: [
      { name: "Guests", header: [...GUEST_HEADER], rows: r.guests.map((g) => [g.guest_id, g.name, g.email, g.vip ?? ""]) },
      { name: "Event", header: [...EVENT_HEADER], rows: [EVENT_HEADER.map((k) => r.event[k])] },
    ],
  };
}

export async function toXlsx(model: WorkbookModel): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const s of model.sheets) {
    const ws = wb.addWorksheet(s.name);
    if (s.header.length > 0) ws.addRow(s.header);
    for (const row of s.rows) ws.addRow(row.map((c) => (c === undefined ? null : c)));
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export type Mutation = (m: WorkbookModel) => void;

function sheetOf(m: WorkbookModel, name: string): SheetModel {
  const s = m.sheets.find((x) => x.name === name);
  if (!s) throw new Error(`xlsx-builder: no sheet named ${name}`);
  return s;
}
function colIndex(s: SheetModel, header: string): number {
  const i = s.header.indexOf(header);
  if (i < 0) throw new Error(`xlsx-builder: no column ${header} in ${s.name}`);
  return i;
}

/** Row numbers below are 1-based DATA rows (the first guest is row 1; the spreadsheet row is row + 1). */
export const mutate = {
  dropSheet: (name: string): Mutation => (m) => {
    m.sheets = m.sheets.filter((s) => s.name !== name);
  },
  renameSheet: (from: string, to: string): Mutation => (m) => {
    sheetOf(m, from).name = to;
  },
  addSheet: (name: string, rows = 3): Mutation => (m) => {
    m.sheets.push({ name, header: ["a", "b", "c"], rows: Array.from({ length: rows }, (_, i) => [i, `x${i}`, `y${i}`]) });
  },
  moveSheetFirst: (name: string): Mutation => (m) => {
    const s = sheetOf(m, name);
    m.sheets = [s, ...m.sheets.filter((x) => x !== s)];
  },
  setCell: (sheet: string, row: number, column: string, value: Cell): Mutation => (m) => {
    const s = sheetOf(m, sheet);
    const r = s.rows[row - 1];
    if (!r) throw new Error(`xlsx-builder: ${sheet} has no data row ${row}`);
    r[colIndex(s, column)] = value;
  },
  blankCell: (sheet: string, row: number, column: string): Mutation => mutate.setCell(sheet, row, column, null),
  renameHeader: (sheet: string, from: string, to: string): Mutation => (m) => {
    const s = sheetOf(m, sheet);
    s.header[colIndex(s, from)] = to;
  },
  dropColumn: (sheet: string, column: string): Mutation => (m) => {
    const s = sheetOf(m, sheet);
    const i = colIndex(s, column);
    s.header.splice(i, 1);
    for (const r of s.rows) r.splice(i, 1);
  },
  addColumn: (sheet: string, header: string, fill: (rowIndex: number) => Cell): Mutation => (m) => {
    const s = sheetOf(m, sheet);
    s.header.push(header);
    s.rows.forEach((r, i) => {
      while (r.length < s.header.length - 1) r.push(null);
      r.push(fill(i));
    });
  },
  /** Delete every data row but keep the header. */
  emptyRows: (sheet: string): Mutation => (m) => {
    sheetOf(m, sheet).rows = [];
  },
  /** Delete the header too: a completely blank sheet. */
  clearSheet: (sheet: string): Mutation => (m) => {
    const s = sheetOf(m, sheet);
    s.header = [];
    s.rows = [];
  },
  appendRow: (sheet: string, row: Cell[]): Mutation => (m) => {
    sheetOf(m, sheet).rows.push(row);
  },
  duplicateRow: (sheet: string, row: number): Mutation => (m) => {
    const s = sheetOf(m, sheet);
    const r = s.rows[row - 1];
    if (!r) throw new Error(`xlsx-builder: ${sheet} has no data row ${row}`);
    s.rows.push([...r]);
  },
  /** Insert blank rows between header and data. */
  blankRowsAbove: (sheet: string, n: number): Mutation => (m) => {
    const s = sheetOf(m, sheet);
    s.rows = [...Array.from({ length: n }, () => [] as Cell[]), ...s.rows];
  },
};

export async function buildRoster(r: RosterInput, ...mutations: Mutation[]): Promise<Buffer> {
  const model = modelOf(r);
  for (const mu of mutations) mu(model);
  return toXlsx(model);
}

// ------------------------------------------------------------------ scenario-friendly roster builder

export interface SimpleGuest {
  id: string;
  vip?: boolean | string;
  name?: string;
}
export interface SimpleRoster {
  /** Short tag making guest emails unique per scenario. */
  tag: string;
  eventId: string;
  eventName?: string;
  capacity: number;
  gapMinutes: number;
  windowMinutes: number;
  guests: SimpleGuest[];
  hostEmail?: string;
}

export function guestEmail(tag: string, id: string): string {
  return `${id.toLowerCase()}.${tag.toLowerCase()}@example.com`;
}
export function hostEmailOf(tag: string): string {
  return `host.${tag.toLowerCase()}@example.com`;
}

export function toRosterInput(s: SimpleRoster): RosterInput {
  return {
    event: {
      event_id: s.eventId,
      event_name: s.eventName ?? `Grader ${s.eventId}`,
      venue_capacity: s.capacity,
      host_email: s.hostEmail ?? hostEmailOf(s.tag),
      reminder_gap_minutes: s.gapMinutes,
      rsvp_window_minutes: s.windowMinutes,
    },
    guests: s.guests.map((g) => ({
      guest_id: g.id,
      name: g.name ?? `Guest ${g.id} ${s.tag}`,
      email: guestEmail(s.tag, g.id),
      vip: g.vip === true ? "Yes" : g.vip === false || g.vip === undefined ? "No" : g.vip,
    })),
  };
}

export function buildSimple(s: SimpleRoster, ...mutations: Mutation[]): Promise<Buffer> {
  return buildRoster(toRosterInput(s), ...mutations);
}

// ------------------------------------------------------------------ not-a-roster files

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A real, valid, stored (uncompressed) zip archive that is not a workbook. */
export function plainZip(files: Record<string, string> = { "hello.txt": "this is not a spreadsheet\n" }): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name);
    const data = Buffer.from(content);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

/** A genuine 1x1 PNG. */
export function pngBytes(): Buffer {
  return Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
}

export function textBytes(text = "guest_id,name,email,vip\nG001,Asha,asha@example.com,No\n"): Buffer {
  return Buffer.from(text, "utf8");
}

/** Deterministic pseudo-random bytes (xorshift), so a failing run can be reproduced. */
export function randomBytes(n: number, seed = 0x9e3779b9): Buffer {
  const out = Buffer.alloc(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

export function truncated(buf: Buffer, fraction = 0.5): Buffer {
  return buf.subarray(0, Math.max(4, Math.floor(buf.length * fraction)));
}

/** The OLE2 header used by legacy .xls and by password-protected (encrypted) .xlsx files. */
export function oleEncryptedLike(): Buffer {
  const b = Buffer.alloc(4096);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(b, 0);
  Buffer.from("EncryptionInfo", "utf16le").copy(b, 512);
  Buffer.from("EncryptedPackage", "utf16le").copy(b, 1024);
  return b;
}

/** A workbook padded past 2 MB with random bytes so it is both "large" and a plausible upload. */
export function oversized(bytes = 2 * 1024 * 1024 + 1024): Buffer {
  const b = randomBytes(bytes, 7);
  b[0] = 0x50;
  b[1] = 0x4b;
  b[2] = 0x03;
  b[3] = 0x04;
  return b;
}
