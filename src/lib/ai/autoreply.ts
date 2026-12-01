/**
 * detectAutoReply: out-of-office and other robot mail (AUTO_REPLY), and delivery failures (BOUNCE).
 * Headers are matched case-insensitively. Text patterns are deliberately strict: a human who writes "I am out of
 * office that day, can't come" has replied and must not be dropped as an auto-reply.
 */

type Headers = Record<string, string>;

function header(headers: Headers | undefined, name: string): string {
  if (!headers) return "";
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === want) return String(v ?? "").trim();
  return "";
}

const BOUNCE_SENDER = /\b(mailer-daemon|postmaster|mail delivery (sub)?system|mailer daemon)\b/i;
const BOUNCE_SUBJECT =
  /undelivered mail returned to sender|delivery status notification( \(failure\))?|mail delivery (failed|failure|subsystem)|returned mail|undeliverable|delivery (has )?failed|delivery failure|failure notice|message (could not be|not) delivered|could not be delivered|couldn'?t be delivered|mail system error|returned to sender|address not found/i;
const DELAY_SUBJECT = /\(delay\)|delivery status notification \(delay\)|delayed|still trying|warning: could not send/i;
const BOUNCE_BODY =
  /\b5\d\d[ -]5\.\d{1,3}\.\d{1,3}\b|\b550 5\.1\.1\b|address not found|user unknown|unknown user|no such user|mailbox (unavailable|not found|full|does not exist)|recipient address rejected|the email account that you tried to reach (does not exist|is disabled)|delivery to the following recipients? (has |have )?failed|your message (wasn'?t|was not|couldn'?t|could not) (be )?delivered|message wasn'?t delivered|this is the mail system at host|permanent(ly)? (fatal )?(error|failure)|diagnostic-code:\s*smtp/i;

const AUTO_SUBJECT =
  /^\s*(?:(?:re|fw|fwd)\s*:\s*)*(automatic reply|auto(?:matic)?[- ]?reply|autoreply|auto[- ]?response|automatic response|autorespond|out of (the )?office|ooo\b|vacation (reply|response|notice)|away from (my )?(desk|office|email)|i am (currently )?(away|out of (the )?office)|i'?m (currently )?(away|out of (the )?office))/i;

const HUMAN_NEGATION = /\b(can'?t|cannot|can not|won'?t|will not|unable|not able|count me|i'?ll be there|see you|coming)\b/i;

/**
 * Body text that is clearly a robot talking. Exported so the rules reader can classify a pasted auto-reply too.
 * Needs either an explicit "automatic reply" marker or "out of office" together with return/response wording and no
 * sign of a person answering the invitation.
 */
export function looksLikeAutoReplyText(text: string): boolean {
  const t = text.toLowerCase();
  if (/\bautomatic(ally generated)? (reply|response|message)\b|\bauto[- ]?(reply|response|responder|generated)\b|\bthis is an automated (reply|response|message|email)\b|\bautomated (out[- ]of[- ]office|reply|response)\b|\bthis (mailbox|inbox|address) is not monitored\b|\bdo not reply to this (e-?mail|message)\b/.test(t)) return true;
  if (/\bthank you for (contacting|reaching out to|emailing|writing to) (us|support|the [a-z ]{0,20}(team|desk|office)|[a-z ]{0,25}(support|helpdesk|help desk))\b|\b(your|this) (ticket|case|request|query|enquiry|inquiry) (has been|was|is) (created|received|logged|registered|raised)\b|\bticket (#|no\.?|number|id)\s*[a-z0-9-]+|\bwe have received your (e-?mail|message|request|query|enquiry|inquiry)\b[^.]{0,60}\b(will|shall)\b|\bwill (get back|respond|reply|revert) to you (within|shortly|soon|as soon)\b/.test(t)) return true;
  const ooo = /\b(i am|i'?m|i will be|i'?ll be|currently|we are|we'?re)\b[^.\n]{0,25}\b(out of (the )?office|on (annual |maternity |paternity |sick )?leave|on vacation|on holiday|away from (my |the )?(desk|office|email|computer))\b/.test(t);
  const returns = /\b(return(ing)? (on|to|in)|back (on|in|from|at)|until|will (reply|respond|get back)|limited (access|email)|upon my return|when i return|after i return)\b/.test(t);
  return ooo && returns && !HUMAN_NEGATION.test(t);
}

export function detectAutoReply(input: { subject?: string; body?: string; headers?: Record<string, string> }): "AUTO_REPLY" | "BOUNCE" | null {
  const subject = (input.subject ?? "").trim();
  const body = (input.body ?? "").slice(0, 8000);
  const headers = input.headers;

  const from = [header(headers, "from"), header(headers, "return-path"), header(headers, "sender"), header(headers, "x-original-sender")].join(" ");
  const contentType = header(headers, "content-type");
  const isDelay = DELAY_SUBJECT.test(subject);

  // Delivery failures first: a DSN also carries "Auto-Submitted: auto-replied", but it must set `bounced`.
  const dsnType = /multipart\/report/i.test(contentType) && /report-type=delivery-status/i.test(contentType);
  if (BOUNCE_SENDER.test(from) || dsnType) return isDelay ? "AUTO_REPLY" : "BOUNCE";
  if (BOUNCE_SUBJECT.test(subject)) return isDelay ? "AUTO_REPLY" : "BOUNCE";
  if (BOUNCE_BODY.test(body) && !isDelay) {
    // Strong, machine-style bodies bounce on their own; the loose phrases need a robot-looking subject or sender, or a short body.
    if (/\b5\d\d[ -]5\.\d|this is the mail system at host|diagnostic-code|delivery to the following recipients? (has |have )?failed|the email account that you tried to reach/i.test(body)) return "BOUNCE";
    if (body.trim().length < 600 && !/\b(rsvp|coming|attend|see you|count me)\b/i.test(body)) return "BOUNCE";
  }

  const autoSubmitted = header(headers, "auto-submitted").toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return "AUTO_REPLY";
  if (header(headers, "x-autoreply") || header(headers, "x-autorespond") || header(headers, "x-auto-response") || header(headers, "x-autogenerated")) return "AUTO_REPLY";
  const precedence = header(headers, "precedence").toLowerCase();
  if (/^(bulk|auto_reply|auto-reply|junk|list)\b/.test(precedence)) return "AUTO_REPLY";
  if (AUTO_SUBJECT.test(subject)) return "AUTO_REPLY";
  if (looksLikeAutoReplyText(body)) return "AUTO_REPLY";
  return null;
}
