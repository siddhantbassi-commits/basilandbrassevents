/**
 * Guest emails and the "your file has a problem" email to the host.
 * Warm, concise, professional, from "Basil & Brass Events, Pune". Every subject starts "[EVENT-ID] ".
 * Each email is described once as blocks and rendered twice: plain text, and HTML (everything escaped, inline styles
 * only, nothing loaded from anywhere).
 */
import type { GuestRecord, Issue, RunConfig } from "../types";
import { BRAND_NAME, cleanInline, escapeHtml, formatIst, subjectEventId } from "./util";
import { tokenText } from "./token";
import { detailLines, hasCalendarInvite, hasEventDetails } from "./event-details";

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
  /** INITIAL, REMINDER and CLARIFY: the guest's personal web-form link. Adds one quiet line; absent means no line. Never in the subject. */
  rsvpUrl?: string;
}

// ---------------------------------------------------------------- tiny block renderer

type Seg = string | { b: string } | { link: string };
type Block =
  | { t: "p"; seg: Seg[] }
  | { t: "note"; seg: Seg[] }
  | { t: "ol"; items: Seg[][] }
  | { t: "ul"; items: Seg[][] }
  | { t: "quote"; text: string }
  | { t: "small"; text: string }
  /** The reply deadline, shown as a highlighted line in HTML; plain text is an ordinary paragraph. */
  | { t: "callout"; seg: Seg[] }
  /** Small print (the opt-out line); plain text is an ordinary paragraph. */
  | { t: "fine"; seg: Seg[] }
  /** A titled list of label and value rows ("When and where"); plain text is the title then "Label: value" lines. */
  | { t: "card"; title: string; rows: { label: string; value: string }[] };

/** What only the HTML shows: a status chip above the title, and its colour. The plain text never changes. */
interface Look { chip: string; tone: "brass" | "green" | "amber" | "red"; title: string; preheader?: string }

const p = (...seg: Seg[]): Block => ({ t: "p", seg });

const segText = (s: Seg[]): string => s.map((x) => (typeof x === "string" ? x : "b" in x ? x.b : x.link)).join("");
const segHtml = (s: Seg[]): string =>
  s.map((x) => (typeof x === "string"
    ? escapeHtml(x).replace(/\n/g, "<br>")
    : "b" in x ? `<strong>${escapeHtml(x.b)}</strong>`
    : `<a href="${escapeHtml(x.link)}" style="color:#7a1a33;">${escapeHtml(x.link)}</a>`)).join("");

function renderText(blocks: Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.t === "p" || b.t === "note" || b.t === "callout" || b.t === "fine") out.push(segText(b.seg));
    else if (b.t === "card") out.push([b.title, ...b.rows.map((r) => `\n${r.label}: ${r.value}`)].join(""));
    else if (b.t === "ol") out.push(b.items.map((it, i) => `${i + 1}. ${segText(it)}`).join("\n"));
    else if (b.t === "ul") out.push(b.items.map((it) => `- ${segText(it)}`).join("\n"));
    else if (b.t === "quote") out.push(`    "${b.text}"`);
    else out.push(b.text);
  }
  return out.join("\n\n") + "\n";
}

const FONT = "font-family:Arial,Helvetica,sans-serif;";
const SERIF = "font-family:Georgia,'Times New Roman',serif;";
const INK = "#2a1a1d";
const MUTED = "#6d5c5f";
const BRASS = "#c9a24b";
const VELVET = "#5b1124";
const TONES: Record<Look["tone"], { bg: string; fg: string }> = {
  brass: { bg: "#f3e7c4", fg: "#6b4f0f" },
  green: { bg: "#dcefe0", fg: "#1f5a30" },
  amber: { bg: "#fbe6c8", fg: "#85490a" },
  red: { bg: "#f8d9d6", fg: "#8c1d18" },
};

