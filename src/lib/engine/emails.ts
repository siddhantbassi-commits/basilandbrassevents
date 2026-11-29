/**
 * Guest emails and the "your file has a problem" email to the host.
 * Warm, concise, professional, from "Basil & Brass Events, Pune". Every subject starts "[EVENT-ID] ".
 * Each email is described once as blocks and rendered twice: plain text, and HTML (everything escaped, inline styles
 * only, nothing loaded from anywhere).
 */
import type { GuestRecord, Issue, RunConfig } from "../types";
import { BRAND_NAME, cleanInline, escapeHtml, formatIst, subjectEventId } from "./util";
import { tokenText } from "./token";

export interface RenderedEmail { subject: string; text: string; html: string }

export type GuestEmailKind = "INITIAL" | "REMINDER" | "CLARIFY" | "CONFIRMED" | "WAITLISTED_NOTICE";

export interface GuestEmailContext {
  run: RunConfig;
  guest: GuestRecord;
  seq: number;
  /** The per-guest reply-to plus-address, from makeReplyAddress. */
  replyTo: string;
  seats?: number;
  /** CLARIFY: a short quote of what they wrote, so the question is specific. Escaped by the renderer. */
  lastReplyExcerpt?: string;
  /** CLARIFY: why we are asking (not sure if coming / how many are coming with you). */
  clarifyAbout?: "ATTENDANCE" | "PLUS_ONES";
  waitlistPosition?: number;
}

// ---------------------------------------------------------------- tiny block renderer

type Seg = string | { b: string };
type Block =
  | { t: "p"; seg: Seg[] }
  | { t: "ol"; items: Seg[][] }
  | { t: "ul"; items: Seg[][] }
  | { t: "quote"; text: string }
  | { t: "small"; text: string };

const p = (...seg: Seg[]): Block => ({ t: "p", seg });

const segText = (s: Seg[]): string => s.map((x) => (typeof x === "string" ? x : x.b)).join("");
const segHtml = (s: Seg[]): string =>
  s.map((x) => (typeof x === "string" ? escapeHtml(x).replace(/\n/g, "<br>") : `<strong>${escapeHtml(x.b)}</strong>`)).join("");

function renderText(blocks: Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.t === "p") out.push(segText(b.seg));
    else if (b.t === "ol") out.push(b.items.map((it, i) => `${i + 1}. ${segText(it)}`).join("\n"));
    else if (b.t === "ul") out.push(b.items.map((it) => `- ${segText(it)}`).join("\n"));
    else if (b.t === "quote") out.push(`    "${b.text}"`);
    else out.push(b.text);
  }
  return out.join("\n\n") + "\n";
}

const FONT = "font-family:Arial,Helvetica,sans-serif;";

function renderHtml(title: string, blocks: Block[]): string {
  const body = blocks.map((b) => {
    if (b.t === "p") return `<p style="margin:0 0 14px 0;${FONT}font-size:15px;line-height:1.5;color:#222222;">${segHtml(b.seg)}</p>`;
    if (b.t === "ol" || b.t === "ul") {
      const tag = b.t;
      const items = b.items
        .map((it) => `<li style="margin:0 0 6px 0;${FONT}font-size:15px;line-height:1.5;color:#222222;">${segHtml(it)}</li>`)
        .join("");
      return `<${tag} style="margin:0 0 14px 0;padding-left:22px;">${items}</${tag}>`;
    }
    if (b.t === "quote") {
      return `<blockquote style="margin:0 0 14px 0;padding:6px 12px;border-left:3px solid #c9a24a;${FONT}font-size:15px;line-height:1.5;color:#444444;">${escapeHtml(b.text)}</blockquote>`;
    }
    return `<p style="margin:18px 0 0 0;${FONT}font-size:12px;line-height:1.4;color:#777777;">${escapeHtml(b.text)}</p>`;
  }).join("\n");
  return [
    "<!doctype html>",
    `<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>`,
    `<body style="margin:0;padding:0;background-color:#f6f3ec;">`,
    `<div style="max-width:560px;margin:0 auto;padding:24px 20px;background-color:#ffffff;">`,
    body,
    `</div></body></html>`,
  ].join("\n");
}

function finish(subject: string, blocks: Block[]): RenderedEmail {
  return { subject, text: renderText(blocks), html: renderHtml(subject, blocks) };
}

// ---------------------------------------------------------------- guest emails

const eventLabel = (run: RunConfig): string => cleanInline(run.eventName, 100) || cleanInline(run.eventId, 64);

function greeting(guest: GuestRecord): Block {
  const name = cleanInline(guest.name, 80);
  return p(name ? `Hello ${name},` : "Hello,");
}

function signOff(run: RunConfig, guest: GuestRecord): Block[] {
  return [
    p("Warm regards,", `\n${BRAND_NAME}`),
    { t: "small", text: `Ref: ${tokenText(run.shortCode, guest.idx)}` },
  ];
}

const stopLine = (): Block =>
  p("If you would rather not hear from us about this event, reply STOP and we will not email you again.");

