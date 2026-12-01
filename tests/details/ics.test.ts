import { describe, expect, it } from "vitest";
import { ICS_ATTACHMENT_LINE, buildIcs, calendarUid, escapeIcsText, foldIcsLine } from "@/lib/engine/ics";
import type { EventDetails } from "@/lib/types";

const IST = 330 * 60_000;
const START = Date.UTC(2026, 11, 12, 19, 30) - IST;
const NOW = Date.UTC(2026, 10, 30, 6, 0, 0);

// ---------------------------------------------------------------- a small, strict RFC 5545 reader

interface Prop { name: string; params: Record<string, string>; value: string }
interface Comp { name: string; props: Prop[]; children: Comp[] }

function unescapeText(v: string): string {
  let out = "";
  for (let i = 0; i < v.length; i++) {
    const c = v[i]!;
    if (c === "\\") {
      const n = v[++i];
      if (n === "n" || n === "N") out += "\n";
      else if (n === "\\" || n === ";" || n === ",") out += n;
      else throw new Error(`bad escape \\${n}`);
    } else if (c === "," || c === ";") throw new Error(`unescaped ${c} in TEXT`);
    else out += c;
  }
  return out;
}

function parseIcs(text: string): Comp {
  expect(text.endsWith("\r\n")).toBe(true);
  expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/); // every line break is CRLF
  const physical = text.slice(0, -2).split("\r\n");
  const enc = new TextEncoder();
  for (const l of physical) expect(enc.encode(l).length, `line too long: ${l}`).toBeLessThanOrEqual(75);
  const logical: string[] = [];
  for (const l of physical) {
    if (l.startsWith(" ") || l.startsWith("\t")) {
      expect(logical.length).toBeGreaterThan(0);
      logical[logical.length - 1] += l.slice(1);
    } else logical.push(l);
  }
  const root: Comp = { name: "ROOT", props: [], children: [] };
  const stack: Comp[] = [root];
  for (const l of logical) {
    // eslint-disable-next-line no-control-regex
    expect(l, "control character in a content line").not.toMatch(/[\u0000-\u0008\u000a-\u001f\u007f]/);
    const m = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=[^:;]*)*):(.*)$/.exec(l);
    if (!m) throw new Error(`not a content line: ${l}`);
    const name = m[1]!.toUpperCase();
    const value = m[3]!;
    if (name === "BEGIN") {
      const c: Comp = { name: value, props: [], children: [] };
      stack[stack.length - 1]!.children.push(c);
      stack.push(c);
    } else if (name === "END") {
      const top = stack.pop()!;
      expect(top.name).toBe(value);
    } else {
      const params: Record<string, string> = {};
      for (const p of (m[2] ?? "").split(";").filter(Boolean)) params[p.split("=")[0]!.toUpperCase()] = p.split("=")[1]!;
      stack[stack.length - 1]!.props.push({ name, params, value });
    }
  }
  expect(stack).toHaveLength(1);
  expect(root.children).toHaveLength(1);
  return root.children[0]!;
}

const one = (c: Comp, name: string): Prop => {
  const hits = c.props.filter((p) => p.name === name);
  expect(hits.length, `${name} appears ${hits.length} times`).toBe(1);
  return hits[0]!;
};

const build = (details: EventDetails, over: Partial<Parameters<typeof buildIcs>[0]> = {}) =>
  buildIcs({ uid: calendarUid("abc123", "G001"), eventName: "Annual Client Dinner", details, sequence: 0, now: NOW, ...over });

