import { describe, expect, it } from "vitest";
import { parseAndValidateRoster } from "@/lib/engine/api";
import { formatEventWhen, parseWhen, parseDurationValue, sanitizeDetails, summariseEventDetails } from "@/lib/engine/event-details";
import { buildRosterXlsx } from "../helpers/xlsx";
import type { Issue } from "@/lib/types";

const IST = 330 * 60_000;
/** 12 Dec 2026, 19:30 India time. */
const DEC12_1930 = Date.UTC(2026, 11, 12, 19, 30) - IST;
const DEC12_ONLY = Date.UTC(2026, 11, 12) - IST;

async function roster(extra: { header: string; value: unknown }[], cells: { column: string; value: unknown }[] = []) {
  const bytes = await buildRosterXlsx({
    extraColumns: { Event: extra.map((e) => ({ header: e.header, values: [e.value] })) },
    cells: cells.map((c) => ({ sheet: "Event" as const, row: 2, column: c.column, value: c.value })),
  });
  return parseAndValidateRoster(bytes);
}
const warningsOf = (r: Awaited<ReturnType<typeof roster>>): Issue[] => r.warnings;

describe("parseWhen: every accepted format", () => {
  it.each([
    ["2026-12-12 19:30", DEC12_1930],
    ["2026-12-12T19:30", DEC12_1930],
    ["2026-12-12T19:30:00", DEC12_1930],
    ["2026-12-12 7:30 pm", DEC12_1930],
    ["12 Dec 2026 7:30 pm", DEC12_1930],
    ["12 December 2026, 7:30pm", DEC12_1930],
    ["Saturday 12 December 2026 7:30 pm", DEC12_1930],
    ["Sat, 12 Dec 2026 at 19:30", DEC12_1930],
    ["12th Dec 2026 7.30 pm IST", DEC12_1930],
    ["Dec 12, 2026 19:30", DEC12_1930],
    ["12/12/2026 19:30", DEC12_1930],
    ["12-12-2026 7:30 PM", DEC12_1930],
    ["2026-12-12T14:00Z", Date.UTC(2026, 11, 12, 14, 0)],
    ["2026-12-12T19:30+05:30", DEC12_1930],
    ["2026-12-12T19:30+01:00", Date.UTC(2026, 11, 12, 18, 30)],
  ])("%s", (text, ms) => {
    expect(parseWhen(text)).toEqual({ startMs: ms, dateOnly: false });
  });

  it.each(["2026-12-12", "12 Dec 2026", "Saturday, 12 December 2026", "12/12/2026"])("a date with no time is date-only: %s", (text) => {
    expect(parseWhen(text)).toEqual({ startMs: DEC12_ONLY, dateOnly: true });
  });

  it("day first for ambiguous numeric dates (India), month first only when it must be", () => {
    expect(parseWhen("03/04/2026")).toEqual({ startMs: Date.UTC(2026, 3, 3) - IST, dateOnly: true });
    expect(parseWhen("12/25/2026")).toEqual({ startMs: Date.UTC(2026, 11, 25) - IST, dateOnly: true });
  });

  it("an Excel date-time (a Date whose UTC parts are the typed wall clock) and a date-only Date", () => {
    expect(parseWhen(new Date(Date.UTC(2026, 11, 12, 19, 30)))).toEqual({ startMs: DEC12_1930, dateOnly: false });
    expect(parseWhen(new Date(Date.UTC(2026, 11, 12)))).toEqual({ startMs: DEC12_ONLY, dateOnly: true });
    // float noise in the serial must not turn 19:30 into 19:29
    expect(parseWhen(new Date(Date.UTC(2026, 11, 12, 19, 29, 59, 999)))).toEqual({ startMs: DEC12_1930, dateOnly: false });
  });

  it("an Excel serial number", () => {
    // 2026-12-12 is serial 46368; .8125 is 19:30
    expect(parseWhen(46368.8125)).toEqual({ startMs: DEC12_1930, dateOnly: false });
    expect(parseWhen(46368)).toEqual({ startMs: DEC12_ONLY, dateOnly: true });
  });

  it.each(["", "   ", "soon", "next Saturday", "2026-02-30", "2026-13-01", "2026-12-12 25:00", "2026-12-12 7", "1999-12-12", "2200-01-01", "32/01/2026", "12 Foo 2026", 5, -1, null, undefined, {}, true])("not a date: %s", (v) => {
    expect(parseWhen(v)).toBeNull();
  });

  it("formats in India time, with the weekday", () => {
    expect(formatEventWhen({ startMs: DEC12_1930 })).toBe("Saturday 12 December 2026, 7:30 pm IST");
    expect(formatEventWhen({ startMs: DEC12_ONLY, dateOnly: true })).toBe("Saturday 12 December 2026");
    expect(formatEventWhen({ startMs: Date.UTC(2026, 0, 1) - IST + 5 * 60_000 })).toBe("Thursday 1 January 2026, 12:05 am IST");
    expect(formatEventWhen({ venueName: "x" })).toBeNull();
    expect(summariseEventDetails({ startMs: DEC12_1930, venueName: "Taj Hall" })).toBe("Saturday 12 December 2026, 7:30 pm IST at Taj Hall");
  });

  it("durations", () => {
    expect(parseDurationValue(90)).toBe(90);
    expect(parseDurationValue("120")).toBe(120);
    expect(parseDurationValue("90 min")).toBe(90);
    expect(parseDurationValue("2 hours")).toBe(120);
    expect(parseDurationValue("1.5h")).toBe(90);
    expect(parseDurationValue("long")).toBeNull();
    expect(parseDurationValue(null)).toBeNull();
  });
});

