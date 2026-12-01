import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseAndValidateRoster } from "@/lib/engine/api";
import { summariseEventDetails } from "@/lib/engine/event-details";
import { buildCatererCsv, buildCatererText, type BriefInput } from "@/components/console/csv";

const IST = 330 * 60_000;
const base: BriefInput = { eventId: "EV-01", eventName: "Dinner", capacity: 10, totalHeadcount: 4, provisional: false, dietary: [], rows: [], tables: [] };

describe("caterer brief", () => {
  it("without details the CSV and the text are exactly what they were", () => {
    expect(buildCatererCsv(base)).toBe(buildCatererCsv({ ...base, details: undefined }));
    expect(buildCatererCsv(base)).not.toMatch(/When|Where|Dress/);
    expect(buildCatererText(base)).not.toMatch(/When:|Where:|Dress code:/);
  });
  it("with details: date, venue and dress code are in the CSV and in the copy text", () => {
    const b: BriefInput = { ...base, details: { startMs: Date.UTC(2026, 11, 12, 19, 30) - IST, venueName: "Taj Hall", venueAddress: "12 MG Road", dressCode: "Smart casual" } };
    const csv = buildCatererCsv(b);
    expect(csv).toContain('"Saturday 12 December 2026, 7:30 pm IST"');
    expect(csv).toContain('"Taj Hall, 12 MG Road"');
    expect(csv).toContain("Dress code,Smart casual");
    const text = buildCatererText(b);
    expect(text).toContain("When: Saturday 12 December 2026, 7:30 pm IST");
    expect(text).toContain("Where: Taj Hall, 12 MG Road");
    expect(text).toContain("Dress code: Smart casual");
  });
  it("a spreadsheet formula in a venue name is neutralised in the CSV", () => {
    const csv = buildCatererCsv({ ...base, details: { venueName: "=HYPERLINK(\"http://evil\")" } });
    expect(csv).toContain("'=HYPERLINK");
  });
});

describe("public/BasilBrass_Input_Template_with_details.xlsx", () => {
  it("is a valid roster with the example details filled in and no warnings", async () => {
    const bytes = new Uint8Array(fs.readFileSync(path.join(process.cwd(), "public/BasilBrass_Input_Template_with_details.xlsx")));
    const r = await parseAndValidateRoster(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings).toEqual([]);
    expect(r.roster.event.details).toMatchObject({ startMs: Date.UTC(2026, 11, 12, 19, 30) - IST, durationMinutes: 180, dressCode: "Smart casual" });
    expect(summariseEventDetails(r.roster.event.details)).toContain("Saturday 12 December 2026, 7:30 pm IST at The Grand Ballroom");
  });
  it("the plain template still parses exactly as before (no details)", async () => {
    const r = await parseAndValidateRoster(new Uint8Array(fs.readFileSync(path.join(process.cwd(), "public/BasilBrass_Input_Template.xlsx"))));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.roster.event.details).toBeUndefined();
  });
});
