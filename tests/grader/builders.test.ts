import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  buildRoster, crc32, guestEmail, modelOf, mutate, oleEncryptedLike, oversized, plainZip, pngBytes, randomBytes, toRosterInput, toXlsx, truncated,
} from "../../scripts/lib/xlsx-builder";

const input = () => toRosterInput({ tag: "t1", eventId: "EV-T", capacity: 10, gapMinutes: 3, windowMinutes: 8, guests: [{ id: "G001" }, { id: "G002", vip: true }, { id: "G003" }] });

async function read(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}
const cell = (ws: ExcelJS.Worksheet, r: number, c: number) => ws.getRow(r).getCell(c).value;

describe("xlsx-builder", () => {
  it("builds the Guests and Event sheets with the brief's headers", async () => {
    const wb = await read(await buildRoster(input()));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Guests", "Event"]);
    const g = wb.getWorksheet("Guests") as ExcelJS.Worksheet;
    expect([1, 2, 3, 4].map((c) => cell(g, 1, c))).toEqual(["guest_id", "name", "email", "vip"]);
    expect(cell(g, 2, 1)).toBe("G001");
    expect(cell(g, 2, 3)).toBe("g001.t1@example.com");
    expect(cell(g, 3, 4)).toBe("Yes");
    expect(g.actualRowCount).toBe(4);
    const e = wb.getWorksheet("Event") as ExcelJS.Worksheet;
    expect([1, 2, 3, 4, 5, 6].map((c) => cell(e, 1, c))).toEqual(["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"]);
    expect([1, 3, 5, 6].map((c) => cell(e, 2, c))).toEqual(["EV-T", 10, 3, 8]);
    expect(guestEmail("T1", "G009")).toBe("g009.t1@example.com");
  });

  it("dropSheet, renameSheet, addSheet, moveSheetFirst", async () => {
    expect((await read(await buildRoster(input(), mutate.dropSheet("Guests")))).worksheets.map((w) => w.name)).toEqual(["Event"]);
    expect((await read(await buildRoster(input(), mutate.renameSheet("Event", "Sheet2")))).worksheets.map((w) => w.name)).toEqual(["Guests", "Sheet2"]);
    expect((await read(await buildRoster(input(), mutate.addSheet("Notes", 5)))).worksheets.map((w) => w.name)).toEqual(["Guests", "Event", "Notes"]);
    expect((await read(await buildRoster(input(), mutate.moveSheetFirst("Event")))).worksheets.map((w) => w.name)).toEqual(["Event", "Guests"]);
  });

  it("blankCell, setCell, renameHeader, dropColumn, addColumn", async () => {
    const wb = await read(await buildRoster(input(), mutate.blankCell("Guests", 2, "email"), mutate.setCell("Event", 1, "venue_capacity", "fifty"), mutate.renameHeader("Guests", "name", "full_name"), mutate.addColumn("Guests", "table_no", (i) => i + 1)));
    const g = wb.getWorksheet("Guests") as ExcelJS.Worksheet;
    expect(cell(g, 3, 3)).toBeNull();
    expect(cell(g, 1, 2)).toBe("full_name");
    expect(cell(g, 1, 5)).toBe("table_no");
    expect(cell(g, 4, 5)).toBe(3);
    expect(cell(wb.getWorksheet("Event") as ExcelJS.Worksheet, 2, 3)).toBe("fifty");
    const dropped = await read(await buildRoster(input(), mutate.dropColumn("Guests", "email")));
    const g2 = dropped.getWorksheet("Guests") as ExcelJS.Worksheet;
    expect([1, 2, 3].map((c) => cell(g2, 1, c))).toEqual(["guest_id", "name", "vip"]);
  });

  it("emptyRows, clearSheet, duplicateRow, appendRow", async () => {
    const e1 = await read(await buildRoster(input(), mutate.emptyRows("Guests")));
    expect((e1.getWorksheet("Guests") as ExcelJS.Worksheet).actualRowCount).toBe(1);
    const e2 = await read(await buildRoster(input(), mutate.clearSheet("Guests")));
    expect((e2.getWorksheet("Guests") as ExcelJS.Worksheet).actualRowCount).toBe(0);
    const e3 = await read(await buildRoster(input(), mutate.duplicateRow("Event", 1)));
    expect((e3.getWorksheet("Event") as ExcelJS.Worksheet).actualRowCount).toBe(3);
    const e4 = await read(await buildRoster(input(), mutate.appendRow("Guests", ["G004", "N", "n@example.com", ""])));
    expect((e4.getWorksheet("Guests") as ExcelJS.Worksheet).actualRowCount).toBe(5);
  });

  it("writes numbers, booleans and blanks with their real types", async () => {
    const r = input();
    r.guests[0]!.guest_id = 7;
    r.event.venue_capacity = true;
    const wb = await read(await buildRoster(r));
    expect(cell(wb.getWorksheet("Guests") as ExcelJS.Worksheet, 2, 1)).toBe(7);
    expect(cell(wb.getWorksheet("Event") as ExcelJS.Worksheet, 2, 3)).toBe(true);
  });

  it("a mutation against a missing sheet, column or row throws a clear error", () => {
    expect(() => modelOf(input()) && mutate.dropColumn("Guests", "nope")(modelOf(input()))).toThrow(/no column/);
    expect(() => mutate.setCell("Guests", 99, "email", "x")(modelOf(input()))).toThrow(/no data row/);
    expect(() => mutate.renameSheet("Nope", "x")(modelOf(input()))).toThrow(/no sheet/);
  });

  it("toXlsx output is a zip", async () => {
    const b = await toXlsx(modelOf(input()));
    expect(b.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  });
});

describe("bad-file generators", () => {
  it("plainZip is a structurally valid zip with an end-of-central-directory record, and not a workbook", async () => {
    const z = plainZip();
    expect(z.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    expect(z.readUInt32LE(z.length - 22)).toBe(0x06054b50);
    expect(z.readUInt16LE(z.length - 22 + 10)).toBe(1);
    // exceljs happily loads a zip with no workbook.xml as an empty workbook; the app must not treat that as a roster.
    const wb = await read(z).catch(() => null);
    expect(wb === null || wb.worksheets.length === 0).toBe(true);
  });

  it("crc32 matches the known check value", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
  });

  it("pngBytes has the PNG signature", () => {
    expect(pngBytes().subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  });

  it("randomBytes is deterministic per seed and differs between seeds", () => {
    expect(randomBytes(64, 1)).toEqual(randomBytes(64, 1));
    expect(randomBytes(64, 1)).not.toEqual(randomBytes(64, 2));
    expect(randomBytes(10).length).toBe(10);
  });

  it("truncated keeps the front of the file and cannot be loaded", async () => {
    const full = await buildRoster(input());
    const t = truncated(full, 0.5);
    expect(t.length).toBeLessThan(full.length);
    expect(t.subarray(0, 4)).toEqual(full.subarray(0, 4));
    await expect(read(t)).rejects.toBeTruthy();
  });

  it("oversized is just over 2 MB and starts like a zip; OLE header matches legacy/encrypted Office files", () => {
    expect(oversized().length).toBeGreaterThan(2 * 1024 * 1024);
    expect(oversized().subarray(0, 2).toString()).toBe("PK");
    expect(oleEncryptedLike().subarray(0, 8)).toEqual(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  });
});