describe("buildIcs: a timed event", () => {
  const ics = build({ startMs: START, durationMinutes: 150, venueName: "Taj Hall", venueAddress: "12 MG Road, Pune", dressCode: "Smart casual", notes: "Valet at the gate" }, { hostEmail: "host@acme-corp.in" });
  const cal = parseIcs(ics);

  it("is a well formed VCALENDAR with CRLF endings", () => {
    expect(cal.name).toBe("VCALENDAR");
    expect(one(cal, "VERSION").value).toBe("2.0");
    expect(one(cal, "PRODID").value).toBeTruthy();
    expect(one(cal, "METHOD").value).toBe("PUBLISH");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  });

  it("has a VTIMEZONE for Asia/Kolkata and a VEVENT using it", () => {
    const tz = cal.children.find((c) => c.name === "VTIMEZONE")!;
    expect(one(tz, "TZID").value).toBe("Asia/Kolkata");
    const std = tz.children.find((c) => c.name === "STANDARD")!;
    expect(one(std, "TZOFFSETFROM").value).toBe("+0530");
    expect(one(std, "TZOFFSETTO").value).toBe("+0530");
    const ev = cal.children.find((c) => c.name === "VEVENT")!;
    expect(one(ev, "DTSTART").params.TZID).toBe("Asia/Kolkata");
    expect(one(ev, "DTSTART").value).toBe("20261212T193000");
    expect(one(ev, "DTEND").params.TZID).toBe("Asia/Kolkata");
    expect(one(ev, "DTEND").value).toBe("20261212T220000"); // 150 minutes later
  });

  it("DTSTAMP is the injected clock, in UTC; SEQUENCE, STATUS, UID are present", () => {
    const ev = cal.children.find((c) => c.name === "VEVENT")!;
    expect(one(ev, "DTSTAMP").value).toBe("20261130T060000Z");
    expect(one(ev, "SEQUENCE").value).toBe("0");
    expect(one(ev, "STATUS").value).toBe("CONFIRMED");
    expect(one(ev, "UID").value).toBe("abc123-G001@basilandbrassevents");
  });

  it("carries summary, location and a description with the dress code and notes", () => {
    const ev = cal.children.find((c) => c.name === "VEVENT")!;
    expect(unescapeText(one(ev, "SUMMARY").value)).toBe("Annual Client Dinner");
    expect(unescapeText(one(ev, "LOCATION").value)).toBe("Taj Hall, 12 MG Road, Pune");
    expect(unescapeText(one(ev, "DESCRIPTION").value)).toBe("Valet at the gate\nDress code: Smart casual");
  });

  it("never exposes the host's address, and has no ORGANIZER or ATTENDEE", () => {
    expect(ics).not.toContain("host@acme-corp.in");
    expect(ics).not.toMatch(/ORGANIZER|ATTENDEE|mailto:/i);
  });

  it("the same input gives the same bytes", () => {
    expect(build({ startMs: START })).toBe(build({ startMs: START }));
  });

  it("the default duration is three hours; SEQUENCE follows the argument", () => {
    const c = parseIcs(build({ startMs: START }, { sequence: 3 }));
    const ev = c.children.find((x) => x.name === "VEVENT")!;
    expect(one(ev, "DTEND").value).toBe("20261212T223000");
    expect(one(ev, "SEQUENCE").value).toBe("3");
    expect(ev.props.find((p) => p.name === "LOCATION")).toBeUndefined();
    expect(ev.props.find((p) => p.name === "DESCRIPTION")).toBeUndefined();
  });

  it("a duration that crosses midnight rolls the date", () => {
    const c = parseIcs(build({ startMs: START, durationMinutes: 480 }));
    expect(one(c.children.find((x) => x.name === "VEVENT")!, "DTEND").value).toBe("20261213T033000");
  });
});

describe("buildIcs: a date-only event", () => {
  it("is all-day VALUE=DATE with an exclusive end the next day, and no VTIMEZONE", () => {
    const start = Date.UTC(2026, 11, 12) - IST;
    const c = parseIcs(build({ startMs: start, dateOnly: true, venueName: "Hall" }));
    expect(c.children.some((x) => x.name === "VTIMEZONE")).toBe(false);
    const ev = c.children.find((x) => x.name === "VEVENT")!;
    expect(one(ev, "DTSTART").params.VALUE).toBe("DATE");
    expect(one(ev, "DTSTART").value).toBe("20261212");
    expect(one(ev, "DTEND").params.VALUE).toBe("DATE");
    expect(one(ev, "DTEND").value).toBe("20261213");
    expect(one(ev, "DTSTART").params.TZID).toBeUndefined();
  });

  it("a multi-day duration spans whole days", () => {
    const c = parseIcs(build({ startMs: Date.UTC(2026, 11, 12) - IST, dateOnly: true, durationMinutes: 1440 }));
    expect(one(c.children.find((x) => x.name === "VEVENT")!, "DTEND").value).toBe("20261213");
  });
});

describe("buildIcs: refuses what it cannot make", () => {
  it("needs a start", () => {
    expect(() => build({ venueName: "Hall" })).toThrow();
  });
});

describe("TEXT escaping", () => {
  it("escapes backslash, semicolon, comma and newline, and round-trips", () => {
    const nasty = "a, b; c \\ d\ne";
    const esc = escapeIcsText(nasty);
    expect(esc).toBe("a\\, b\\; c \\\\ d\\ne");
    expect(unescapeText(esc)).toBe("a, b; c \\ d\ne");
    expect(escapeIcsText("x\r\ny\rz")).toBe("x\\ny\\nz");
    expect(escapeIcsText("a\u0007b\tc")).toBe("a b c");
  });

  it("round-trips commas, semicolons and backslashes through a whole file", () => {
    const c = parseIcs(build({ startMs: START, venueName: "Hall; Wing, East", venueAddress: "C:\\path, 1", notes: "Bring ID; bring, joy" }));
    const ev = c.children.find((x) => x.name === "VEVENT")!;
    expect(unescapeText(one(ev, "LOCATION").value)).toBe("Hall; Wing, East, C:\\path, 1");
    expect(unescapeText(one(ev, "DESCRIPTION").value)).toBe("Bring ID; bring, joy");
  });
});