function questions(): Block {
  return {
    t: "ol",
    items: [
      [{ b: "Will you be coming?" }, " (yes or no)"],
      [{ b: "Are you bringing anyone?" }, " If so, how many people in addition to you?"],
      [{ b: "Does anyone coming have dietary requirements?" }, " For example vegetarian, vegan, gluten-free or a nut allergy."],
    ],
  };
}

function closeLine(run: RunConfig): Block {
  return p(`Please reply by ${formatIst(run.closesAt)}. There is nothing to fill in, just reply to this email.`);
}

function seatWords(n: number): string {
  if (n <= 1) return "1 seat, for you";
  const others = n - 1;
  return `${n} seats: one for you and ${others} for ${others === 1 ? "your guest" : "your guests"}`;
}

export function renderGuestEmail(kind: GuestEmailKind, ctx: GuestEmailContext): RenderedEmail {
  const { run, guest } = ctx;
  const id = subjectEventId(run.eventId);
  const event = eventLabel(run);

  switch (kind) {
    case "INITIAL": {
      return finish(`[${id}] ${event}: will you join us?`, [
        greeting(guest),
        p(`You are invited to ${event}, and we would love to know whether you can make it. Three quick questions:`),
        questions(),
        closeLine(run),
        stopLine(),
        ...signOff(run, guest),
      ]);
    }
    case "REMINDER": {
      const n = Math.min(Math.max(Math.floor(ctx.seq) || 1, 1), 2);
      return finish(`[${id}] Reminder ${n} of 2: will you join us for ${event}?`, [
        greeting(guest),
        p(`A friendly reminder: we have not heard back about ${event} yet. This is reminder ${n} of 2.`),
        p("When you have a moment, could you answer these three questions?"),
        questions(),
        closeLine(run),
        stopLine(),
        ...signOff(run, guest),
      ]);
    }
    case "CLARIFY": {
      const about = ctx.clarifyAbout ?? "ATTENDANCE";
      const excerpt = cleanInline(ctx.lastReplyExcerpt ?? "", 200);
      const blocks: Block[] = [greeting(guest), p(`Thank you for getting back to us about ${event}.`)];
      if (excerpt) {
        blocks.push(p("You wrote:"), { t: "quote", text: excerpt });
      }
      if (about === "PLUS_ONES") {
        blocks.push(
          p({ b: "One quick question:" }, " how many people will be coming in addition to you? A number is perfect, and 0 means just you."),
          p("If we cannot tell, we will hold a seat for you on your own."),
        );
      } else {
        blocks.push(
          p({ b: "One quick question:" }, " will you be able to come? A simple yes or no is perfect."),
          p("If we cannot tell, we will have to note you as unable to attend."),
        );
      }
      blocks.push(closeLine(run), stopLine(), ...signOff(run, guest));
      return finish(`[${id}] One quick question about your RSVP`, blocks);
    }
    case "CONFIRMED": {
      const seats = Math.max(1, Math.floor(ctx.seats ?? 1));
      return finish(`[${id}] Your place is confirmed for ${event}`, [
        greeting(guest),
        p({ b: "Good news: your place is confirmed" }, ` for ${event}.`),
        p(`We are holding ${seatWords(seats)}.`),
        p("The RSVP window has now closed, so this is final. If something changes, please let your host know."),
        ...signOff(run, guest),
      ]);
    }
    case "WAITLISTED_NOTICE": {
      const pos = ctx.waitlistPosition;
      const posText = typeof pos === "number" && pos >= 1 ? ` at position ${Math.floor(pos)}` : "";
      const seats = ctx.seats && ctx.seats > 1 ? ` Your party needs ${Math.floor(ctx.seats)} seats together.` : "";
      return finish(`[${id}] You are on the waitlist for ${event}`, [
        greeting(guest),
        p(`Thank you for replying to our invitation to ${event}. The venue is now full.`),
        p({ b: `You are on the waitlist${posText}.` }, " This means you do ", { b: "NOT" }, ` have a seat at the moment.${seats}`),
        p("We will only write to you again if a seat opens up. If you do not hear from us, please assume there is no seat for you."),
        ...signOff(run, guest),
      ]);
    }
  }
}

// ---------------------------------------------------------------- the host's "bad file" email

/** Host email when the file is bad. Subject "[EV-01] Roster could not be processed" or "[NO-EVENT-ID] ..." if unknown. */
export function renderRosterProblemEmail(
  eventId: string | undefined, errors: Issue[], warnings: Issue[],
): RenderedEmail {
  const subject = `[${subjectEventId(eventId)}] Roster could not be processed`;
  const line = (i: Issue): Seg[] => [cleanInline(i.message, 600)];
  const blocks: Block[] = [
    p("Hello,"),
    p(
      "We could not process the roster file you sent, so ",
      { b: "no invitations have been sent to any guest" },
      ". Here is what needs fixing:",
    ),
  ];
  if (errors.length > 0) blocks.push({ t: "ol", items: errors.map(line) });
  else blocks.push(p("The file could not be read."));
  if (warnings.length > 0) {
    blocks.push(p("Also worth a look (these alone would not have stopped us):"), { t: "ul", items: warnings.map(line) });
  }
  blocks.push(
    p("Please correct the file and upload it again. The template is the quickest way to get the layout right."),
    p("Warm regards,", `\n${BRAND_NAME}`),
  );
  return finish(subject, blocks);
}
