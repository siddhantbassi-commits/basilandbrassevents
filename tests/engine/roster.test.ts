import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseAndValidateRoster } from "@/lib/engine/api";
import type { Issue, ValidationResult } from "@/lib/types";
import {
  buildRosterXlsx, lyingZipBytes, makeGuests, oleContainerBytes, plainZipBytes, truncated, zipBombBytes,
} from "../helpers/xlsx";

type Failed = Extract<ValidationResult, { ok: false }>;
const failed = (r: ValidationResult): Failed => {
  expect(r.ok).toBe(false);
  return r as Failed;
};
const codes = (xs: Issue[]): string[] => xs.map((i) => i.code);

describe("parseAndValidateRoster: a good file", () => {
  it("accepts the default roster and normalises values", async () => {
    const r = await parseAndValidateRoster(await buildRosterXlsx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.roster.event).toEqual({
      eventId: "EV-01", eventName: "Annual Client Dinner", venueCapacity: 60, hostEmail: "host@example.com",
      reminderGapMinutes: 15, rsvpWindowMinutes: 45,
    });
    expect(r.roster.guests).toEqual([
      { guestId: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: true },
      { guestId: "G002", name: "Arjun Mehta", email: "arjun.mehta@example.com", vip: false },
      { guestId: "G003", name: "Priya Nair", email: "priya.nair@example.com", vip: false },
    ]);
    expect(r.warnings).toEqual([]);
  });

  it("accepts the user's own template file shipped in /public", async () => {
    const bytes = new Uint8Array(readFileSync(path.join(__dirname, "../../public/BasilBrass_Input_Template.xlsx")));
    const r = await parseAndValidateRoster(bytes);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.roster.event.eventId).toBe("EV-01");
      expect(r.roster.guests).toHaveLength(1);
      expect(r.warnings).toEqual([]);
    }
  });

  it("trims ids and emails, lowercases emails, keeps names", async () => {
    const bytes = await buildRosterXlsx({
      guests: [{ guest_id: "  G001 ", name: "  Neha  Joshi ", email: "  Neha.Joshi@Example.COM  ", vip: " yes " }],
      event: { host_email: " Host@Example.com ", event_id: " EV-9 " },
    });
    const r = await parseAndValidateRoster(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.roster.guests[0]).toEqual({ guestId: "G001", name: "Neha Joshi", email: "neha.joshi@example.com", vip: true });
    expect(r.roster.event.hostEmail).toBe("host@example.com");
    expect(r.roster.event.eventId).toBe("EV-9");
  });

  it("matches sheet names and headers regardless of case, spaces and underscores", async () => {
    const bytes = await buildRosterXlsx({
      guestsSheet: "  GUESTS ",
      eventSheet: "event",
      renameHeaders: {
        Guests: { guest_id: "Guest ID", name: "NAME", email: "E-Mail", vip: " VIP " },
        Event: { event_id: "Event Id", event_name: "EVENT_NAME", venue_capacity: "Venue-Capacity", host_email: "HostEmail", reminder_gap_minutes: "reminder gap minutes", rsvp_window_minutes: "RSVP_Window_Minutes" },
      },
    });
    const r = await parseAndValidateRoster(bytes);
    expect(r.ok).toBe(true);
  });

  it("ignores trailing and in-between blank rows, in order", async () => {
    const bytes = await buildRosterXlsx({ guests: makeGuests(4), trailingBlankRows: 5, blankRowBefore: [2] });
    const r = await parseAndValidateRoster(bytes);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.roster.guests.map((g) => g.guestId)).toEqual(["G001", "G002", "G003", "G004"]);
  });

  it.each([
    ["Yes", true], ["yes", true], ["Y", true], ["y", true], ["TRUE", true], ["true", true], ["1", true], ["VIP", true], ["vip", true],
    ["No", false], ["n", false], ["FALSE", false], ["0", false], ["", false], [null, false],
    [true, true], [false, false], [1, true], [0, false],
  ])("vip value %j is accepted", async (value, expected) => {
    const r = await parseAndValidateRoster(await buildRosterXlsx({ guests: [{ guest_id: "G1", name: "A", email: "a@example.com", vip: value }] }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.roster.guests[0].vip).toBe(expected);
  });

  it("reads numbers stored as text, formula results, rich text, hyperlinked emails and numeric ids", async () => {
    const bytes = await buildRosterXlsx({
      guests: [{ guest_id: 7, name: "A", email: "a@example.com", vip: "No" }],
      cells: [
        { sheet: "Event", row: 2, column: "venue_capacity", value: "60" },
        { sheet: "Event", row: 2, column: "reminder_gap_minutes", value: { formula: "5*3", result: 15 } },
        { sheet: "Event", row: 2, column: "event_name", value: { richText: [{ text: "Annual " }, { text: "Dinner", font: { bold: true } }] } },
        { sheet: "Guests", row: 2, column: "email", value: { text: "Hyper@Example.com", hyperlink: "mailto:hyper@example.com" } },
      ],
    });
    const r = await parseAndValidateRoster(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.roster.event.venueCapacity).toBe(60);
    expect(r.roster.event.reminderGapMinutes).toBe(15);
    expect(r.roster.event.eventName).toBe("Annual Dinner");
    expect(r.roster.guests[0]).toMatchObject({ guestId: "7", email: "hyper@example.com" });
  });

  it("accepts a whole number written as 60.0 and a plus sign", async () => {
    const bytes = await buildRosterXlsx({ event: { venue_capacity: 60.0, reminder_gap_minutes: "+15" } });
    expect((await parseAndValidateRoster(bytes)).ok).toBe(true);
  });
});

