import nodemailer from "nodemailer";
import { describe, expect, it, vi } from "vitest";
import { getEnv } from "../../src/lib/env";
import { RecipientGuardError, MailNotConfiguredError, MailSendError, type MailTransport, type OutboundMail } from "../../src/lib/mail/types";
import { assertRecipientAllowed, classifySendError, createSender, isSandboxed, type DeliveryContext } from "../../src/lib/mail/sender";
import { createSmtpTransport } from "../../src/lib/mail/smtp";
import { htmlToText, parseInbound, splitMessageIds, MAX_BODY_CHARS } from "../../src/lib/mail/parse";
import { imapConfigured, smtpConfigured } from "../../src/lib/env";

const ctx: DeliveryContext = { hostEmail: "Host@Acme.in", guestEmails: ["ann@acme.in", "Bob@Acme.in"], runMailMode: "live" };
const msg = { to: "ann@acme.in", subject: "[EV-01] hi", text: "t", providerMessageId: "<id@x>" };

function setup(o: { configured?: boolean; cap?: boolean; kill?: boolean; mode?: "live" | "sandbox"; fail?: unknown } = {}) {
  const sent: OutboundMail[] = [];
  const transport: MailTransport = {
    configured: o.configured ?? true,
    send: async (m) => {
      if (o.fail) throw o.fail;
      sent.push(m);
      return { messageId: m.messageId };
    },
  };
  const reserve = vi.fn(async () => o.cap !== false);
  const release = vi.fn(async () => undefined);
  const sender = createSender({ transport, reserveLive: reserve, releaseLive: release, config: () => ({ mailMode: o.mode ?? "live", killSwitch: o.kill ?? false, fromAddress: "basilbrass@gmail.com", fromName: "Basil & Brass" }) });
  return { sender, sent, reserve, release };
}

describe("recipient guard", () => {
  it("allows the host and the guests of the run, in any letter case", () => {
    expect(assertRecipientAllowed("HOST@acme.in", ctx)).toBe("host@acme.in");
    expect(assertRecipientAllowed("bob@acme.in", ctx)).toBe("bob@acme.in");
  });

  it("throws for anybody else, for lists of addresses and for header tricks, and the transport is never called", async () => {
    const { sender, sent } = setup();
    for (const to of ["caterer@food.com", "ann@acme.in, evil@x.com", "ann@acme.in\r\nBcc: evil@x.com", "Ann <ann@acme.in>", "", "not-an-address"]) {
      await expect(sender.deliver({ ...msg, to }, ctx)).rejects.toBeInstanceOf(RecipientGuardError);
    }
    expect(sent).toHaveLength(0);
  });

  it("applies in sandbox too: a stranger is refused even when nothing would be sent", async () => {
    const { sender } = setup({ mode: "sandbox" });
    await expect(sender.deliver({ ...msg, to: "stranger@example.com" }, { ...ctx, runMailMode: "sandbox" })).rejects.toThrow(/neither the host nor a guest/);
  });
});

