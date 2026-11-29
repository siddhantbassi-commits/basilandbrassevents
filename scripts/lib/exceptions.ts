/**
 * Exception and edge cases: invalid or odd inputs, each with the status it must give, a specific message, and no guest mail.
 * "No guest mail" is checked by asserting that no run exists for the case's unique event id afterwards (a run is the only
 * way a guest can be emailed).
 */
import { Checks } from "./check";
import { Api, Resp, arr, isObj, obj, str } from "./http";
import {
  Mutation, RosterInput, SimpleRoster, buildRoster, mutate, oleEncryptedLike, oversized, plainZip, pngBytes, randomBytes, textBytes, toRosterInput, truncated,
} from "./xlsx-builder";

export interface Req {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: Uint8Array | string | FormData | null;
}

export interface Expect {
  status: number | number[];
  /** Must match the message or any issue (message, code, column, sheet). */
  message?: RegExp;
  /** Each regex must match at least one issue's text. */
  issues?: RegExp[];
  minErrors?: number;
  /** Exact value of hostNotified (422 and intake errors carry it). */
  hostNotified?: boolean;
  /** The Event sheet (and host address) is readable: hostNotified must be a boolean; true is noted, false is flagged as a note. */
  hostReadable?: boolean;
  /** A 2xx case that creates a run: it is cancelled afterwards and excluded from the "no run" check. */
  creates?: boolean;
  guestCount?: number;
  /** A warning must match. */
  warning?: RegExp;
  /** For 2xx validate: nothing may be created. */
  noRun?: boolean;
}

export interface ExcCase {
  id: string;
  title: string;
  build: (x: ExcCtx) => Promise<Req>;
  expect: Expect;
}

