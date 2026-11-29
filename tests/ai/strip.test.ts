import { describe, expect, it } from "vitest";
import { stripQuotedText } from "../../src/lib/ai/port";

describe("stripQuotedText", () => {
  it("keeps plain text unchanged", () => {
    expect(stripQuotedText("Yes, I'll be there!")).toBe("Yes, I'll be there!");
  });

  it("removes a Gmail 'On ... wrote:' block and the quoted lines under it", () => {
    const raw = "Yes, with my wife.\n\nOn Mon, Nov 30, 2026 at 10:15 AM Basil & Brass <rsvp@gmail.com> wrote:\n> Are you coming?\n> Bringing anyone?";
    expect(stripQuotedText(raw)).toBe("Yes, with my wife.");
  });

  it("handles an 'On ... wrote:' line wrapped over two lines", () => {
    const raw = "No thanks.\n\nOn Mon, Nov 30, 2026 at 10:15 AM Basil & Brass Events\n<rsvp+abc.1@gmail.com> wrote:\n> Are you coming? Yes!";
    expect(stripQuotedText(raw)).toBe("No thanks.");
  });

  it("removes Outlook original-message separators and header blocks", () => {
    const a = "Can't make it.\n\n-----Original Message-----\nFrom: A\nSent: Monday\nTo: B\nSubject: Hi\n\nAre you coming?";
    expect(stripQuotedText(a)).toBe("Can't make it.");
    const b = "Count me in.\n\nFrom: Basil & Brass <x@y.com>\nSent: Monday, 30 November 2026 10:15\nTo: Guest\nSubject: [EV-01] RSVP\n\nWill you come?";
    expect(stripQuotedText(b)).toBe("Count me in.");
    const c = "Yes.\n________________________________\nFrom: Basil <x@y.com>\nSent: Monday\nTo: me\nSubject: RSVP\n\nbody";
    expect(stripQuotedText(c)).toBe("Yes.");
  });

  it("removes Apple Mail style and device footers", () => {
    expect(stripQuotedText("Yes!\n\nSent from my iPhone\n\n> On Nov 30, 2026, at 10:15, X wrote:\n> hi")).toBe("Yes!");
    expect(stripQuotedText("Yes, coming.\nGet Outlook for iOS")).toBe("Yes, coming.");
    expect(stripQuotedText("Yes, coming.\nSent from my Galaxy")).toBe("Yes, coming.");
  });

  it("removes signatures after '-- ' and disclaimers", () => {
    const raw = "Yes, bringing my husband.\n\n-- \nPriya Sharma\nVP Sales\n\nCONFIDENTIALITY NOTICE: this email is confidential.";
    expect(stripQuotedText(raw)).toBe("Yes, bringing my husband.");
    const d = "Count me in.\n\nThis email and any attachments are confidential and intended only for the addressee.";
    expect(stripQuotedText(d)).toBe("Count me in.");
  });

  it("drops '>' quoted lines while keeping inline answers", () => {
    const raw = "> Are you coming?\nYes\n> Bringing anyone?\nJust me";
    expect(stripQuotedText(raw)).toBe("Yes\nJust me");
  });

  it("takes the reply below the quote when the guest bottom-posted", () => {
    const raw = "On Mon, Nov 30, 2026 at 10:15 AM Basil <rsvp@gmail.com> wrote:\n> Are you coming?\n\nYes, with +1.\n\nSent from my iPhone";
    expect(stripQuotedText(raw)).toBe("Yes, with +1.");
  });

  it("caps at 4000 characters", () => {
    expect(stripQuotedText("a".repeat(9000)).length).toBe(4000);
  });

  it("returns the trimmed original when stripping would leave nothing", () => {
    expect(stripQuotedText("  Sent from my iPhone  ")).toBe("Sent from my iPhone");
    expect(stripQuotedText("> only a quote")).toBe("> only a quote");
  });

  it("handles empty and non-string input", () => {
    expect(stripQuotedText("")).toBe("");
    expect(stripQuotedText("   \n  ")).toBe("");
    expect(stripQuotedText(undefined as unknown as string)).toBe("");
  });

  it("normalises CRLF line endings", () => {
    expect(stripQuotedText("Yes\r\n\r\nOn Mon, X wrote:\r\n> hi")).toBe("Yes");
  });
});