describe("parseAndValidateRoster: file-level guards", () => {
  it("empty input is EMPTY_FILE", async () => {
    const r = failed(await parseAndValidateRoster(new Uint8Array(0)));
    expect(codes(r.errors)).toEqual(["EMPTY_FILE"]);
  });

  it("random text and a PDF header are NOT_XLSX", async () => {
    const text = failed(await parseAndValidateRoster(new TextEncoder().encode("guest_id,name,email\nG1,A,a@b.com")));
    expect(codes(text.errors)).toEqual(["NOT_XLSX"]);
    const pdf = failed(await parseAndValidateRoster(new TextEncoder().encode("%PDF-1.7\n...")));
    expect(codes(pdf.errors)).toEqual(["NOT_XLSX"]);
  });

  it("a password-protected (OLE) file says so", async () => {
    const r = failed(await parseAndValidateRoster(oleContainerBytes()));
    expect(r.errors[0].code).toBe("NOT_XLSX");
    expect(r.errors[0].message).toMatch(/password/i);
  });

  it("a zip that is not a workbook is NOT_XLSX", async () => {
    const r = failed(await parseAndValidateRoster(await plainZipBytes()));
    expect(r.errors[0].code).toBe("NOT_XLSX");
  });

  it("a truncated workbook is CORRUPT_FILE", async () => {
    const r = failed(await parseAndValidateRoster(truncated(await buildRosterXlsx(), 0.6)));
    expect(r.errors[0].code).toBe("CORRUPT_FILE");
  });

  it("a zip header followed by garbage is CORRUPT_FILE", async () => {
    const junk = new Uint8Array(500).fill(7);
    junk.set([0x50, 0x4b, 0x03, 0x04]);
    const r = failed(await parseAndValidateRoster(junk));
    expect(r.errors[0].code).toBe("CORRUPT_FILE");
  });

  it("over 2 MB is TOO_LARGE", async () => {
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set([0x50, 0x4b, 0x03, 0x04]);
    const r = failed(await parseAndValidateRoster(big));
    expect(r.errors[0].code).toBe("TOO_LARGE");
  });

  it("more than 2000 guests is TOO_LARGE, but exactly 2000 is fine", async () => {
    const over = failed(await parseAndValidateRoster(await buildRosterXlsx({ guests: makeGuests(2001) })));
    expect(over.errors.map((e) => e.code)).toContain("TOO_LARGE");
    const ok = await parseAndValidateRoster(await buildRosterXlsx({ guests: makeGuests(2000) }));
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.roster.guests).toHaveLength(2000);
      expect(ok.warnings.map((w) => w.code)).toContain("OVER_CAPACITY");
    }
  }, 60000);

  it("a zip bomb is refused as TOO_LARGE before it is unpacked", async () => {
    const bomb = await zipBombBytes(40);
    expect(bomb.length).toBeLessThan(2 * 1024 * 1024);
    const r = failed(await parseAndValidateRoster(bomb));
    expect(r.errors[0].code).toBe("TOO_LARGE");
  });

  it("a zip whose header lies about the size is refused as TOO_LARGE", async () => {
    const r = failed(await parseAndValidateRoster(await lyingZipBytes(8)));
    expect(r.errors[0].code).toBe("TOO_LARGE");
  });

  it("never throws on hostile input", async () => {
    const inputs: unknown[] = [undefined, null, "string", 42, {}, new Uint8Array([1]), new Uint8Array([0x50, 0x4b]), new Uint8Array([0x50, 0x4b, 5, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
    for (const i of inputs) {
      const r = await parseAndValidateRoster(i as Uint8Array);
      expect(r.ok).toBe(false);
    }
  });
});

describe("parseAndValidateRoster: sheet and column problems", () => {
  it("missing Guests sheet names the sheets found", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ guestsSheet: null, extraSheets: ["Notes"] })));
    const e = r.errors.find((i) => i.code === "MISSING_SHEET")!;
    expect(e.sheet).toBe("Guests");
    expect(e.message).toContain('"Event"');
    expect(e.message).toContain('"Notes"');
  });

  it("missing both sheets reports both", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ guestsSheet: null, eventSheet: null })));
    expect(r.errors.filter((i) => i.code === "MISSING_SHEET").map((i) => i.sheet).sort()).toEqual(["Event", "Guests"]);
  });

  it("a misspelt sheet counts as missing", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ guestsSheet: "Guest List" })));
    expect(codes(r.errors)).toContain("MISSING_SHEET");
  });

  it("an empty guest list is EMPTY_GUESTS", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ guests: [] })));
    expect(codes(r.errors)).toEqual(["EMPTY_GUESTS"]);
    expect(r.errors[0].message).toMatch(/no guests/i);
  });

  it("a missing required column is named, on each sheet", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ dropColumns: { Guests: ["email"], Event: ["host_email", "venue_capacity"] } })));
    const missing = r.errors.filter((e) => e.code === "MISSING_COLUMN").map((e) => `${e.sheet}:${e.column}`).sort();
    expect(missing).toEqual(["Event:host_email", "Event:venue_capacity", "Guests:email"]);
    expect(r.errors.find((e) => e.column === "email")!.message).toContain('"email"');
    // no per-row noise for a column that is missing altogether
    expect(codes(r.errors)).not.toContain("GUEST_NO_EMAIL");
  });

  it("a header renamed beyond recognition is a missing column", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ renameHeaders: { Guests: { email: "mail address" } } })));
    expect(r.errors.some((e) => e.code === "MISSING_COLUMN" && e.column === "email")).toBe(true);
    expect(r.warnings.some((w) => w.code === "EXTRA_COLUMNS")).toBe(true);
  });

  it("more than one event row is rejected", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({
      eventRows: [{ event_id: "EV-01", event_name: "A", venue_capacity: 10, host_email: "h@example.com", reminder_gap_minutes: 5, rsvp_window_minutes: 20 },
        { event_id: "EV-02", event_name: "B", venue_capacity: 10, host_email: "h@example.com", reminder_gap_minutes: 5, rsvp_window_minutes: 20 }],
    })));
    const e = r.errors.find((i) => i.code === "MULTIPLE_EVENT_ROWS")!;
    expect(e.message).toMatch(/one event per file/i);
  });

  it("no event data row is rejected", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ event: null })));
    expect(codes(r.errors)).toContain("EVENT_NO_DATA");
  });
});

