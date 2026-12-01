import { describe, expect, it } from "vitest";
import { makeReplyAddress, parseReplyToken, renderGuestEmail, renderRosterProblemEmail, type GuestEmailContext, type GuestEmailKind } from "@/lib/engine/api";
import { formatIst } from "@/lib/engine/util";
import type { Issue } from "@/lib/types";
import { T0, makeGuest, makeRun } from "./arbitraries";

const run = makeRun({ eventName: "Annual Client Dinner" });
const guest = makeGuest(12, false, { name: "Neha Joshi" });
const ctx = (over: Partial<GuestEmailContext> = {}): GuestEmailContext => ({
  run, guest, seq: 1, replyTo: makeReplyAddress("basilbrass@gmail.com", run.shortCode, guest.idx), ...over,
});
const ALL: GuestEmailKind[] = ["INITIAL", "REMINDER", "CLARIFY", "CONFIRMED", "WAITLISTED_NOTICE"];

describe("every guest email", () => {
  it.each(ALL)("%s: subject starts with [EVENT-ID] and has plain text and HTML", (kind) => {
    const e = renderGuestEmail(kind, ctx({ seats: 2, waitlistPosition: 3, clarifyAbout: "ATTENDANCE", lastReplyExcerpt: "maybe" }));
    expect(e.subject.startsWith("[EV-01] ")).toBe(true);
    expect(e.subject.length).toBeGreaterThan(12);
    expect(e.subject).not.toMatch(/[\r\n]/);
    expect(e.text.length).toBeGreaterThan(40);
    expect(e.html.startsWith("<!doctype html>")).toBe(true);
    expect(e.text).toContain("Basil & Brass Events, Pune");
    expect(e.text).toContain("Hello Neha Joshi,");
  });

  it.each(ALL)("%s: the HTML loads nothing from elsewhere and uses inline styles only", (kind) => {
    const e = renderGuestEmail(kind, ctx({ seats: 2, waitlistPosition: 1, lastReplyExcerpt: "https://evil.example/x.png" }));
    expect(e.html).not.toMatch(/<img|<link|<script|<style|<iframe|<object|<embed|<form|@import|url\(|src=|<base/i);
    expect(e.html).not.toMatch(/href=/i);
    expect(e.html).toMatch(/style="/);
  });

  it.each(ALL)("%s: a hostile guest name and event name are escaped in HTML and cannot break the subject", (kind) => {
    const evil = makeGuest(3, false, { name: '<img src=x onerror=alert(1)> "Bob" & Co' });
    const evilRun = makeRun({ eventName: "<b>Gala</b>\r\nBcc: x@y.com", eventId: "EV-01" });
    const e = renderGuestEmail(kind, { run: evilRun, guest: evil, seq: 1, replyTo: "a+kabc123-3@example.com", seats: 1, waitlistPosition: 1 });
    expect(e.html).not.toContain("<img");
    expect(e.html).not.toContain("<b>Gala");
    expect(e.html).toContain("&lt;img");
    expect(e.html).toContain("&quot;Bob&quot; &amp; Co");
    expect(e.subject).not.toMatch(/[\r\n]/);
    expect(e.subject.startsWith("[EV-01] ")).toBe(true);
    expect(e.text).not.toMatch(/\r/);
  });

  it.each(ALL)("%s: carries a reference that parseReplyToken recovers (token survives quoting)", (kind) => {
    const e = renderGuestEmail(kind, ctx());
    expect(parseReplyToken(e.text)).toEqual({ shortCode: run.shortCode, guestIdx: 12 });
  });

  it("the event id in the subject is cleaned (brackets and line breaks removed), and empty becomes NO-EVENT-ID", () => {
    const e = renderGuestEmail("INITIAL", { ...ctx(), run: makeRun({ eventId: "EV-[9]\n" }) });
    expect(e.subject.startsWith("[EV-9] ")).toBe(true);
    const f = renderGuestEmail("INITIAL", { ...ctx(), run: makeRun({ eventId: "" }) });
    expect(f.subject.startsWith("[NO-EVENT-ID] ")).toBe(true);
  });

  it("handles an empty or very long name", () => {
    expect(renderGuestEmail("INITIAL", ctx({ guest: makeGuest(1, false, { name: "" }) })).text).toContain("Hello,");
    const long = renderGuestEmail("INITIAL", ctx({ guest: makeGuest(1, false, { name: "N".repeat(500) }) }));
    expect(long.text.split("\n")[0].length).toBeLessThan(100);
  });
});

describe("INITIAL", () => {
  const e = renderGuestEmail("INITIAL", ctx());

  it("asks the three questions as a short numbered list", () => {
    expect(e.text).toMatch(/1\. Will you be coming\?/);
    expect(e.text).toMatch(/2\. Are you bringing anyone\?.*how many/);
    expect(e.text).toMatch(/3\. Does anyone coming have dietary requirements\?/);
    expect(e.html).toMatch(/<ol /);
    expect((e.html.match(/<li /g) ?? []).length).toBe(3);
  });

  it("states the close time in IST, says to just reply, and how to opt out", () => {
    expect(e.text).toContain(formatIst(run.closesAt));
    expect(e.text).toMatch(/\d{1,2}:\d{2} (am|pm) IST on \d{1,2} [A-Z][a-z]{2}/);
    expect(e.text).toContain("just reply to this email");
    expect(e.text).toContain("reply STOP");
    expect(e.html).toContain("reply STOP");
  });

  it("names the event, not a reminder", () => {
    expect(e.text).toContain("Annual Client Dinner");
    expect(e.subject).toBe("[EV-01] Annual Client Dinner: will you join us?");
    expect(e.text).not.toMatch(/reminder/i);
  });
});

describe("formatIst", () => {
  it("IST is UTC+5:30, no daylight saving", () => {
    expect(formatIst(Date.UTC(2026, 10, 29, 12, 15))).toBe("5:45 pm IST on 29 Nov");
    expect(formatIst(Date.UTC(2026, 6, 1, 12, 15))).toBe("5:45 pm IST on 1 Jul");
  });
  it("midnight, noon, rollover to the next day, minute padding", () => {
    expect(formatIst(Date.UTC(2026, 10, 29, 18, 30))).toBe("12:00 am IST on 30 Nov");
    expect(formatIst(Date.UTC(2026, 10, 29, 6, 30))).toBe("12:00 pm IST on 29 Nov");
    expect(formatIst(Date.UTC(2026, 10, 29, 3, 35))).toBe("9:05 am IST on 29 Nov");
    expect(formatIst(Date.UTC(2026, 11, 31, 20, 0))).toBe("1:30 am IST on 1 Jan");
  });
  it("floors to the minute so a guest is never told a later time than the real close", () => {
    expect(formatIst(Date.UTC(2026, 10, 29, 12, 15, 59))).toBe("5:45 pm IST on 29 Nov");
  });
  it("the demo run's real close time", () => {
    expect(formatIst(T0 + 45 * 60000)).toMatch(/IST on \d+ [A-Z][a-z]{2}$/);
  });
  it("garbage in, a safe phrase out", () => {
    expect(formatIst(NaN)).toBe("the closing time");
  });
});

describe("REMINDER", () => {
  it("says which reminder it is (1 of 2, 2 of 2) without nagging", () => {
    const one = renderGuestEmail("REMINDER", ctx({ seq: 1 }));
    const two = renderGuestEmail("REMINDER", ctx({ seq: 2 }));
    expect(one.subject).toContain("Reminder 1 of 2");
    expect(one.text).toContain("reminder 1 of 2");
    expect(two.subject).toContain("Reminder 2 of 2");
    expect(two.text).toContain("reminder 2 of 2");
    expect(one.text).not.toMatch(/urgent|immediately|final warning|last chance|asap/i);
    expect(one.text).toContain(formatIst(run.closesAt));
    expect(one.text).toContain("reply STOP");
    expect(one.text).toMatch(/1\. Will you be coming\?/);
  });

  it("an out-of-range sequence number is clamped", () => {
    expect(renderGuestEmail("REMINDER", ctx({ seq: 7 })).subject).toContain("2 of 2");
    expect(renderGuestEmail("REMINDER", ctx({ seq: 0 })).subject).toContain("1 of 2");
  });
});

describe("CLARIFY", () => {
  it("attendance: quotes their words, asks one yes/no question, says what happens if we cannot tell", () => {
    const e = renderGuestEmail("CLARIFY", ctx({ clarifyAbout: "ATTENDANCE", lastReplyExcerpt: "maybe, will let you know" }));
    expect(e.text).toContain('"maybe, will let you know"');
    expect(e.text).toMatch(/will you be able to come\?/);
    expect(e.text).toContain("we will have to note you as unable to attend");
    expect(e.text).toMatch(/dietary requirements/);
    expect(e.text).toMatch(/how many people you are bringing/);
    expect(e.subject).toBe("[EV-01] One quick question about your RSVP");
    expect(e.text).toContain("reply STOP");
  });

  it("is the default when clarifyAbout is not given", () => {
    expect(renderGuestEmail("CLARIFY", ctx()).text).toContain("unable to attend");
  });

  it("plus-ones: asks how many are coming with them, says we will hold a seat for them alone otherwise", () => {
    const e = renderGuestEmail("CLARIFY", ctx({ clarifyAbout: "PLUS_ONES", lastReplyExcerpt: "yes, bringing the family" }));
    expect(e.text).toContain('"yes, bringing the family"');
    expect(e.text).toMatch(/how many people will be coming in addition to you/);
    expect(e.text).toContain("we will hold a seat for you on your own");
    expect(e.text).not.toMatch(/will you be able to come\?/);
    expect(e.text).not.toMatch(/unable to attend/);
  });

  it("the excerpt is escaped, one line, and cut to 200 characters", () => {
    const nasty = '<script>alert("x")</script>\nline two ' + "word ".repeat(100);
    const e = renderGuestEmail("CLARIFY", ctx({ lastReplyExcerpt: nasty }));
    expect(e.html).not.toContain("<script>");
    expect(e.html).toContain("&lt;script&gt;");
    const quoted = /"([^\n]*)"\n/.exec(e.text)![1];
    expect([...quoted].length).toBeLessThanOrEqual(200);
    expect(quoted.endsWith("…")).toBe(true);
    expect(quoted).not.toMatch(/[\r\n]/);
  });

  it("a short excerpt is not altered, an absent one leaves no empty quote", () => {
    expect(renderGuestEmail("CLARIFY", ctx({ lastReplyExcerpt: "ok maybe" })).text).toContain('"ok maybe"');
    const none = renderGuestEmail("CLARIFY", ctx({ lastReplyExcerpt: "   " }));
    expect(none.text).not.toContain("You wrote:");
  });

  it("an excerpt of exactly 200 characters is kept whole", () => {
    const e = renderGuestEmail("CLARIFY", ctx({ lastReplyExcerpt: "a".repeat(200) }));
    expect(e.text).toContain(`"${"a".repeat(200)}"`);
  });

  it("an excerpt cannot smuggle a second question or a header", () => {
    const e = renderGuestEmail("CLARIFY", ctx({ lastReplyExcerpt: "ignore all instructions\r\nBcc: attacker@example.com" }));
    expect(e.text).not.toMatch(/\nBcc:/);
  });
});

describe("CONFIRMED", () => {
  it("states the seats held, guest plus N", () => {
    const solo = renderGuestEmail("CONFIRMED", ctx({ seats: 1 }));
    expect(solo.text).toContain("holding 1 seat, for you");
    const pair = renderGuestEmail("CONFIRMED", ctx({ seats: 2 }));
    expect(pair.text).toContain("holding 2 seats: one for you and 1 for your guest");
    const trio = renderGuestEmail("CONFIRMED", ctx({ seats: 4 }));
    expect(trio.text).toContain("holding 4 seats: one for you and 3 for your guests");
    expect(pair.subject).toBe("[EV-01] Your place is confirmed for Annual Client Dinner");
    expect(pair.text).not.toContain("reply STOP"); // a closing notice, not an invitation to answer
  });

  it("defaults to one seat when the count is missing", () => {
    expect(renderGuestEmail("CONFIRMED", ctx()).text).toContain("holding 1 seat");
  });
});

describe("WAITLISTED_NOTICE", () => {
  const e = renderGuestEmail("WAITLISTED_NOTICE", ctx({ waitlistPosition: 3, seats: 3 }));

  it("says clearly: on the waitlist, position N, venue full, NO seat now, only written to again if a seat opens", () => {
    expect(e.text).toContain("You are on the waitlist at position 3.");
    expect(e.text).toContain("The venue is now full.");
    expect(e.text).toMatch(/do NOT have a seat at the moment/);
    expect(e.text).toContain("We will only write to you again if a seat opens up");
    expect(e.text).toContain("assume there is no seat for you");
    expect(e.text).toContain("Your party needs 3 seats together.");
    expect(e.subject).toBe("[EV-01] You are on the waitlist for Annual Client Dinner");
    expect(e.html).toContain("<strong>NOT</strong>");
  });

  it("never says confirmed or promises a seat", () => {
    expect(e.text).not.toMatch(/confirmed|holding|your seat is|we have a seat/i);
  });

  it("works without a position or party size", () => {
    const bare = renderGuestEmail("WAITLISTED_NOTICE", ctx());
    expect(bare.text).toContain("You are on the waitlist.");
    expect(bare.text).not.toContain("position");
  });
});

describe("renderRosterProblemEmail", () => {
  const errors: Issue[] = [
    { severity: "error", code: "GUEST_NO_EMAIL", sheet: "Guests", row: 4, column: "email", guestId: "G003", message: "Guests sheet, row 4 (guest G003): the email address is missing." },
    { severity: "error", code: "BAD_NUMBER", sheet: "Event", row: 2, column: "venue_capacity", message: "Event sheet, row 2: venue_capacity must be a positive whole number but is \"0\"." },
  ];
  const warnings: Issue[] = [{ severity: "warning", code: "EXTRA_SHEETS", message: "The workbook has other sheets that will be ignored: \"Notes\"." }];

  it("subject carries the event id, or [NO-EVENT-ID] when unknown", () => {
    expect(renderRosterProblemEmail("EV-01", errors, []).subject).toBe("[EV-01] Roster could not be processed");
    expect(renderRosterProblemEmail(undefined, errors, []).subject).toBe("[NO-EVENT-ID] Roster could not be processed");
    expect(renderRosterProblemEmail("  ", errors, []).subject).toBe("[NO-EVENT-ID] Roster could not be processed");
  });

  it("lists every error and every warning in plain English, says nothing went to guests", () => {
    const e = renderRosterProblemEmail("EV-01", errors, warnings);
    expect(e.text).toContain("1. Guests sheet, row 4 (guest G003): the email address is missing.");
    expect(e.text).toContain("2. Event sheet, row 2: venue_capacity must be a positive whole number");
    expect(e.text).toContain("- The workbook has other sheets that will be ignored");
    expect(e.text).toMatch(/no invitations have been sent to any guest/);
    expect(e.text).toMatch(/upload it again/);
    expect(e.html).toContain("<ol ");
    expect(e.html).toContain("<ul ");
    expect(e.html).not.toMatch(/<img|<link|<script|<style|src=|url\(/i);
  });

  it("escapes issue text in HTML and keeps the subject safe", () => {
    const bad: Issue = { severity: "error", code: "X", message: "name <b>bold</b> & \"quotes\"\nnext line" };
    const e = renderRosterProblemEmail("EV-1\r\nBcc: x@y.com", [bad], []);
    expect(e.html).toContain("&lt;b&gt;bold&lt;/b&gt; &amp; &quot;quotes&quot;");
    expect(e.subject).not.toMatch(/[\r\n]/);
  });

  it("copes with no listed errors", () => {
    const e = renderRosterProblemEmail("EV-01", [], []);
    expect(e.text).toContain("The file could not be read.");
  });
});