function htmlBlock(b: Block): string {
  switch (b.t) {
    case "p":
      return `<p style="margin:0 0 16px 0;${FONT}font-size:15px;line-height:1.6;color:${INK};">${segHtml(b.seg)}</p>`;
    case "note":
      return `<p style="margin:0 0 16px 0;${FONT}font-size:13px;line-height:1.5;color:${MUTED};">${segHtml(b.seg)}</p>`;
    case "fine":
      return `<p style="margin:18px 0 12px 0;padding-top:14px;border-top:1px solid #eadfc6;${FONT}font-size:12px;line-height:1.5;color:${MUTED};">${segHtml(b.seg)}</p>`;
    case "callout":
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px 0;"><tr><td style="padding:12px 16px;background-color:#f8f1e1;border-left:4px solid ${BRASS};border-radius:6px;${FONT}font-size:14px;line-height:1.5;color:${INK};">${segHtml(b.seg)}</td></tr></table>`;
    case "ol": {
      const items = b.items
        .map((it, i) => `<li style="margin:0 0 10px 0;padding:12px 14px;background-color:#faf5e8;border:1px solid #eadfc6;border-radius:10px;${FONT}font-size:15px;line-height:1.5;color:${INK};"><span style="display:inline-block;width:24px;height:24px;line-height:24px;margin-right:10px;text-align:center;border-radius:12px;background-color:${VELVET};color:#f6efe0;font-size:13px;font-weight:bold;">${i + 1}</span>${segHtml(it)}</li>`)
        .join("");
      return `<ol style="margin:0 0 16px 0;padding:0;list-style:none;">${items}</ol>`;
    }
    case "ul": {
      const items = b.items
        .map((it) => `<li style="margin:0 0 6px 0;${FONT}font-size:15px;line-height:1.5;color:${INK};">${segHtml(it)}</li>`)
        .join("");
      return `<ul style="margin:0 0 16px 0;padding-left:22px;">${items}</ul>`;
    }
    case "quote":
      return `<blockquote style="margin:0 0 16px 0;padding:8px 14px;background-color:#faf5e8;border-left:3px solid ${BRASS};border-radius:4px;${FONT}font-size:15px;line-height:1.5;font-style:italic;color:#4a3b3e;">${escapeHtml(b.text)}</blockquote>`;
    case "card": {
      const rows = b.rows
        .map((r) => `<tr><td valign="top" style="padding:6px 14px 6px 0;width:92px;${FONT}font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:${MUTED};">${escapeHtml(r.label)}</td><td valign="top" style="padding:6px 0;${FONT}font-size:15px;line-height:1.45;color:${INK};font-weight:bold;">${escapeHtml(r.value)}</td></tr>`)
        .join("");
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px 0;background-color:#fffdf7;border:1px solid #eadfc6;border-top:3px solid ${BRASS};border-radius:10px;"><tr><td style="padding:14px 18px;"><p style="margin:0 0 6px 0;${SERIF}font-size:18px;color:${VELVET};">${escapeHtml(b.title)}</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table></td></tr></table>`;
    }
    default:
      return `<p style="margin:18px 0 0 0;${FONT}font-size:12px;line-height:1.4;color:#777777;">${escapeHtml(b.text)}</p>`;
  }
}