export interface ExcCtx {
  api: Api;
  /** Unique, per-case event id (use it in the roster so "no run was created" can be verified). */
  eid: string;
  /** A real open run, created on first use. */
  sharedRun: () => Promise<{ runId: string; guests: string[] }>;
  speed: number;
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const UP = (speed: number) => `/api/events?mail_mode=sandbox&clock_speed=${speed}`;
const FAKE_RUN = "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11";

function base(eid: string, over: Partial<SimpleRoster> = {}): RosterInput {
  return toRosterInput({ tag: "exc", eventId: eid, capacity: 10, gapMinutes: 3, windowMinutes: 8, guests: [{ id: "G001" }, { id: "G002" }, { id: "G003" }], ...over });
}

function multipart(bytes: Uint8Array, filename = "roster.xlsx", type = XLSX, field = "roster"): FormData {
  const f = new FormData();
  f.append(field, new Blob([bytes as BlobPart], { type }), filename);
  return f;
}

/** An upload case built from the baseline roster plus mutations. */
function roster(id: string, title: string, expect: Expect, mutations: Mutation[] = [], tweak?: (r: RosterInput) => void): ExcCase {
  return {
    id,
    title,
    expect,
    async build(x) {
      const r = base(x.eid);
      tweak?.(r);
      const bytes = await buildRoster(r, ...mutations);
      return { method: "POST", path: UP(x.speed), body: multipart(bytes) };
    },
  };
}

/** An upload case with arbitrary bytes. */
function file(id: string, title: string, expect: Expect, make: () => Uint8Array | Promise<Uint8Array>, opts: { filename?: string; type?: string } = {}): ExcCase {
  return {
    id,
    title,
    expect,
    async build(x) {
      return { method: "POST", path: UP(x.speed), body: multipart(await make(), opts.filename, opts.type) };
    },
  };
}

function raw(id: string, title: string, expect: Expect, make: () => Uint8Array | string | null | Promise<Uint8Array | string | null>, contentType?: string, path?: string): ExcCase {
  return {
    id,
    title,
    expect,
    async build(x) {
      const headers: Record<string, string> = contentType ? { "content-type": contentType } : {};
      return { method: "POST", path: path ?? UP(x.speed), headers, body: await make() };
    },
  };
}

function plain(id: string, title: string, expect: Expect, make: (x: ExcCtx) => Promise<Req> | Req): ExcCase {
  return { id, title, expect, build: async (x) => make(x) };
}

// hostNotified depends on mail being configured on the server, so for readable-host cases it is reported as a note, not a failure.
const R422 = (issues: RegExp[], extra: Partial<Expect> = {}): Expect => ({ status: 422, issues, hostReadable: true, ...extra });
const NOHOST = { hostNotified: false };

export const EXCEPTION_CASES: ExcCase[] = [
  // ---------------------------------------------------------------- sheets
  roster("E01", "missing Guests sheet", R422([/Guests/i]), [mutate.dropSheet("Guests")]),
  roster("E02", "missing Event sheet", { status: 422, issues: [/Event/i], ...NOHOST }, [mutate.dropSheet("Event")]),
  roster("E03", "both sheets missing (renamed Sheet1 and Sheet2): the message names the sheets found", { status: 422, issues: [/Guests/i, /Event/i, /Sheet1/i], ...NOHOST }, [mutate.renameSheet("Guests", "Sheet1"), mutate.renameSheet("Event", "Sheet2")]),
  roster("E04", "empty guest list (header row only)", R422([/guest/i], { message: /no guests|empty|at least one|guest list/i }), [mutate.emptyRows("Guests")]),
  roster("E05", "Guests sheet completely blank", R422([/guest/i]), [mutate.clearSheet("Guests")]),
  roster("E06", "Event sheet has a header but no data row", { status: 422, issues: [/event/i] }, [mutate.emptyRows("Event")]),
  roster("E07", "two data rows in the Event sheet", R422([/more than one|two|multiple|only one|single|one row|extra/i]), [mutate.duplicateRow("Event", 1)]),
  // ---------------------------------------------------------------- guest rows
  roster("E08", "guest with no email (G002, spreadsheet row 3)", R422([/email/i, /G002|row 3|3/i]), [mutate.blankCell("Guests", 2, "email")]),
  roster("E09", "guest with a bad email 'not-an-email'", R422([/email/i, /G001/i]), [mutate.setCell("Guests", 1, "email", "not-an-email")]),
  roster("E10", "guest email without a domain suffix 'a@b'", R422([/email/i]), [mutate.setCell("Guests", 1, "email", "a@b")]),
  roster("E11", "two addresses in one cell", R422([/email/i]), [mutate.setCell("Guests", 1, "email", "a@example.com; b@example.com")]),
  roster("E12", "space inside an email", R422([/email/i]), [mutate.setCell("Guests", 2, "email", "j ohn@example.com")]),
  roster("E13", "missing guest id", R422([/guest.?id|id/i]), [mutate.blankCell("Guests", 2, "guest_id")]),
  roster("E14", "duplicate guest ids", R422([/duplicate|twice|repeat|more than once|G001/i]), [mutate.setCell("Guests", 3, "guest_id", "G001")]),
  roster("E15", "empty guest name", R422([/name/i]), [mutate.blankCell("Guests", 1, "name")]),
  roster("E16", "bad vip value 'maybe'", R422([/vip/i]), [mutate.setCell("Guests", 1, "vip", "maybe")]),
  roster("E17", "missing required Guests column (email)", R422([/email/i, /column|missing|header/i]), [mutate.dropColumn("Guests", "email")]),
  roster("E18", "Guests headers renamed (guest_id -> participant)", R422([/guest_id/i]), [mutate.renameHeader("Guests", "guest_id", "participant")]),
  // ---------------------------------------------------------------- event row
  roster("E19", "event without a host email", { status: 422, issues: [/host/i], ...NOHOST }, [mutate.blankCell("Event", 1, "host_email")]),
  roster("E20", "invalid host email", { status: 422, issues: [/host/i], ...NOHOST }, [mutate.setCell("Event", 1, "host_email", "host-at-example.com")]),
  roster("E21", "capacity 0", R422([/capacity/i]), [mutate.setCell("Event", 1, "venue_capacity", 0)]),
  roster("E22", "capacity negative", R422([/capacity/i]), [mutate.setCell("Event", 1, "venue_capacity", -5)]),
  roster("E23", "capacity is text ('fifty')", R422([/capacity/i]), [mutate.setCell("Event", 1, "venue_capacity", "fifty")]),
  roster("E24", "capacity blank", R422([/capacity/i]), [mutate.blankCell("Event", 1, "venue_capacity")]),
  roster("E25", "capacity not a whole number (10.5)", R422([/capacity/i]), [mutate.setCell("Event", 1, "venue_capacity", 10.5)]),
  roster("E26", "capacity is a boolean", R422([/capacity/i]), [mutate.setCell("Event", 1, "venue_capacity", true)]),
  roster("E27", "reminder gap 0", R422([/gap|reminder/i]), [mutate.setCell("Event", 1, "reminder_gap_minutes", 0)]),
  roster("E28", "reminder gap negative", R422([/gap|reminder/i]), [mutate.setCell("Event", 1, "reminder_gap_minutes", -2)]),
  roster("E29", "reminder gap is text ('soon')", R422([/gap|reminder/i]), [mutate.setCell("Event", 1, "reminder_gap_minutes", "soon")]),
  roster("E30", "reminder gap blank", R422([/gap|reminder/i]), [mutate.blankCell("Event", 1, "reminder_gap_minutes")]),
  roster("E31", "window 0", R422([/window/i]), [mutate.setCell("Event", 1, "rsvp_window_minutes", 0)]),
  roster("E32", "window negative", R422([/window/i]), [mutate.setCell("Event", 1, "rsvp_window_minutes", -10)]),
  roster("E33", "window is text ('an hour')", R422([/window/i]), [mutate.setCell("Event", 1, "rsvp_window_minutes", "an hour")]),
  roster("E34", "window blank", R422([/window/i]), [mutate.blankCell("Event", 1, "rsvp_window_minutes")]),
  roster("E35", "missing event_id", { status: 422, issues: [/event_id|event id/i] }, [mutate.blankCell("Event", 1, "event_id")]),
  roster("E36", "missing event_name", { status: 422, issues: [/event_name|event name|name/i] }, [mutate.blankCell("Event", 1, "event_name")]),
  roster("E37", "missing required Event column (venue_capacity)", { status: 422, issues: [/venue_capacity|capacity/i] }, [mutate.dropColumn("Event", "venue_capacity")]),
  roster(
    "E38",
    "many problems at once: every one is reported in a single pass",
    R422([/capacity/i, /email/i, /duplicate|twice|repeat|more than once|G002/i, /vip/i, /gap|reminder/i], { minErrors: 5 }),
    [
      mutate.setCell("Event", 1, "venue_capacity", "x"),
      mutate.setCell("Guests", 1, "email", "nope"),
      mutate.setCell("Guests", 3, "guest_id", "G002"),
      mutate.setCell("Guests", 2, "vip", "zzz"),
      mutate.setCell("Event", 1, "reminder_gap_minutes", 0),
    ],
  ),
  // ---------------------------------------------------------------- not a workbook
  file("E39", "plain text file named .xlsx", { status: 415, message: /xlsx|excel|spreadsheet|workbook/i }, () => textBytes(), { filename: "roster.xlsx", type: "text/plain" }),
  file("E40", "CSV file", { status: 415, message: /xlsx|excel|spreadsheet|workbook/i }, () => textBytes(), { filename: "roster.csv", type: "text/csv" }),
  file("E41", "PNG image", { status: 415, message: /xlsx|excel|spreadsheet|workbook/i }, () => pngBytes(), { filename: "roster.xlsx", type: "image/png" }),
  file("E42", "HTML page", { status: 415 }, () => Buffer.from("<!doctype html><html><body><table><tr><td>G001</td></tr></table></body></html>"), { filename: "roster.xlsx", type: "text/html" }),
  file("E43", "a valid zip that is not a workbook", { status: [415, 422] }, () => plainZip()),
  file("E44", "truncated xlsx (first half only)", { status: [415, 422] }, async () => truncated(await buildRoster(base("TRUNC")), 0.5)),
  file("E45", "random bytes", { status: [415, 422] }, () => randomBytes(5000), { type: "application/octet-stream" }),
  file("E46", "password-protected workbook (OLE container)", { status: [415, 422], message: /password|encrypt|protect|xlsx|excel|spreadsheet|workbook|corrupt/i }, () => oleEncryptedLike()),
  file("E47", "empty file part", { status: 400, message: /empty/i }, () => new Uint8Array(0)),
  raw("E48", "empty raw body (octet-stream)", { status: 400, message: /empty|no file|body/i }, () => new Uint8Array(0), "application/octet-stream"),
  raw("E49", "no body and no content-type", { status: 400, message: /empty|no file|body/i }, () => null),
  {
    id: "E50",
    title: "multipart with text fields only (no file)",
    expect: { status: 400, message: /file/i },
    async build(x) {
      const f = new FormData();
      f.append("note", "hello");
      return { method: "POST", path: UP(x.speed), body: f };
    },
  },
  // ---------------------------------------------------------------- size
  raw("E51", "over 2 MB raw", { status: 413, message: /large|size|2 ?MB|limit/i }, () => oversized(), "application/octet-stream"),
  file("E52", "over 2 MB multipart", { status: 413, message: /large|size|2 ?MB|limit/i }, () => oversized()),
  raw("E53", "over 2 MB as JSON base64", { status: 413, message: /large|size|2 ?MB|limit/i }, () => JSON.stringify({ file_base64: oversized().toString("base64") }), "application/json"),
  // ---------------------------------------------------------------- content types and JSON
  raw("E54", "raw text/plain body", { status: 415, message: /content.?type|text\/plain|support/i }, () => "hello", "text/plain"),
  raw("E55", "raw image/png body", { status: 415, message: /content.?type|image\/png|support/i }, () => pngBytes(), "image/png"),
  raw("E56", "JSON garbage", { status: 400, message: /json/i }, () => "{not json", "application/json"),
  raw("E57", "JSON without file_base64", { status: 400, message: /file_base64/i }, () => JSON.stringify({ hello: "world" }), "application/json"),
  raw("E58", "JSON with invalid base64", { status: 400, message: /base64/i }, () => JSON.stringify({ file_base64: "!!!not base64!!!" }), "application/json"),
  raw("E59", "JSON with empty file_base64", { status: 400, message: /empty|file_base64/i }, () => JSON.stringify({ file_base64: "" }), "application/json"),
  raw("E60", "JSON array instead of object", { status: 400 }, () => "[1,2,3]", "application/json"),
  raw("E61", "JSON base64 of a text file", { status: 415 }, () => JSON.stringify({ file_base64: textBytes().toString("base64") }), "application/json"),
  raw("E62", "JSON base64 of a PNG", { status: 415 }, () => JSON.stringify({ file_base64: pngBytes().toString("base64") }), "application/json"),
  plain("E63", "invalid mail_mode option", { status: 400, message: /mail_mode/i }, async (x) => ({ method: "POST", path: "/api/events?mail_mode=carrier-pigeon", body: multipart(await buildRoster(base(x.eid))) })),
  plain("E64", "clock_speed that is not a number", { status: 400, message: /clock_speed/i }, async (x) => ({ method: "POST", path: "/api/events?mail_mode=sandbox&clock_speed=abc", body: multipart(await buildRoster(base(x.eid))) })),
  plain("E65", "negative clock_speed", { status: 400, message: /clock_speed/i }, async (x) => ({ method: "POST", path: "/api/events?mail_mode=sandbox&clock_speed=-5", body: multipart(await buildRoster(base(x.eid))) })),
  // ---------------------------------------------------------------- methods
  plain("E66", "DELETE /api/events", { status: 405 }, () => ({ method: "DELETE", path: "/api/events" })),
  plain("E67", "PUT /api/events", { status: 405 }, () => ({ method: "PUT", path: "/api/events", body: "{}" })),
  plain("E68", "GET /api/validate", { status: 405 }, () => ({ method: "GET", path: "/api/validate" })),
  plain("E69", "PATCH /api/events/:id", { status: 405 }, () => ({ method: "PATCH", path: `/api/events/${FAKE_RUN}`, body: "{}" })),
  plain("E70", "GET on a POST-only action (close)", { status: 405 }, () => ({ method: "GET", path: `/api/events/${FAKE_RUN}/close` })),
  plain("E71", "POST /api/health", { status: 405 }, () => ({ method: "POST", path: "/api/health", body: "{}" })),
  // ---------------------------------------------------------------- ids
  plain("E72", "GET an unknown run", { status: 404, message: /no event|not found|unknown/i }, () => ({ method: "GET", path: `/api/events/${FAKE_RUN}` })),
  plain("E73", "GET final of an unknown run", { status: 404 }, () => ({ method: "GET", path: `/api/events/${FAKE_RUN}/final` })),
  plain("E74", "GET messages of an unknown run", { status: 404 }, () => ({ method: "GET", path: `/api/events/${FAKE_RUN}/messages` })),
  plain("E75", "GET with a path-traversal id", { status: 404 }, () => ({ method: "GET", path: "/api/events/..%2F..%2Fetc%2Fpasswd" })),
  plain("E76", "GET with an SQL-looking id", { status: 404 }, () => ({ method: "GET", path: `/api/events/${encodeURIComponent("'; DROP TABLE runs;--")}` })),
  plain("E77", "GET with a very long id", { status: [404, 414] }, () => ({ method: "GET", path: `/api/events/${"x".repeat(600)}` })),
  plain("E78", "GET with a non-uuid id", { status: 404 }, () => ({ method: "GET", path: "/api/events/not-a-real-run" })),
  plain("E79", "POST a reply to an unknown run", { status: 404 }, () => ({ method: "POST", path: `/api/events/${FAKE_RUN}/replies`, headers: { "content-type": "application/json" }, body: JSON.stringify({ guest_id: "G001", body: "yes" }) })),
  plain("E80", "close an unknown run", { status: 404 }, () => ({ method: "POST", path: `/api/events/${FAKE_RUN}/close` })),
  plain("E81", "cancel an unknown run", { status: 404 }, () => ({ method: "POST", path: `/api/events/${FAKE_RUN}/cancel` })),
  plain("E82", "override on an unknown run", { status: 404 }, () => ({ method: "POST", path: `/api/events/${FAKE_RUN}/override`, headers: { "content-type": "application/json" }, body: JSON.stringify({ guest_id: "G001", seats: 1, reason: "Confirmed by phone call" }) })),
  // ---------------------------------------------------------------- reply and override input (needs a real run)
  plain("E83", "reply without any text", { status: 400, message: /text|body|reply/i }, async (x) => ({ method: "POST", path: `/api/events/${(await x.sharedRun()).runId}/replies`, headers: { "content-type": "application/json" }, body: JSON.stringify({ guest_id: "G001" }) })),
  plain("E84", "reply without a guest", { status: 400, message: /guest|from|who/i }, async (x) => ({ method: "POST", path: `/api/events/${(await x.sharedRun()).runId}/replies`, headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "yes" }) })),
  plain("E85", "reply with garbage JSON", { status: 400, message: /json/i }, async (x) => ({ method: "POST", path: `/api/events/${(await x.sharedRun()).runId}/replies`, headers: { "content-type": "application/json" }, body: "{oops" })),
  plain("E86", "reply with no body at all", { status: 400 }, async (x) => ({ method: "POST", path: `/api/events/${(await x.sharedRun()).runId}/replies` })),
  plain("E87", "reply from a guest who is not in the run", { status: [404, 422], message: /guest|not found|unknown|match/i }, async (x) => ({ method: "POST", path: `/api/events/${(await x.sharedRun()).runId}/replies`, headers: { "content-type": "application/json" }, body: JSON.stringify({ guest_id: "G404", body: "yes" }) })),
  plain("E88", "override with negative seats", { status: 400, message: /seats/i }, async (x) => ({ method: "POST", path: `/api/events/${(await x.sharedRun()).runId}/override`, headers: { "content-type": "application/json" }, body: JSON.stringify({ guest_id: "G001", seats: -1, reason: "x" }) })),
  plain("E89", "override with text seats", { status: 400, message: /seats/i }, async (x) => ({ method: "POST", path: `/api/events/${(await x.sharedRun()).runId}/override`, headers: { "content-type": "application/json" }, body: JSON.stringify({ guest_id: "G001", seats: "many", reason: "x" }) })),
  plain("E90", "override without a guest", { status: 400, message: /guest/i }, async (x) => ({ method: "POST", path: `/api/events/${(await x.sharedRun()).runId}/override`, headers: { "content-type": "application/json" }, body: JSON.stringify({ seats: 2 }) })),
  // ---------------------------------------------------------------- worker auth
  plain("E91", "worker tick without a secret", { status: 401 }, () => ({ method: "POST", path: "/api/worker/tick" })),
  plain("E92", "worker tick with a wrong secret", { status: 401 }, () => ({ method: "POST", path: "/api/worker/tick", headers: { "x-cron-secret": "definitely-wrong" } })),
  plain("E93", "worker tick with a wrong bearer token", { status: 401 }, () => ({ method: "POST", path: "/api/worker/tick", headers: { authorization: "Bearer definitely-wrong" } })),
  // ---------------------------------------------------------------- validate endpoint
  {
    id: "E94",
    title: "validate: a bad roster reports the problem and sends nothing",
    expect: { status: 422, issues: [/capacity/i] },
    async build(x) {
      return { method: "POST", path: "/api/validate", body: multipart(await buildRoster(base(x.eid), mutate.setCell("Event", 1, "venue_capacity", "lots"))) };
    },
  },
  {
    id: "E95",
    title: "validate: a good roster is 200 and creates no run",
    expect: { status: 200, noRun: true },
    async build(x) {
      return { method: "POST", path: "/api/validate", body: multipart(await buildRoster(base(x.eid))) };
    },
  },
  raw("E96", "validate: not an xlsx", { status: 415 }, () => textBytes(), "application/octet-stream", "/api/validate"),
  raw("E97", "validate: empty body", { status: 400 }, () => new Uint8Array(0), "application/octet-stream", "/api/validate"),
  // ---------------------------------------------------------------- unusual but VALID inputs: must be accepted
  roster("X01", "valid: numeric guest ids", { status: 201, creates: true, guestCount: 3 }, [], (r) => {
    r.guests.forEach((g, i) => (g.guest_id = i + 1));
  }),
  roster("X02", "valid: every vip spelling (Yes, y, TRUE, 1, VIP, no, N, FALSE, 0, blank)", { status: 201, creates: true, guestCount: 10 }, [], (r) => {
    const vips = ["Yes", "y", "TRUE", 1, "VIP", "no", "N", "FALSE", 0, ""];
    r.guests = vips.map((v, i) => ({ guest_id: `G${String(i + 1).padStart(3, "0")}`, name: `Guest ${i + 1}`, email: `vip${i + 1}.exc@example.com`, vip: v }));
  }),
  roster("X03", "valid: extra sheet and extra columns are ignored", { status: 201, creates: true, guestCount: 3 }, [mutate.addSheet("Notes", 4), mutate.addColumn("Guests", "table_no", (i) => i + 1), mutate.addColumn("Event", "comment", () => "hello")]),
  roster("X04", "valid: names that start with =, +, -, @ are accepted", { status: 201, creates: true, guestCount: 3 }, [mutate.setCell("Guests", 1, "name", "=HYPERLINK(\"http://x\")"), mutate.setCell("Guests", 2, "name", "+1 555"), mutate.setCell("Guests", 3, "name", "@admin")]),
  roster("X05", "valid: duplicate guest emails give a warning, not an error", { status: 201, creates: true, guestCount: 3, warning: /duplicate|same email|shared|more than one/i }, [mutate.setCell("Guests", 2, "email", "g001.exc@example.com")]),
  roster("X06", "valid: reminder gap not shorter than the window gives a warning", { status: 201, creates: true, guestCount: 3, warning: /remind|gap/i }, [mutate.setCell("Event", 1, "reminder_gap_minutes", 20), mutate.setCell("Event", 1, "rsvp_window_minutes", 10)]),
  roster("X07", "valid: sheets in the opposite order", { status: 201, creates: true, guestCount: 3 }, [mutate.moveSheetFirst("Event")]),
  roster("X08", "valid: upper case and padded email", { status: 201, creates: true, guestCount: 3 }, [mutate.setCell("Guests", 1, "email", "  G001.EXC@Example.COM  ")]),
  roster("X09", "valid: more guests than seats gives a warning", { status: 201, creates: true, guestCount: 5, warning: /capacity|waitlist|seats|more guests/i }, [], (r) => {
    r.event.venue_capacity = 2;
    r.guests = ["G001", "G002", "G003", "G004", "G005"].map((id) => ({ guest_id: id, name: `Guest ${id}`, email: `${id.toLowerCase()}.exc@example.com`, vip: "No" }));
  }),
  {
    id: "X10",
    title: "valid: raw body with the xlsx content type",
    expect: { status: 201, creates: true, guestCount: 3 },
    async build(x) {
      return { method: "POST", path: UP(x.speed), headers: { "content-type": XLSX }, body: await buildRoster(base(x.eid)) };
    },
  },
  {
    id: "X11",
    title: "valid: raw body with application/octet-stream",
    expect: { status: 201, creates: true, guestCount: 3 },
    async build(x) {
      return { method: "POST", path: UP(x.speed), headers: { "content-type": "application/octet-stream" }, body: await buildRoster(base(x.eid)) };
    },
  },
  {
    id: "X12",
    title: "valid: JSON file_base64 with a data: URL prefix and options in the body",
    expect: { status: 201, creates: true, guestCount: 3 },
    async build(x) {
      const b64 = (await buildRoster(base(x.eid))).toString("base64");
      return { method: "POST", path: "/api/events", headers: { "content-type": "application/json" }, body: JSON.stringify({ file_base64: `data:${XLSX};base64,${b64}`, mail_mode: "sandbox", clock_speed: x.speed }) };
    },
  },
  {
    id: "X13",
    title: "valid: the /api/upload alias",
    expect: { status: 201, creates: true, guestCount: 3 },
    async build(x) {
      return { method: "POST", path: `/api/upload?mail_mode=sandbox&clock_speed=${x.speed}`, body: multipart(await buildRoster(base(x.eid)), "r.xlsx", XLSX, "file") };
    },
  },
  {
    id: "X14",
    title: "valid: the /api/rosters alias",
    expect: { status: 201, creates: true, guestCount: 3 },
    async build(x) {
      return { method: "POST", path: `/api/rosters?mail_mode=sandbox&clock_speed=${x.speed}`, body: multipart(await buildRoster(base(x.eid)), "r.xlsx", XLSX, "anything-at-all") };
    },
  },
];