describe("line folding", () => {
  it("folds long lines at 75 octets and unfolds back to the original", () => {
    const line = "DESCRIPTION:" + "word ".repeat(80);
    const folded = foldIcsLine(line);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(3);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    for (const p of parts.slice(1)) expect(p.startsWith(" ")).toBe(true);
    expect(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join("")).toBe(line);
  });

  it("never splits a multi-byte character (accents, Devanagari, emoji)", () => {
    const text = "SUMMARY:" + "नमस्ते मेहमान 🎉 café ".repeat(12);
    const folded = foldIcsLine(text);
    for (const p of folded.split("\r\n")) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    const back = folded.split("\r\n").map((p, i) => (i === 0 ? p : p.slice(1))).join("");
    expect(back).toBe(text);
    expect(back).not.toContain("�");
  });

  it("short lines are untouched, an exactly-75-octet line is not folded", () => {
    expect(foldIcsLine("A:b")).toBe("A:b");
    const l = "X:" + "a".repeat(73);
    expect(foldIcsLine(l)).toBe(l);
    expect(foldIcsLine(l + "a").split("\r\n")).toHaveLength(2);
  });

  it("a whole file with long fields still parses strictly", () => {
    const c = parseIcs(build({ startMs: START, venueName: "V".repeat(120), venueAddress: "é".repeat(120), notes: "n ".repeat(250), dressCode: "d".repeat(80) }, { eventName: "E".repeat(200) }));
    const ev = c.children.find((x) => x.name === "VEVENT")!;
    expect(unescapeText(one(ev, "SUMMARY").value)).toHaveLength(200);
  });
});

describe("injection safety", () => {
  const evil = "x\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nATTENDEE:mailto:evil@example.com\r\nORGANIZER:mailto:evil@example.com\r\nX-EVIL:1\rUID:hijack\n";
  const fields: (keyof EventDetails)[] = ["venueName", "venueAddress", "dressCode", "notes"];

  it.each(fields)("CRLF in %s cannot add or close a property", (field) => {
    const ics = build({ startMs: START, venueName: "ok", [field]: evil });
    const cal = parseIcs(ics);
    const evs = cal.children.filter((c) => c.name === "VEVENT");
    expect(evs).toHaveLength(1);
    const names = evs[0]!.props.map((p) => p.name);
    for (const bad of ["ATTENDEE", "ORGANIZER", "X-EVIL"]) expect(names).not.toContain(bad);
    expect(evs[0]!.props.filter((p) => p.name === "UID")).toHaveLength(1);
    expect(one(evs[0]!, "UID").value).toBe("abc123-G001@basilandbrassevents");
    expect(ics.split("\r\n").filter((l) => /^(ATTENDEE|ORGANIZER|X-EVIL)/i.test(l))).toEqual([]);
  });

  it("CRLF in the event name cannot add a property either", () => {
    const ics = build({ startMs: START }, { eventName: evil });
    const ev = parseIcs(ics).children.find((c) => c.name === "VEVENT")!;
    expect(ev.props.map((p) => p.name)).not.toContain("ATTENDEE");
    expect(ics.match(/^SUMMARY/gm)).toHaveLength(1);
  });

  it("CRLF in the UID is neutralised too", () => {
    const ics = build({ startMs: START }, { uid: "a\r\nATTENDEE:mailto:evil@example.com" });
    expect(ics).not.toMatch(/^ATTENDEE/m);
    parseIcs(ics);
  });

  it("calendarUid is stable, safe and injective", () => {
    expect(calendarUid("abc123", "G001")).toBe(calendarUid("abc123", "G001"));
    const a = calendarUid("abc123", "G 1");
    const b = calendarUid("abc123", "G_1");
    expect(a).not.toBe(b);
    expect(calendarUid("abc123", "G1;\r\n,x")).toMatch(/^[A-Za-z0-9%._-]+@basilandbrassevents$/);
  });

  it("the attachment line marker is a fixed visible string", () => {
    expect(ICS_ATTACHMENT_LINE).toBe("[attachment: invite.ics]");
  });
});