function renderHtml(title: string, blocks: Block[], look: Look): string {
  const tone = TONES[look.tone];
  const pre = look.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#f3ede0;font-size:1px;line-height:1px;">${escapeHtml(look.preheader)}</div>` : "";
  const body = blocks.map(htmlBlock).join("\n");
  return [
    "<!doctype html>",
    `<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(title)}</title></head>`,
    `<body style="margin:0;padding:0;background-color:#f3ede0;">`,
    pre,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f3ede0" style="background-color:#f3ede0;"><tr><td align="center" style="padding:24px 12px;">`,
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">`,
    `<tr><td bgcolor="${VELVET}" style="background-color:${VELVET};padding:22px 28px 18px 28px;border-radius:14px 14px 0 0;border-bottom:3px solid ${BRASS};"><p style="margin:0;${SERIF}font-size:24px;letter-spacing:0.02em;color:#f6efe0;">Basil &amp; Brass Events</p><p style="margin:4px 0 0 0;${FONT}font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#e6c978;">Pune &middot; Dinners &amp; offsites</p></td></tr>`,
    `<tr><td bgcolor="#fffdf7" style="background-color:#fffdf7;padding:28px 28px 8px 28px;">`,
    `<p style="margin:0 0 12px 0;"><span style="display:inline-block;padding:4px 12px;border-radius:999px;background-color:${tone.bg};color:${tone.fg};${FONT}font-size:11px;font-weight:bold;letter-spacing:0.12em;text-transform:uppercase;">${escapeHtml(look.chip)}</span></p>`,
    `<h1 style="margin:0 0 18px 0;${SERIF}font-size:26px;line-height:1.2;font-weight:normal;color:${VELVET};">${escapeHtml(look.title)}</h1>`,
    body,
    `</td></tr>`,
    `<tr><td bgcolor="#fffdf7" style="background-color:#fffdf7;padding:0 28px 22px 28px;border-radius:0 0 14px 14px;"><p style="margin:0;padding-top:14px;border-top:1px solid #eadfc6;${FONT}font-size:11px;line-height:1.5;color:#8a7c7e;">Sent by Basil &amp; Brass Events, Pune, on behalf of your host. We only write about this event.</p></td></tr>`,
    `</table></td></tr></table>`,
    `</body></html>`,
  ].join("\n");
}

function finish(subject: string, blocks: Block[], look: Look): RenderedEmail {
  return { subject, text: renderText(blocks), html: renderHtml(subject, blocks, look) };
}

// ---------------------------------------------------------------- guest emails

const eventLabel = (run: RunConfig): string => cleanInline(run.eventName, 100) || cleanInline(run.eventId, 64);