describe("parseAndValidateRoster: guest rows", () => {
  it("missing and invalid emails: row as the host sees it, guest id, all rows listed", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({
      guests: [
        { guest_id: "G001", name: "A", email: "a@example.com", vip: "No" },
        { guest_id: "G002", name: "B", email: "", vip: "No" },
        { guest_id: "G003", name: "C", email: "not-an-email", vip: "No" },
        { guest_id: "G004", name: "D", email: "d@nodot", vip: "No" },
        { guest_id: "G005", name: "E", email: null, vip: "No" },
      ],
    })));
    const noEmail = r.errors.filter((e) => e.code === "GUEST_NO_EMAIL");
    expect(noEmail.map((e) => [e.row, e.guestId])).toEqual([[3, "G002"], [6, "G005"]]);
    const bad = r.errors.filter((e) => e.code === "GUEST_BAD_EMAIL");
    expect(bad.map((e) => [e.row, e.guestId])).toEqual([[4, "G003"], [5, "G004"]]);
    expect(noEmail[0].message).toContain("row 3");
    expect(noEmail[0].message).toContain("G002");
    expect(noEmail[0].sheet).toBe("Guests");
    expect(noEmail[0].column).toBe("email");
  });

  it("missing guest id, duplicate ids, empty names, bad vip: all in one pass", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({
      guests: [
        { guest_id: "G001", name: "A", email: "a@example.com", vip: "No" },
        { guest_id: "", name: "B", email: "b@example.com", vip: "No" },
        { guest_id: "G001", name: "C", email: "c@example.com", vip: "No" },
        { guest_id: "G004", name: "", email: "d@example.com", vip: "No" },
        { guest_id: "G005", name: "E", email: "e@example.com", vip: "maybe" },
        { guest_id: "G006", name: "F", email: "f@example.com", vip: 2 },
      ],
    })));
    expect(r.errors.find((e) => e.code === "GUEST_NO_ID")!.row).toBe(3);
    const dup = r.errors.find((e) => e.code === "DUPLICATE_GUEST_ID")!;
    expect(dup.row).toBe(4);
    expect(dup.message).toContain("row 2");
    expect(r.errors.find((e) => e.code === "GUEST_NO_NAME")!.guestId).toBe("G004");
    expect(r.errors.filter((e) => e.code === "BAD_VIP").map((e) => e.guestId)).toEqual(["G005", "G006"]);
    expect(r.errors.find((e) => e.code === "BAD_VIP")!.message).toContain('"maybe"');
  });

  it("guest ids that would corrupt the final email are refused", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({
      guests: [{ guest_id: "G|1", name: "A", email: "a@example.com" }, { guest_id: "G\n2", name: "B", email: "b@example.com" }, { guest_id: "x".repeat(65), name: "C", email: "c@example.com" }],
    })));
    expect(r.errors.filter((e) => e.code === "BAD_GUEST_ID")).toHaveLength(3);
  });

  it("names starting with = + - @ are warned, kept as text", async () => {
    const r = await parseAndValidateRoster(await buildRosterXlsx({
      guests: [
        { guest_id: "G1", name: "=HYPERLINK(\"http://evil\")", email: "a@example.com" },
        { guest_id: "G2", name: "+91 Raj", email: "b@example.com" },
        { guest_id: "G3", name: "-Sam", email: "c@example.com" },
        { guest_id: "G4", name: "@bob", email: "d@example.com" },
        { guest_id: "G5", name: "Normal Name", email: "e@example.com" },
      ],
    }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings.filter((w) => w.code === "NAME_LOOKS_LIKE_FORMULA").map((w) => w.guestId)).toEqual(["G1", "G2", "G3", "G4"]);
    expect(r.roster.guests[0].name).toBe('=HYPERLINK("http://evil")');
  });

  it("a name stored as a real formula cell is read by its result, never executed", async () => {
    const r = await parseAndValidateRoster(await buildRosterXlsx({
      guests: [{ guest_id: "G1", name: "x", email: "a@example.com" }],
      cells: [{ sheet: "Guests", row: 2, column: "name", value: { formula: "CONCAT(\"A\",\"B\")", result: "AB" } }],
    }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.roster.guests[0].name).toBe("AB");
  });

  it("duplicate emails are a warning naming every guest who shares it", async () => {
    const r = await parseAndValidateRoster(await buildRosterXlsx({
      guests: [
        { guest_id: "G1", name: "A", email: "same@example.com" },
        { guest_id: "G2", name: "B", email: "SAME@example.com" },
        { guest_id: "G3", name: "C", email: "other@example.com" },
        { guest_id: "G4", name: "D", email: "same@example.com" },
      ],
    }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const w = r.warnings.filter((x) => x.code === "DUPLICATE_EMAIL");
    expect(w).toHaveLength(1);
    expect(w[0].message).toMatch(/G1.*G2.*G4/);
  });

  it("ids that differ only by case are accepted with a warning", async () => {
    const r = await parseAndValidateRoster(await buildRosterXlsx({ guests: [{ guest_id: "G1", name: "A", email: "a@example.com" }, { guest_id: "g1", name: "B", email: "b@example.com" }] }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings.map((w) => w.code)).toContain("GUEST_ID_DIFFERS_BY_CASE");
  });

  it("extra columns and extra sheets are warnings", async () => {
    const r = await parseAndValidateRoster(await buildRosterXlsx({
      extraColumns: { Guests: [{ header: "phone", values: ["1", "2", "3"] }] },
      extraSheets: ["Notes", "Archive"],
    }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings.map((w) => w.code).sort()).toEqual(["EXTRA_COLUMNS", "EXTRA_SHEETS"]);
    expect(r.warnings.find((w) => w.code === "EXTRA_SHEETS")!.message).toContain("Archive");
  });
});

describe("parseAndValidateRoster: event settings", () => {
  it("missing event_id, event_name and host_email", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ blank: [
      { sheet: "Event", row: 2, column: "event_id" }, { sheet: "Event", row: 2, column: "event_name" }, { sheet: "Event", row: 2, column: "host_email" },
    ] })));
    expect(codes(r.errors).sort()).toEqual(["MISSING_EVENT_ID", "MISSING_EVENT_NAME", "NO_HOST_EMAIL"]);
    expect(r.errors[0].row).toBe(2);
  });

  it("an invalid host email is rejected and nothing is extracted", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ event: { host_email: "host-at-example" } })));
    expect(codes(r.errors)).toEqual(["BAD_HOST_EMAIL"]);
    expect(r.hostEmail).toBeUndefined();
    expect(r.eventId).toBe("EV-01");
  });

  it.each([
    ["zero", 0], ["negative", -5], ["text", "lots"], ["fraction", 12.5], ["blank", null], ["a date", new Date("2026-11-29T00:00:00Z")],
    ["a boolean", true], ["too large", 5_000_000_000],
  ])("venue_capacity that is %s is BAD_NUMBER", async (_label, value) => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ event: { venue_capacity: value } })));
    const e = r.errors.find((i) => i.code === "BAD_NUMBER")!;
    expect(e.column).toBe("venue_capacity");
    expect(e.row).toBe(2);
    expect(e.sheet).toBe("Event");
  });

  it("all three numbers are checked in one pass", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ event: { venue_capacity: 0, reminder_gap_minutes: -1, rsvp_window_minutes: "soon" } })));
    expect(r.errors.filter((e) => e.code === "BAD_NUMBER").map((e) => e.column).sort()).toEqual(["reminder_gap_minutes", "rsvp_window_minutes", "venue_capacity"]);
  });

  it("gap >= window is a warning, not an error", async () => {
    const r = await parseAndValidateRoster(await buildRosterXlsx({ event: { reminder_gap_minutes: 45, rsvp_window_minutes: 45 } }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings.map((w) => w.code)).toEqual(["GAP_NOT_BEFORE_WINDOW"]);
  });

  it("a roster larger than the venue is a warning", async () => {
    const r = await parseAndValidateRoster(await buildRosterXlsx({ guests: makeGuests(5), event: { venue_capacity: 3 } }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      const w = r.warnings.find((x) => x.code === "OVER_CAPACITY")!;
      expect(w.message).toContain("5 guests");
      expect(w.message).toContain("3");
    }
  });
});