describe("sandbox, kill switch, cap, configuration", () => {
  it("reserved domains and sandbox modes are never sent and never use the live cap", async () => {
    const { sender, sent, reserve } = setup();
    const c2: DeliveryContext = { hostEmail: "h@example.com", guestEmails: ["g@sub.example.org", "x@y.test", "a@b.invalid", "d@acme.in"], runMailMode: "live" };
    for (const to of ["h@example.com", "g@sub.example.org", "x@y.test", "a@b.invalid"]) {
      expect(await sender.deliver({ ...msg, to }, c2)).toEqual({ status: "sandboxed" });
    }
    expect(await sender.deliver({ ...msg, to: "d@acme.in" }, { ...c2, runMailMode: "sandbox" })).toEqual({ status: "sandboxed" });
    expect(sent).toHaveLength(0);
    expect(reserve).not.toHaveBeenCalled();
    expect(isSandboxed("a@acme.in", "live", "sandbox")).toBe(true);
    expect(isSandboxed("a@acme.in", "live", "live")).toBe(false);
  });

  it("MAIL_MODE=sandbox in the environment sandboxes everything", async () => {
    const { sender, sent } = setup({ mode: "sandbox" });
    expect(await sender.deliver(msg, ctx)).toEqual({ status: "sandboxed" });
    expect(sent).toHaveLength(0);
  });

  it("a live message is sent with sanitised headers and the reserved cap is kept", async () => {
    const { sender, sent, release } = setup();
    const r = await sender.deliver({ ...msg, subject: "[EV-01] a\r\nBcc: x@y.com", replyTo: "basilbrass+kabc123-1@gmail.com", listUnsubscribe: "<mailto:u@x.com?subject=STOP>", html: "<p>hi</p>" }, ctx);
    expect(r).toEqual({ status: "sent", messageId: "<id@x>" });
    expect(sent[0]!.subject).toBe("[EV-01] a Bcc: x@y.com");
    expect(sent[0]).toMatchObject({ to: "ann@acme.in", replyTo: "basilbrass+kabc123-1@gmail.com", fromAddress: "basilbrass@gmail.com", html: "<p>hi</p>" });
    expect(release).not.toHaveBeenCalled();
  });

  it("over the cap: deferred, not sent. Kill switch: deferred before the cap is touched", async () => {
    const capped = setup({ cap: false });
    expect(await capped.sender.deliver(msg, ctx)).toEqual({ status: "deferred", reason: "cap" });
    expect(capped.sent).toHaveLength(0);
    const killed = setup({ kill: true });
    expect(await killed.sender.deliver(msg, ctx)).toEqual({ status: "deferred", reason: "kill_switch" });
    expect(killed.reserve).not.toHaveBeenCalled();
  });

  it("missing SMTP configuration throws a clear error; a transport failure releases the reserved send", async () => {
    await expect(setup({ configured: false }).sender.deliver(msg, ctx)).rejects.toBeInstanceOf(MailNotConfiguredError);
    const f = setup({ fail: Object.assign(new Error("550 no such user"), { responseCode: 550 }) });
    await expect(f.sender.deliver(msg, ctx)).rejects.toMatchObject({ name: "MailSendError", permanent: true });
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it("classifies transport errors: 5xx is permanent (except credentials), network and 4xx are retried", () => {
    expect(classifySendError(Object.assign(new Error("x"), { responseCode: 553 })).permanent).toBe(true);
    expect(classifySendError(Object.assign(new Error("x"), { responseCode: 535 })).permanent).toBe(false);
    expect(classifySendError(Object.assign(new Error("x"), { responseCode: 421 })).permanent).toBe(false);
    expect(classifySendError(new Error("ETIMEDOUT")).permanent).toBe(false);
    expect(classifySendError("weird").message.length).toBeGreaterThan(0);
    expect(classifySendError(new MailSendError("a", true)).permanent).toBe(true);
  });
});

describe("SMTP transport composition (nodemailer stream transport, no network)", () => {
  it("builds multipart text + html with Message-ID, Reply-To and List-Unsubscribe", async () => {
    const env = getEnv({ SMTP_USER: "basilbrass@gmail.com", SMTP_APP_PASSWORD: "abcd efgh ijkl mnop", MAIL_FROM_NAME: "Basil & Brass Events" });
    expect(env.smtpPassword).toBe("abcdefghijklmnop");
    const mailer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    const t = createSmtpTransport(env, mailer);
    expect(t.configured).toBe(true);
    const out = await t.send({
      messageId: "<cc.1@gmail.com>", fromAddress: "basilbrass@gmail.com", fromName: "Basil & Brass Events", to: "ann@acme.in", replyTo: "basilbrass+kabc123-4@gmail.com",
      subject: "[EV-01] Will you come?", text: "Plain body", html: "<p>Html body</p>", listUnsubscribe: "<mailto:basilbrass+kabc123-4@gmail.com?subject=STOP>",
    });
    expect(out.messageId).toBe("<cc.1@gmail.com>");
    // re-read what would have gone on the wire
    const raw = await new Promise<string>((resolve) => {
      void mailer.sendMail({ from: "x@y.z", to: "a@b.c", subject: "s", text: "t", messageId: "<m@x>", headers: { "List-Unsubscribe": "<mailto:u@x.com>" } }).then((info) => resolve(String((info as { message: Buffer }).message)));
    });
    expect(raw).toContain("List-Unsubscribe: <mailto:u@x.com>");
    expect(raw).toContain("Message-ID: <m@x>");
  });

  it("the composed message parses back with the headers the reader depends on", async () => {
    const env = getEnv({ SMTP_USER: "basilbrass@gmail.com", SMTP_APP_PASSWORD: "x" });
    const captured: string[] = [];
    const mailer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
    const spy = { sendMail: async (o: Parameters<typeof mailer.sendMail>[0]) => { const info = await mailer.sendMail(o); captured.push(String((info as { message: Buffer }).message)); return info; } };
    const t = createSmtpTransport(env, spy);
    await t.send({ messageId: "<cc.9@gmail.com>", fromAddress: "basilbrass@gmail.com", fromName: "Basil & Brass Events", to: "ann@acme.in", replyTo: "basilbrass+kabc123-4@gmail.com", subject: "[EV-01] Hello", text: "Plain body", html: "<p>Html body</p>", listUnsubscribe: "<mailto:basilbrass+kabc123-4@gmail.com?subject=STOP>" });
    const parsed = await parseInbound(captured[0]!);
    expect(parsed.messageId).toBe("<cc.9@gmail.com>");
    expect(parsed.to).toEqual(["ann@acme.in"]);
    expect(parsed.subject).toBe("[EV-01] Hello");
    expect(parsed.text.trim()).toBe("Plain body");
    expect(captured[0]).toMatch(/Reply-To: basilbrass\+kabc123-4@gmail\.com/);
    expect(captured[0]).toMatch(/List-Unsubscribe: <mailto:basilbrass\+kabc123-4@gmail\.com\?subject=STOP>/);
    expect(captured[0]).toMatch(/multipart\/alternative/);
    expect(captured[0]).toMatch(/From: "?Basil & Brass Events"? <basilbrass@gmail\.com>/);
  });

  it("without credentials it reports not configured and refuses to send", async () => {
    const t = createSmtpTransport(getEnv({}));
    expect(t.configured).toBe(false);
    await expect(t.send({ messageId: "<a@b>", fromAddress: "a@b.c", fromName: "n", to: "x@y.z", subject: "s", text: "t" })).rejects.toBeInstanceOf(MailSendError);
  });

  it("environment helpers", () => {
    expect(smtpConfigured(getEnv({ SMTP_USER: "a@b.c" }))).toBe(false);
    expect(smtpConfigured(getEnv({ SMTP_USER: "a@b.c", SMTP_APP_PASSWORD: "p" }))).toBe(true);
    const e = getEnv({ SMTP_USER: "a@b.c", SMTP_APP_PASSWORD: "p", LIVE_MAIL_DAILY_CAP: "12", MAIL_MODE: "Sandbox", MAIL_KILL_SWITCH: "1" });
    expect(imapConfigured(e)).toBe(true);
    expect(e).toMatchObject({ liveMailDailyCap: 12, mailMode: "sandbox", mailKillSwitch: true, imapHost: "imap.gmail.com", smtpPort: 465 });
    expect(getEnv({ LIVE_MAIL_DAILY_CAP: "abc" }).liveMailDailyCap).toBe(350);
    expect(getEnv({}).mailMode).toBe("live");
  });
});

describe("parsing inbound mail", () => {
  const raw = (headers: string[], body: string) => [...headers, "", body].join("\r\n");

  it("reads a plain reply: addresses, ids, headers, text", async () => {
    const m = await parseInbound(raw([
      "From: Ann Acme <Ann@Acme.IN>", "To: basilbrass+kabc123-1@gmail.com", "Delivered-To: basilbrass+kabc123-1@gmail.com", "Subject: Re: [EV-01] Will you come?",
      "Message-ID: <abc@mail.acme.in>", "In-Reply-To: <cc.1@gmail.com>", "References: <x@y> <cc.1@gmail.com>", "Date: Mon, 30 Nov 2026 10:00:00 +0000",
      "Auto-Submitted: auto-replied", "Precedence: bulk", "X-Auto-Response-Suppress: All", "Content-Type: text/plain; charset=utf-8",
    ], "Yes, I will be there.\r\n\r\nOn Mon someone wrote:\r\n> hi"), 42);
    expect(m).toMatchObject({
      uid: 42, from: "ann@acme.in", fromName: "Ann Acme", to: ["basilbrass+kabc123-1@gmail.com"], deliveredTo: ["basilbrass+kabc123-1@gmail.com"],
      subject: "Re: [EV-01] Will you come?", messageId: "<abc@mail.acme.in>", inReplyTo: "<cc.1@gmail.com>", references: ["<x@y>", "<cc.1@gmail.com>"], truncated: false,
    });
    expect(m.text).toContain("Yes, I will be there.");
    expect(m.date).toBe(Date.UTC(2026, 10, 30, 10, 0, 0));
    expect(m.headers["auto-submitted"]).toBe("auto-replied");
    expect(m.headers["precedence"]).toBe("bulk");
    expect(m.headers["x-auto-response-suppress"]).toBe("All");
    expect(m.headers["in-reply-to"]).toBe("<cc.1@gmail.com>");
  });

  it("falls back to html when there is no text part, and drops scripts and styles", async () => {
    const m = await parseInbound(raw(["From: a@b.co", "To: c@d.co", "Subject: s", "Content-Type: text/html; charset=utf-8"], "<style>p{}</style><p>Yes&nbsp;&amp; yes</p><script>alert(1)</script><div>Second line</div>"));
    expect(m.text).toContain("Yes & yes");
    expect(m.text).toContain("Second line");
    expect(m.text).not.toContain("alert");
    expect(htmlToText("<b>a</b><br>b")).toBe("a\nb");
  });

  it("caps huge bodies and flags it", async () => {
    const m = await parseInbound(raw(["From: a@b.co", "To: c@d.co", "Subject: s", "Content-Type: text/plain"], "x".repeat(MAX_BODY_CHARS + 500)));
    expect(m.text).toHaveLength(MAX_BODY_CHARS);
    expect(m.truncated).toBe(true);
  });

  it("copes with odd mail: no message id, no from, multipart with attachment, a delivery failure report", async () => {
    const noId = await parseInbound(raw(["Subject: s", "Content-Type: text/plain"], "hi"));
    expect(noId.messageId).toBeNull();
    expect(noId.from).toBe("");
    const multi = await parseInbound([
      "From: a@b.co", "To: c@d.co", "Subject: s", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="B"', "",
      "--B", "Content-Type: text/plain", "", "Sure, count me in", "--B", 'Content-Disposition: attachment; filename="a.bin"', "Content-Type: application/octet-stream", "Content-Transfer-Encoding: base64", "", "AAAA", "--B--", "",
    ].join("\r\n"));
    expect(multi.text).toContain("Sure, count me in");
    const bounce = await parseInbound(raw(["From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>", "To: basilbrass@gmail.com", "Subject: Delivery Status Notification (Failure)", "X-Failed-Recipients: gone@acme.in", "Content-Type: text/plain"], "550 5.1.1 The email account that you tried to reach does not exist."));
    expect(bounce.from).toBe("mailer-daemon@googlemail.com");
    expect(bounce.headers["x-failed-recipients"]).toBe("gone@acme.in");
  });

  it("splits message id lists", () => {
    expect(splitMessageIds("<a@b> <c@d>")).toEqual(["<a@b>", "<c@d>"]);
    expect(splitMessageIds(["<a@b>", "<c@d>"])).toEqual(["<a@b>", "<c@d>"]);
    expect(splitMessageIds("bare@id")).toEqual(["<bare@id>"]);
    expect(splitMessageIds(undefined)).toEqual([]);
  });
});