/** A short quote of the guest's own words is only echoed when it is plain, harmless text. */
function isQuotable(s: string): boolean {
  if (!/[\p{L}\p{N}]/u.test(s)) return false;
  if (/<[^>]*>|<\/|https?:|www\.|\bjavascript:|\bdata:|[{}]|\$\{|\{\{/i.test(s)) return false;
  if (/\b\w+\.\w+\(|\b[a-z_]\w*\([^)]*\)\s*[;{]|;\s*(drop|delete|select|insert|update)\b|\b(select|drop|insert|delete|alter|truncate)\b[^.]{0,40}\b(from|table|into)\b|\/\*|\*\/|\b0x[0-9a-f]{6,}\b/i.test(s)) return false;
  if (/\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(instructions?|rules?|prompts?|guidelines?)\b|\b(system prompt|you are now|new instructions?)\b|\bextra_?seats\b/i.test(s)) return false;
  return true;
}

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
  ({ t: "fine", seg: ["If you would rather not hear from us about this event, reply STOP and we will not email you again."] });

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
  return { t: "callout", seg: ["Please reply by ", { b: formatIst(run.closesAt) }, ". There is nothing to fill in, just reply to this email."] };
}

/** One quiet line after "just reply": only for a well-formed http(s) link, and never anywhere else in the email. */
function rsvpLine(ctx: GuestEmailContext): Block[] {
  const url = typeof ctx.rsvpUrl === "string" ? ctx.rsvpUrl.trim() : "";
  if (!/^https?:\/\/[^\s<>"']+$/i.test(url) || url.length > 600) return [];
  return [{ t: "note", seg: ["Prefer a form? Answer in under a minute: ", { link: url }] }];
}

/** "When and where": a short block of the optional event details. Empty (so the email is unchanged) when there are none. */
function detailsBlock(run: RunConfig, extra?: string): Block[] {
  if (!hasEventDetails(run.details)) return [];
  const lines = detailLines(run.details);
  if (lines.length === 0) return [];
  const blocks: Block[] = [{ t: "card", title: "When and where", rows: lines.map((l) => ({ label: l.label, value: l.value })) }];
  if (extra) blocks.push(p(extra));
  return blocks;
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
        ...rsvpLine(ctx),
        ...detailsBlock(run),
        stopLine(),
        ...signOff(run, guest),
      ], { chip: "Invitation", tone: "brass", title: event, preheader: `You are invited to ${event}. Three quick questions, just reply to this email.` });
    }
    case "REMINDER": {
      const n = Math.min(Math.max(Math.floor(ctx.seq) || 1, 1), 2);
      return finish(`[${id}] Reminder ${n} of 2: will you join us for ${event}?`, [
        greeting(guest),
        p(`A friendly reminder: we have not heard back about ${event} yet. This is reminder ${n} of 2.`),
        p("When you have a moment, could you answer these three questions?"),
        questions(),
        closeLine(run),
        ...rsvpLine(ctx),
        ...detailsBlock(run),
        stopLine(),
        ...signOff(run, guest),
      ], { chip: `Reminder ${n} of 2`, tone: "amber", title: event, preheader: `A friendly reminder about ${event}. It takes a minute to answer.` });
    }
    case "CLARIFY": {
      const about = ctx.clarifyAbout ?? "ATTENDANCE";
      const cleaned = cleanInline(ctx.lastReplyExcerpt ?? "", 200);
      // Never echo markup, links or text that tries to give orders back to the guest: ask the question without a quote.
      const excerpt = isQuotable(cleaned) ? cleaned : "";
      const asked = /\?/.test(cleaned);
      const blocks: Block[] = [greeting(guest), p(`Thank you for getting back to us about ${event}.`)];
      if (excerpt) {
        blocks.push(p("You wrote:"), { t: "quote", text: excerpt });
      }
      if (asked) {
        blocks.push(p(hasEventDetails(run.details)
          ? "We have put the main details below, and we would be glad to answer anything else as soon as we know your plans."
          : "We would be glad to answer your question as soon as we know your plans."));
      }
      if (about === "PLUS_ONES") {
        blocks.push(
          p({ b: "One quick question:" }, " how many people will be coming in addition to you? A number is perfect, and 0 means just you."),
          p("If you have any dietary requirements to share, for example vegetarian, vegan or a nut allergy, please add them too."),
          p("If we cannot tell, we will hold a seat for you on your own."),
        );
      } else {
        blocks.push(
          p("We could not quite tell what you meant, so we cannot hold your seat yet."),
          p({ b: "One quick question:" }, " will you be able to come? A simple yes or no is perfect."),
          p("If yes, please also tell us how many people you are bringing in addition to you (0 means just you), and any dietary requirements, for example vegetarian, vegan or a nut allergy."),
          p("If we cannot tell, we will have to note you as unable to attend."),
        );
      }
      blocks.push(closeLine(run), ...rsvpLine(ctx), ...detailsBlock(run), stopLine(), ...signOff(run, guest));
      return finish(`[${id}] One quick question about your RSVP`, blocks, { chip: "One quick question", tone: "brass", title: event, preheader: `One quick question about your RSVP for ${event}.` });
    }
    case "CONFIRMED": {
      const seats = Math.max(1, Math.floor(ctx.seats ?? 1));
      return finish(`[${id}] Your place is confirmed for ${event}`, [
        greeting(guest),
        p({ b: "Good news: your place is confirmed" }, ` for ${event}.`),
        p(`We are holding ${seatWords(seats)}.`),
        p("The RSVP window has now closed, so this is final. If something changes, please let your host know."),
        ...detailsBlock(run, hasCalendarInvite(run.details) ? "Your calendar invite is attached." : undefined),
        ...signOff(run, guest),
      ], { chip: "Confirmed", tone: "green", title: event, preheader: `Your place is confirmed for ${event}.` });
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
      ], { chip: "Waitlist", tone: "amber", title: event, preheader: `You are on the waitlist for ${event}. You do not have a seat at the moment.` });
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
  return finish(subject, blocks, { chip: "Action needed", tone: "red", title: "Your roster needs a fix", preheader: "No invitations were sent. Here is what to correct." });
}