describe("parseAndValidateRoster: best-effort extraction on failure", () => {
  it("returns eventId and hostEmail when the Event sheet is readable", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ guests: [{ guest_id: "G1", name: "A", email: "" }], event: { host_email: "Boss@Example.com" } })));
    expect(r.eventId).toBe("EV-01");
    expect(r.hostEmail).toBe("boss@example.com");
  });

  it("returns them even when the Guests sheet is missing", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ guestsSheet: null })));
    expect(r.eventId).toBe("EV-01");
    expect(r.hostEmail).toBe("host@example.com");
  });

  it("returns them when the guest list is too long", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ guests: makeGuests(2001) })));
    expect(r.hostEmail).toBe("host@example.com");
  }, 60000);

  it("does not return a host address that is not valid", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ event: { host_email: "nope" }, guests: [] })));
    expect(r.hostEmail).toBeUndefined();
  });

  it("returns neither for a file that is not a workbook", async () => {
    const r = failed(await parseAndValidateRoster(new Uint8Array([1, 2, 3])));
    expect(r.eventId).toBeUndefined();
    expect(r.hostEmail).toBeUndefined();
  });

  it("refuses an event id with a line break (it would reach the subject line)", async () => {
    const r = failed(await parseAndValidateRoster(await buildRosterXlsx({ event: { event_id: "EV-01\r\nBcc: attacker@example.com" } })));
    expect(codes(r.errors)).toContain("BAD_EVENT_ID");
    expect(r.eventId).toBeUndefined();
  });
});

