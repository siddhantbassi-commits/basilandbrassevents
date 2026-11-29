import { describe, expect, it } from "vitest";
import { detectAutoReply } from "../../src/lib/ai/port";

describe("detectAutoReply: auto replies", () => {
  it("reads Auto-Submitted unless it is 'no'", () => {
    expect(detectAutoReply({ headers: { "Auto-Submitted": "auto-replied" } })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ headers: { "auto-submitted": "auto-generated" } })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ headers: { "Auto-Submitted": "no" }, subject: "Re: RSVP", body: "Yes!" })).toBeNull();
  });
  it("reads X-Autoreply and Precedence", () => {
    expect(detectAutoReply({ headers: { "X-Autoreply": "yes" } })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ headers: { Precedence: "bulk" } })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ headers: { Precedence: "auto_reply" } })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ headers: { Precedence: "junk" } })).toBe("AUTO_REPLY");
  });
  it("reads automatic-reply and out-of-office subjects", () => {
    expect(detectAutoReply({ subject: "Automatic reply: [EV-01] Are you coming?" })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ subject: "Out of Office: RSVP" })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ subject: "Re: Out of office" })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ subject: "Autoreply: hi" })).toBe("AUTO_REPLY");
  });
  it("reads out-of-office bodies", () => {
    expect(detectAutoReply({ subject: "Re: RSVP", body: "I am out of the office until Monday 7th with limited access to email. I will respond on my return." })).toBe("AUTO_REPLY");
    expect(detectAutoReply({ body: "This is an automatic reply. Thank you for your message." })).toBe("AUTO_REPLY");
  });
  it("does not drop a person who writes about being away but answers the invite", () => {
    expect(detectAutoReply({ subject: "Re: RSVP", body: "I am out of office that week so I can't make it, sorry." })).toBeNull();
    expect(detectAutoReply({ subject: "Re: [EV-01] RSVP", body: "Yes, I'll be there!" })).toBeNull();
  });
});

describe("detectAutoReply: bounces", () => {
  it("recognises mailer-daemon and postmaster senders", () => {
    expect(detectAutoReply({ headers: { From: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>" } })).toBe("BOUNCE");
    expect(detectAutoReply({ headers: { from: "postmaster@example.org" }, subject: "x" })).toBe("BOUNCE");
    expect(detectAutoReply({ headers: { "Return-Path": "<>", From: "MAILER-DAEMON@mx.example.com" } })).toBe("BOUNCE");
  });
  it("recognises bounce subjects", () => {
    expect(detectAutoReply({ subject: "Undelivered Mail Returned to Sender" })).toBe("BOUNCE");
    expect(detectAutoReply({ subject: "Delivery Status Notification (Failure)" })).toBe("BOUNCE");
    expect(detectAutoReply({ subject: "Mail delivery failed: returning message to sender" })).toBe("BOUNCE");
  });
  it("recognises bounce bodies", () => {
    expect(detectAutoReply({ subject: "Notice", body: "550 5.1.1 The email account that you tried to reach does not exist." })).toBe("BOUNCE");
    expect(detectAutoReply({ subject: "Notice", body: "Your message could not be sent. Address not found." })).toBe("BOUNCE");
  });
  it("a bounce wins over its own Auto-Submitted header, a delay notice is only an auto reply", () => {
    expect(detectAutoReply({ headers: { "Auto-Submitted": "auto-replied", From: "mailer-daemon@x.com" }, subject: "Delivery Status Notification (Failure)" })).toBe("BOUNCE");
    expect(detectAutoReply({ subject: "Delivery Status Notification (Delay)", headers: { "Auto-Submitted": "auto-replied" } })).toBe("AUTO_REPLY");
  });
  it("returns null for ordinary mail and for empty input", () => {
    expect(detectAutoReply({})).toBeNull();
    expect(detectAutoReply({ subject: "Re: [EV-01] Are you coming?", body: "No, sorry." })).toBeNull();
  });
});
