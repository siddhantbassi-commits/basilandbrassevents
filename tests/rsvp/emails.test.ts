import { describe, expect, it } from "vitest";
import { makeReplyAddress, renderGuestEmail, type GuestEmailContext, type GuestEmailKind } from "@/lib/engine/api";
import { makeGuest, makeRun } from "../engine/arbitraries";

const run = makeRun({ eventName: "Annual Client Dinner" });
const guest = makeGuest(12, false, { name: "Neha Joshi" });
const URL_ = "https://basilandbrassevents.vercel.app/rsvp/abc123.DEF456_-ghi789";
const ctx = (over: Partial<GuestEmailContext> = {}): GuestEmailContext => ({ run, guest, seq: 1, replyTo: makeReplyAddress("basilbrass@gmail.com", run.shortCode, guest.idx), ...over });
const WITH_LINK: GuestEmailKind[] = ["INITIAL", "REMINDER", "CLARIFY"];
const WITHOUT: GuestEmailKind[] = ["CONFIRMED", "WAITLISTED_NOTICE"];

describe("the RSVP link line", () => {
  it.each(WITH_LINK)("%s: one quiet line in text and HTML, after 'just reply', never in the subject", (kind) => {
    const e = renderGuestEmail(kind, ctx({ rsvpUrl: URL_, seats: 1 }));
    expect(e.text).toContain(`Prefer a form? Answer in under a minute: ${URL_}`);
    expect(e.text.match(/Prefer a form\?/g)).toHaveLength(1);
    expect(e.text.indexOf("just reply to this email")).toBeGreaterThan(-1);
    expect(e.text.indexOf("just reply to this email")).toBeLessThan(e.text.indexOf("Prefer a form?"));
    expect(e.html).toContain(`<a href="${URL_}"`);
    expect(e.html.match(/href=/g)).toHaveLength(1);
    expect(e.subject).not.toContain("rsvp");
    expect(e.subject).not.toContain(URL_);
    expect(e.subject.startsWith("[EV-01] ")).toBe(true);
  });

  it.each(WITH_LINK)("%s: without a link the email is exactly what it was before", (kind) => {
    const plain = renderGuestEmail(kind, ctx());
    const undef = renderGuestEmail(kind, ctx({ rsvpUrl: undefined }));
    expect(undef).toEqual(plain);
    expect(plain.text).not.toContain("Prefer a form");
    expect(plain.html).not.toMatch(/href=/i);
  });

  it.each(WITHOUT)("%s never carries a link, even if one is passed", (kind) => {
    const e = renderGuestEmail(kind, ctx({ rsvpUrl: URL_, seats: 2, waitlistPosition: 2 }));
    expect(e.text).not.toContain("rsvp");
    expect(e.html).not.toContain("rsvp");
  });

  it("only a plain http(s) URL is ever rendered, and it is escaped", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,<b>x</b>", "ftp://x.y/z", "//evil.example/x", "https://a.b/\"><script>alert(1)</script>", "https://a.b/x y", `https://a.b/${"x".repeat(700)}`, "", "   "]) {
      const e = renderGuestEmail("INITIAL", ctx({ rsvpUrl: bad }));
      expect(e.text, bad).not.toContain("Prefer a form");
      expect(e.html, bad).not.toMatch(/href=|<script/i);
    }
    const amp = renderGuestEmail("INITIAL", ctx({ rsvpUrl: "https://a.b/rsvp/x?a=1&b=2" }));
    expect(amp.html).toContain('href="https://a.b/rsvp/x?a=1&amp;b=2"');
  });
});