describe("parseAndValidateRoster: reports everything at once", () => {
  it("a thoroughly broken file lists every problem", async () => {
    const bytes = await buildRosterXlsx({
      guests: [
        { guest_id: "G001", name: "A", email: "" },
        { guest_id: "G001", name: "", email: "bad", vip: "perhaps" },
      ],
      event: { event_id: "", venue_capacity: 0, host_email: "" },
      extraSheets: ["Notes"],
    });
    const r = failed(await parseAndValidateRoster(bytes));
    expect(codes(r.errors).sort()).toEqual([
      "BAD_NUMBER", "BAD_VIP", "DUPLICATE_GUEST_ID", "GUEST_BAD_EMAIL", "GUEST_NO_EMAIL", "GUEST_NO_NAME", "MISSING_EVENT_ID", "NO_HOST_EMAIL",
    ]);
    for (const e of r.errors) expect(e.message.length).toBeGreaterThan(15);
    expect(r.warnings.map((w) => w.code)).toContain("EXTRA_SHEETS");
  });

  it("is deterministic: the same bytes always give the same answer", async () => {
    const bytes = await buildRosterXlsx({ guests: makeGuests(8), event: { venue_capacity: 3 } });
    const a = await parseAndValidateRoster(bytes);
    const b = await parseAndValidateRoster(bytes);
    expect(a).toEqual(b);
  });

  it("does not mutate the bytes it is given", async () => {
    const bytes = await buildRosterXlsx();
    const copy = bytes.slice();
    await parseAndValidateRoster(bytes);
    expect(bytes).toEqual(copy);
  });

  it("works on a workbook written by exceljs with extra formatting and dates in other cells", async () => {
    const wb = new ExcelJS.Workbook();
    const g = wb.addWorksheet("Guests");
    g.addRow(["guest_id", "name", "email", "vip", "joined"]);
    g.addRow(["G1", "A", "a@example.com", "Yes", new Date("2026-01-01")]);
    const e = wb.addWorksheet("Event");
    e.addRow(["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"]);
    e.addRow(["EV-7", "Gala", 10, "h@example.com", 5, 20]);
    const r = await parseAndValidateRoster(new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings.map((w) => w.code)).toEqual(["EXTRA_COLUMNS"]);
  });
});
