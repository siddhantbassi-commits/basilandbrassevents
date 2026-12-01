import { describe, expect, it } from "vitest";
import { makeReplyAddress, renderGuestEmail, type GuestEmailContext, type GuestEmailKind } from "@/lib/engine/api";
import type { EventDetails } from "@/lib/types";
import { makeGuest, makeRun } from "../engine/arbitraries";

const IST = 330 * 60_000;
const DETAILS: EventDetails = {
  startMs: Date.UTC(2026, 11, 12, 19, 30) - IST, durationMinutes: 180,
  venueName: "Taj Hall", venueAddress: "12 MG Road, Pune", dressCode: "Smart casual", notes: "Valet at the gate",
};
const guest = makeGuest(12, false, { name: "Neha Joshi" });
const ctxFor = (run = makeRun(), over: Partial<GuestEmailContext> = {}): GuestEmailContext => ({
  run, guest, seq: 1, replyTo: makeReplyAddress("basilbrass@gmail.com", run.shortCode, guest.idx), seats: 2, waitlistPosition: 2, ...over,
});
const ALL: GuestEmailKind[] = ["INITIAL", "REMINDER", "CLARIFY", "CONFIRMED", "WAITLISTED_NOTICE"];
const WITH: GuestEmailKind[] = ["INITIAL", "REMINDER", "CLARIFY", "CONFIRMED"];

describe("no details: nothing changes at all", () => {
  it.each(ALL)("%s is byte-identical with details absent, undefined, empty or only a duration", (kind) => {
    const base = renderGuestEmail(kind, ctxFor(makeRun()));
    for (const details of [undefined, {}, { durationMinutes: 90 }, { dateOnly: true }] as (EventDetails | undefined)[]) {
      expect(renderGuestEmail(kind, ctxFor(makeRun({ details })))).toEqual(base);
    }
    expect(base.text).not.toContain("When and where");
    expect(base.text).not.toContain("calendar");
    expect(base.html).not.toContain("When and where");
  });
});

describe("with details", () => {
  it.each(WITH)("%s gets the block in text and HTML, and the subject is unchanged", (kind) => {
    const plain = renderGuestEmail(kind, ctxFor());
    const e = renderGuestEmail(kind, ctxFor(makeRun({ details: DETAILS })));
    expect(e.subject).toBe(plain.subject);
    expect(e.text).toContain("When and where\nWhen: Saturday 12 December 2026, 7:30 pm IST\nWhere: Taj Hall, 12 MG Road, Pune\nDress code: Smart casual\nNote: Valet at the gate");
    expect(e.html).toContain("When and where");
    expect(e.html).toContain("Saturday 12 December 2026, 7:30 pm IST");
    expect(e.html).toContain("Taj Hall, 12 MG Road, Pune");
  });

  it.each(["INITIAL", "REMINDER", "CLARIFY"] as const)("%s: after the questions and the reply line, before the opt-out line", (kind) => {
    const e = renderGuestEmail(kind, ctxFor(makeRun({ details: DETAILS }), { rsvpUrl: "https://a.example/rsvp/x" }));
    const at = (s: string) => e.text.indexOf(s);
    expect(at("When and where")).toBeGreaterThan(at("just reply to this email"));
    expect(at("When and where")).toBeGreaterThan(at("Prefer a form?"));
    expect(at("When and where")).toBeLessThan(at("If you would rather not hear from us"));
    if (kind !== "CLARIFY") expect(at("When and where")).toBeGreaterThan(at("Does anyone coming have dietary requirements?"));
    expect(e.text).not.toContain("calendar invite");
  });

  it("CONFIRMED adds the block and 'Your calendar invite is attached.' when there is a date", () => {
    const e = renderGuestEmail("CONFIRMED", ctxFor(makeRun({ details: DETAILS })));
    expect(e.text).toContain("Your calendar invite is attached.");
    expect(e.html).toContain("Your calendar invite is attached.");
    expect(e.text.indexOf("When and where")).toBeLessThan(e.text.indexOf("Your calendar invite is attached."));
    expect(e.text.indexOf("Your calendar invite is attached.")).toBeLessThan(e.text.indexOf("Warm regards"));
  });

  it("CONFIRMED with a venue but no date shows the block and promises no invite", () => {
    const e = renderGuestEmail("CONFIRMED", ctxFor(makeRun({ details: { venueName: "Taj Hall" } })));
    expect(e.text).toContain("Where: Taj Hall");
    expect(e.text).not.toContain("When:");
    expect(e.text).not.toContain("calendar invite");
  });

  it("a date-only event shows no clock time", () => {
    const e = renderGuestEmail("INITIAL", ctxFor(makeRun({ details: { startMs: Date.UTC(2026, 11, 12) - IST, dateOnly: true } })));
    expect(e.text).toContain("When: Saturday 12 December 2026\n");
    expect(e.text).not.toContain("IST\nWhere");
    expect(e.text).not.toMatch(/12:00 am/);
  });

  it("WAITLISTED_NOTICE never gets details or an invite", () => {
    const plain = renderGuestEmail("WAITLISTED_NOTICE", ctxFor());
    expect(renderGuestEmail("WAITLISTED_NOTICE", ctxFor(makeRun({ details: DETAILS })))).toEqual(plain);
  });

  it("HTML is escaped and nothing new is linked or loaded", () => {
    const e = renderGuestEmail("INITIAL", ctxFor(makeRun({ details: { venueName: "<script>alert(1)</script>", venueAddress: "A & B \"quoted\" 'x'", notes: "<img src=x onerror=alert(1)>", startMs: DETAILS.startMs } })));
    expect(e.html).not.toMatch(/<script|<img/i);
    expect(e.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(e.html).toContain("A &amp; B &quot;quoted&quot; &#39;x&#39;");
    expect(e.html).not.toMatch(/<(a|img|script|link|iframe)\b/i);
  });

  it("hostile details cannot inject headers or extra lines, even if stored dirty (the renderer cleans again)", () => {
    const e = renderGuestEmail("CONFIRMED", ctxFor(makeRun({ details: { startMs: DETAILS.startMs, venueName: "Hall\r\nBcc: evil@example.com", dressCode: "x\ny", notes: "n\r\nSubject: hacked" } })));
    expect(e.subject).not.toMatch(/[\r\n]/);
    expect(e.text).not.toContain("\r");
    expect(e.text).toContain("Where: Hall Bcc: evil@example.com");
    expect(e.text.split("\n").filter((l) => /^(Bcc|Subject):/.test(l))).toEqual([]);
  });

  it("the other facts of the email are unchanged: the questions, the stop line, the limits wording", () => {
    for (const kind of ["INITIAL", "REMINDER"] as const) {
      const plain = renderGuestEmail(kind, ctxFor());
      const e = renderGuestEmail(kind, ctxFor(makeRun({ details: DETAILS })));
      expect(e.text.replace(/When and where\n(?:.*\n)+?\n/, "")).toBe(plain.text);
    }
  });
});