// ------------------------------------------------------------------ execution

const LEAK = /\bat\s+[\w$.<>]+\s+\(|node_modules|\.(?:ts|js|mjs):\d+|stack ?trace|ECONNREFUSED|SQLSTATE|relation ".*" does not exist|\[object Object\]|undefined/i;
const GENERIC = /something went wrong|internal server error|unexpected error/i;

export async function sendReq(api: Api, req: Req): Promise<Resp> {
  const init = { headers: req.headers, body: req.body === undefined ? null : (req.body as BodyInit | null) };
  return api.send(req.method, req.path, init);
}

function issueTexts(json: unknown): string[] {
  const o = obj(json);
  const out: string[] = [];
  for (const e of [...arr(o.errors), ...arr(o.warnings)]) {
    if (isObj(e)) out.push([str(e.message), str(e.code), str(e.column), str(e.sheet), str(e.guestId), e.row !== undefined ? `row ${String(e.row)}` : ""].join(" "));
  }
  return out;
}

/** Runs one case. Returns the event id it used (for the final "no run was created" check) and whether it created a run. */
export async function runCase(api: Api, c: ExcCase, x: ExcCtx, checks: Checks): Promise<{ createdRunId: string | null }> {
  const req = await c.build(x);
  const res = await sendReq(api, req);
  const want = Array.isArray(c.expect.status) ? c.expect.status : [c.expect.status];
  const j = obj(res.json);
  const label = `${req.method} ${req.path.split("?")[0]?.replace(/[0-9a-f-]{36}/, ":id").slice(0, 60)}`;
  checks.ok(`${label} -> status ${want.join(" or ")}`, want.includes(res.status), `got ${res.status}: ${res.text.slice(0, 300)}`);

  const isJson = (res.headers.get("content-type") ?? "").includes("json");
  if (res.status !== 204) checks.ok("response is JSON", isJson && res.json !== undefined, `content-type ${res.headers.get("content-type") ?? "(none)"}, body ${res.text.slice(0, 120)}`);
  checks.ok("no stack traces, file paths or internals in the body", !LEAK.test(res.text), `leak: ${LEAK.exec(res.text)?.[0] ?? ""}`);
  checks.ok("the server did not crash (no 5xx)", res.status > 0 && res.status < 500, `status ${res.status}`);

  if (res.status >= 400 && res.status < 500) {
    checks.ok("error body has ok:false and a specific message", j.ok === false && str(j.message).length >= 12 && !GENERIC.test(str(j.message)), `body: ${res.text.slice(0, 250)}`);
    if ([400, 413, 415, 422].includes(res.status) && !req.path.includes("/replies") && !req.path.includes("/override") && !req.path.includes("/events/")) {
      checks.ok("error body carries an errors[] list of issues", arr(j.errors).length > 0, `body: ${res.text.slice(0, 250)}`);
    }
    if (res.status === 422) checks.ok("422 body says whether the host was notified", typeof j.hostNotified === "boolean", `hostNotified: ${String(j.hostNotified)}`);
  }
  const texts = [str(j.message), ...issueTexts(res.json)];
  const all = texts.join(" | ");
  if (c.expect.message) checks.ok(`message is specific: ${c.expect.message}`, c.expect.message.test(all), `message "${str(j.message)}" issues ${JSON.stringify(texts.slice(1, 5))}`);
  for (const rx of c.expect.issues ?? []) checks.ok(`reports ${rx}`, rx.test(all), `not found in: ${all.slice(0, 400)}`);
  if (c.expect.minErrors !== undefined) checks.ok(`reports at least ${c.expect.minErrors} errors in one pass`, arr(j.errors).length >= c.expect.minErrors, `only ${arr(j.errors).length} errors: ${texts.slice(1, 8).join(" ; ")}`);
  if (c.expect.hostReadable && res.status === 422 && j.hostNotified !== true) checks.note(`${c.id}: hostNotified=${String(j.hostNotified)} (the host could not be emailed; is SMTP configured on the server?)`);
  if (c.expect.hostNotified !== undefined) checks.eq("hostNotified", j.hostNotified, c.expect.hostNotified);

  let createdRunId: string | null = null;
  if (res.status === 201) {
    createdRunId = str(j.runId) || null;
    checks.ok("201 body has runId, eventId, guestCount, mailMode", createdRunId !== null && j.eventId === x.eid && typeof j.guestCount === "number" && typeof j.mailMode === "string", `body: ${res.text.slice(0, 250)}`);
    if (c.expect.guestCount !== undefined) checks.eq("guestCount", j.guestCount, c.expect.guestCount);
    if (c.expect.warning) checks.ok(`a warning matches ${c.expect.warning}`, arr(j.warnings).some((w) => c.expect.warning?.test(str(obj(w).message)) === true), `warnings: ${JSON.stringify(j.warnings).slice(0, 300)}`);
  }
  if (c.expect.noRun && res.status === 200) checks.ok("validate reports valid:true", j.valid === true || j.ok === true, `body: ${res.text.slice(0, 200)}`);
  return { createdRunId };
}