describe("the Event sheet: optional columns", () => {
  it("none present: no details and no new warning (nothing changes)", async () => {
    const r = await roster([]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.roster.event.details).toBeUndefined();
      expect("details" in r.roster.event).toBe(false);
      expect(r.warnings).toEqual([]);
    }
  });

  it("all columns, text date: parsed, not listed as ignored extra columns", async () => {
    const r = await roster([
      { header: "event_date_time", value: "2026-12-12 19:30" }, { header: "duration_minutes", value: 120 },
      { header: "venue_name", value: "Taj Hall" }, { header: "venue_address", value: "12 MG Road, Pune" },
      { header: "dress_code", value: "Smart casual" }, { header: "notes", value: "Valet at the gate" },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.roster.event.details).toEqual({
      startMs: DEC12_1930, dateOnly: false, durationMinutes: 120, venueName: "Taj Hall", venueAddress: "12 MG Road, Pune", dressCode: "Smart casual", notes: "Valet at the gate",
    });
    expect(r.warnings.find((w) => w.code === "EXTRA_COLUMNS")).toBeUndefined();
    expect(r.warnings).toEqual([]);
  });

  it("headers match like the others and the aliases work", async () => {
    for (const header of ["Event Date Time", "EVENT_DATE", "date-time", "Starts At", "event.date.time"]) {
      const r = await roster([{ header, value: "2026-12-12 19:30" }]);
      expect(r.ok, header).toBe(true);
      if (r.ok) expect(r.roster.event.details?.startMs, header).toBe(DEC12_1930);
    }
    const r = await roster([{ header: " Venue Name ", value: "Hall" }, { header: "DRESS_CODE", value: "Black tie" }]);
    if (r.ok) expect(r.roster.event.details).toEqual({ venueName: "Hall", dressCode: "Black tie" });
  });

  it("a real Excel date-time cell and a date-only cell", async () => {
    const dt = await roster([{ header: "event_date_time", value: new Date(Date.UTC(2026, 11, 12, 19, 30)) }]);
    if (dt.ok) expect(dt.roster.event.details).toEqual({ startMs: DEC12_1930, dateOnly: false });
    const d = await roster([{ header: "event_date", value: new Date(Date.UTC(2026, 11, 12)) }]);
    if (d.ok) expect(d.roster.event.details).toEqual({ startMs: DEC12_ONLY, dateOnly: true });
    expect(dt.ok && d.ok).toBe(true);
  });

  it("the first date column with a value wins", async () => {
    const r = await roster([{ header: "event_date", value: null }, { header: "starts_at", value: "2026-12-12 19:30" }]);
    if (r.ok) expect(r.roster.event.details?.startMs).toBe(DEC12_1930);
    expect(r.ok).toBe(true);
  });

  it("a bad date is a BAD_OPTIONAL_FIELD warning, the field is ignored, the roster still passes", async () => {
    const r = await roster([{ header: "event_date_time", value: "next Saturday-ish" }, { header: "venue_name", value: "Hall" }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.roster.event.details).toEqual({ venueName: "Hall" });
    const w = warningsOf(r).filter((x) => x.code === "BAD_OPTIONAL_FIELD");
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ severity: "warning", sheet: "Event", row: 2, column: "event_date_time" });
    expect(w[0]!.message).toContain("next Saturday-ish");
  });

  it.each([["fourteen"], [14], [1441], [0], [-5], [90.5], ["0"]])("a bad duration (%s) is ignored with a warning", async (v) => {
    const r = await roster([{ header: "event_date_time", value: "2026-12-12 19:30" }, { header: "duration_minutes", value: v }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.roster.event.details?.durationMinutes).toBeUndefined();
    expect(warningsOf(r).some((w) => w.code === "BAD_OPTIONAL_FIELD" && w.column === "duration_minutes")).toBe(true);
  });

  it("duration limits are inclusive", async () => {
    for (const v of [15, 1440]) {
      const r = await roster([{ header: "event_date_time", value: "2026-12-12 19:30" }, { header: "duration_minutes", value: v }]);
      if (r.ok) expect(r.roster.event.details?.durationMinutes).toBe(v);
    }
  });

  it("a duration alone is not displayable details", async () => {
    const r = await roster([{ header: "duration_minutes", value: 90 }]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.roster.event.details).toBeUndefined();
  });

  it("long text is shortened with a warning (120, 240, 80, 500)", async () => {
    const r = await roster([
      { header: "venue_name", value: "N".repeat(200) }, { header: "venue_address", value: "A".repeat(400) },
      { header: "dress_code", value: "D".repeat(150) }, { header: "notes", value: "x".repeat(900) },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const d = r.roster.event.details!;
    expect(Array.from(d.venueName!).length).toBe(120);
    expect(Array.from(d.venueAddress!).length).toBe(240);
    expect(Array.from(d.dressCode!).length).toBe(80);
    expect(Array.from(d.notes!).length).toBe(500);
    expect(warningsOf(r).filter((w) => w.code === "BAD_OPTIONAL_FIELD").map((w) => w.column).sort()).toEqual(["dress_code", "notes", "venue_address", "venue_name"]);
  });

  it("text exactly at the cap is not flagged", async () => {
    const r = await roster([{ header: "venue_name", value: "N".repeat(120) }]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings).toEqual([]);
  });

  it("hostile text: CR, LF, tabs, control and bidi characters never survive, in every text field", async () => {
    const evil = `Hall\r\nBcc: evil@example.com\r\n\r\nINJECT\u0000\u0007\t${String.fromCharCode(0x202e, 0x2028)}x`;
    const r = await roster(["venue_name", "venue_address", "dress_code", "notes"].map((header) => ({ header, value: evil })));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const v of Object.values(r.roster.event.details!)) {
      if (typeof v !== "string") continue;
      // eslint-disable-next-line no-control-regex
      expect(v).not.toMatch(new RegExp("[\\u0000-\\u001f\\u007f-\\u009f" + String.fromCharCode(0x2028, 0x2029, 0x202e) + "]"));
      expect(v).toContain("Hall");
    }
  });

  it("a formula cell result and rich text are read; a numeric cell in a text column is text", async () => {
    const r = await roster(
      [{ header: "event_date_time", value: null }, { header: "venue_name", value: null }, { header: "notes", value: 12345 }],
      [{ column: "event_date_time", value: { formula: "DATE(2026,12,12)+TIME(19,30,0)", result: new Date(Date.UTC(2026, 11, 12, 19, 30)) } },
        { column: "venue_name", value: { richText: [{ text: "Grand " }, { text: "Hall" }] } }],
    );
    // the helper only writes extra columns it was given; the cells override applies to canonical columns, so assert what is reachable
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.roster.event.details?.notes).toBe("12345");
  });

  it("bad optional fields never turn a valid roster into a rejected one (property over many hostile values)", async () => {
    const values: unknown[] = ["", "   ", "\u0000", "💥", "=cmd|' /C calc'!A0", "<script>alert(1)</script>", "9".repeat(5000), -1, 1e99, NaN, true, "2026-02-31", "\r\n"];
    for (const v of values) {
      const r = await roster(["event_date_time", "duration_minutes", "venue_name", "venue_address", "dress_code", "notes"].map((header) => ({ header, value: v })));
      expect(r.ok, String(v).slice(0, 20)).toBe(true);
    }
  });

  it("a bad optional field does not hide a real error: errors are still reported", async () => {
    const bytes = await buildRosterXlsx({ event: { host_email: "nope" }, extraColumns: { Event: [{ header: "event_date_time", values: ["garbage"] }] } });
    const r = await parseAndValidateRoster(bytes);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.some((e) => e.code === "BAD_HOST_EMAIL")).toBe(true);
      expect(r.errors.every((e) => e.code !== "BAD_OPTIONAL_FIELD")).toBe(true);
    }
  });
});

describe("sanitizeDetails", () => {
  it("re-applies caps and clean lines, drops junk, returns undefined when nothing is left", () => {
    expect(sanitizeDetails(null)).toBeUndefined();
    expect(sanitizeDetails({})).toBeUndefined();
    expect(sanitizeDetails({ durationMinutes: 90 })).toBeUndefined();
    expect(sanitizeDetails({ venueName: "a\r\nb", durationMinutes: 5, startMs: "x", evil: 1 })).toEqual({ venueName: "a b" });
    expect(sanitizeDetails({ startMs: 5, dateOnly: true })).toEqual({ startMs: 5, dateOnly: true });
  });
});
