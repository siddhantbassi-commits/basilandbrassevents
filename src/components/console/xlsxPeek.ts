/**
 * A tiny, best-effort reader for the "Event" sheet of an .xlsx, in the browser, with no library.
 * It exists only so the upload page can say "capacity 60, closes after 45 minutes" next to the server's verdict.
 * The server stays the authority: anything odd here returns null and the UI simply omits the extra line.
 */

export interface EventPeek {
  eventId?: string;
  eventName?: string;
  capacity?: number;
  hostEmail?: string;
  gapMinutes?: number;
  windowMinutes?: number;
}

interface ZipEntry { name: string; method: number; compressedSize: number; offset: number }

const u16 = (b: DataView, o: number) => b.getUint16(o, true);
const u32 = (b: DataView, o: number) => b.getUint32(o, true);

export function listZipEntries(buf: ArrayBuffer): ZipEntry[] {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (u32(v, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return [];
  const count = u16(v, eocd + 10);
  let p = u32(v, eocd + 16);
  const out: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let n = 0; n < count && p + 46 <= buf.byteLength; n++) {
    if (u32(v, p) !== 0x02014b50) break;
    const method = u16(v, p + 10);
    const compressedSize = u32(v, p + 20);
    const nameLen = u16(v, p + 28);
    const extraLen = u16(v, p + 30);
    const commentLen = u16(v, p + 32);
    const offset = u32(v, p + 42);
    out.push({ name: dec.decode(new Uint8Array(buf, p + 46, nameLen)), method, compressedSize, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function readEntry(buf: ArrayBuffer, e: ZipEntry): Promise<string | null> {
  const v = new DataView(buf);
  if (u32(v, e.offset) !== 0x04034b50) return null;
  const start = e.offset + 30 + u16(v, e.offset + 26) + u16(v, e.offset + 28);
  const raw = new Uint8Array(buf, start, e.compressedSize);
  if (e.method === 0) return new TextDecoder().decode(raw);
  if (e.method !== 8 || typeof DecompressionStream === "undefined") return null;
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Rows of a worksheet XML as plain strings, keyed by column letters. `shared` is the shared-strings table. */
export function sheetRows(xml: string, shared: string[]): Record<string, string>[] {
  const rows: Record<string, string>[] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml))) {
    const cells: Record<string, string> = {};
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[1]!))) {
      const attrs = cm[1] ?? "";
      const inner = cm[2] ?? "";
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1];
      if (!ref) continue;
      const type = /\bt="(\w+)"/.exec(attrs)?.[1];
      let val = "";
      if (type === "inlineStr") val = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join("");
      else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "";
        val = type === "s" ? shared[Number(v)] ?? "" : v;
      }
      cells[ref] = unxml(val).trim();
    }
    rows.push(cells);
  }
  return rows;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s-]+/g, "_");

export function eventFromRows(rows: Record<string, string>[]): EventPeek | null {
  const head = rows[0];
  const data = rows[1];
  if (!head || !data) return null;
  const byName: Record<string, string> = {};
  for (const [col, name] of Object.entries(head)) byName[norm(name)] = data[col] ?? "";
  const num = (k: string) => { const n = Number(byName[k]); return Number.isFinite(n) && byName[k] !== "" ? n : undefined; };
  const out: EventPeek = {
    eventId: byName.event_id || undefined,
    eventName: byName.event_name || undefined,
    capacity: num("venue_capacity"),
    hostEmail: byName.host_email || undefined,
    gapMinutes: num("reminder_gap_minutes"),
    windowMinutes: num("rsvp_window_minutes"),
  };
  return Object.values(out).some((x) => x !== undefined) ? out : null;
}

export async function peekEvent(file: Blob): Promise<EventPeek | null> {
  try {
    if (file.size > 3 * 1024 * 1024) return null;
    const buf = await file.arrayBuffer();
    const entries = listZipEntries(buf);
    const get = async (name: string) => { const e = entries.find((x) => x.name === name); return e ? readEntry(buf, e) : null; };
    const wb = await get("xl/workbook.xml");
    const rels = await get("xl/_rels/workbook.xml.rels");
    if (!wb || !rels) return null;
    const sheet = [...wb.matchAll(/<sheet\b([^>]*)\/?>/g)].map((m) => m[1] ?? "").find((a) => norm(/\bname="([^"]*)"/.exec(a)?.[1] ?? "") === "event");
    const rid = sheet ? /\br:id="([^"]*)"/.exec(sheet)?.[1] : undefined;
    if (!rid) return null;
    const relTag = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => m[1] ?? "").find((a) => new RegExp(`\\bId="${rid}"`).test(a));
    const target = relTag ? /\bTarget="([^"]*)"/.exec(relTag)?.[1] : undefined;
    if (!target) return null;
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.?\//, "")}`;
    const xml = await get(path);
    if (!xml) return null;
    const sstXml = await get("xl/sharedStrings.xml");
    const shared = sstXml ? [...sstXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => [...(m[1] ?? "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")) : [];
    return eventFromRows(sheetRows(xml, shared.map(unxml)));
  } catch {
    return null;
  }
}
