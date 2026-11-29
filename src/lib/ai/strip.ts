/**
 * stripQuotedText: keep only what the guest just wrote.
 * Handles ">" quoting, "On <date> ... wrote:" lines (Gmail, Apple Mail, Thunderbird, a few other languages), Outlook
 * "-----Original Message-----" and "From:/Sent:/To:/Subject:" blocks, "Sent from my iPhone", "-- " signatures and
 * legal disclaimers. If stripping would leave nothing, the trimmed original (capped) is returned instead.
 */

export const MAX_REPLY_CHARS = 4000;

const cap = (s: string): string => (s.length > MAX_REPLY_CHARS ? s.slice(0, MAX_REPLY_CHARS).trimEnd() : s);

const tidy = (s: string): string =>
  s
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const ORIGINAL_MARKER = /^\s*[-_=*~ ]{2,}\s*(original message|forwarded message|original email|reply message|message d'origine|urspr(ü|u)ngliche nachricht)\s*[-_=*~ ]{2,}\s*$/i;
const OUTLOOK_RULE = /^\s*_{10,}\s*$/;
const REPLY_ABOVE = /^[\s\-#=*]*(please )?(type|write|reply) (your reply )?(above|above this line)\b.*$/i;
const ON_WROTE = /^\s*(on|el|le|am|il|op)\b[\s\S]{3,300}?\b(wrote|escribi(ó|o)|a (é|e)crit|schrieb|ha scritto|schreef)\s*:?\s*$/i;
const HEADER_LINE = /^\s*(from|de|von|sent|date|to|cc|subject|sent time|reply-to)\s*:\s*\S/i;
const SENT_FROM = /^\s*(sent from my\b|sent from (mail|outlook|yahoo mail|samsung|my)\b|sent via\b|sent with\b|get outlook for\b|get the outlook\b|sent using\b|envoy(é|e) de mon\b|gesendet von meinem\b|download outlook\b)/i;
const SIG_DELIM = /^\s*--\s?$/;
const DISCLAIMER = /^\s*(confidentiality notice|confidential(ity)? (notice|warning)|disclaimer|legal (notice|disclaimer)|this (e-?mail|message|communication)( and any (attachments|files))?( \w+)? (is|are|may|contains?|has been|was) (intended|confidential|privileged|sent)|the information (contained|in this)|if you (are not|have received this) (the )?(intended|in error)|please consider the environment|think before you print|this email has been (scanned|checked))\b/i;

/** True when line i starts a "From: ... Sent: ..." header block (needs at least one more header line close behind). */
function startsHeaderBlock(lines: string[], i: number): boolean {
  const first = lines[i];
  if (first === undefined || !/^\s*(from|de|von)\s*:\s*\S/i.test(first)) return false;
  for (let j = i + 1; j <= i + 5 && j < lines.length; j++) {
    const l = lines[j];
    if (l !== undefined && /^\s*(sent|date|to|subject|cc|envoy(é|e)|gesendet|an|betreff)\s*:/i.test(l)) return true;
  }
  return false;
}

/** True when the lines starting at i (up to 3 of them, because clients wrap long headers) form an "On ... wrote:" line. */
function startsOnWrote(lines: string[], i: number): boolean {
  const first = lines[i];
  if (first === undefined || !/^\s*(on|el|le|am|il|op)\b/i.test(first)) return false;
  for (let span = 1; span <= 3 && i + span <= lines.length; span++) {
    const joined = lines.slice(i, i + span).join(" ").replace(/\s+/g, " ");
    if (joined.length > 320) return false;
    if (ON_WROTE.test(joined)) return true;
  }
  return false;
}

export function stripQuotedText(raw: string): string {
  const original = typeof raw === "string" ? raw : "";
  const text = original.replace(/\r\n?/g, "\n").replace(/ /g, " ").replace(/​/g, "");
  const fallback = cap(tidy(text));
  if (!fallback) return "";

  const lines = text.split("\n");

  // Pass 1: find where trailing material starts (everything from that line down is not the new text).
  let cut = lines.length;
  let cutIsQuoteMarker = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (ORIGINAL_MARKER.test(line) || startsHeaderBlock(lines, i) || (OUTLOOK_RULE.test(line) && startsHeaderBlock(lines, i + 1)) || startsOnWrote(lines, i)) {
      cut = i;
      cutIsQuoteMarker = true;
      break;
    }
    if (REPLY_ABOVE.test(line) || SENT_FROM.test(line) || SIG_DELIM.test(line)) {
      cut = i;
      break;
    }
    if (DISCLAIMER.test(line) && lines.slice(0, i).some((l) => l.trim() !== "" && !l.trim().startsWith(">"))) {
      cut = i;
      break;
    }
  }

  const keep = (arr: string[]): string => tidy(arr.filter((l) => !/^\s*>/.test(l)).join("\n"));

  let result = keep(lines.slice(0, cut));

  // Bottom-posted reply: nothing above the marker, the new text sits below the quoted block.
  if (!result && cutIsQuoteMarker) {
    const below = lines.slice(cut + 1).filter((l) => !/^\s*>/.test(l) && !HEADER_LINE.test(l));
    // Stop again at a signature, device line or disclaimer inside the tail.
    const stop = below.findIndex((l) => SIG_DELIM.test(l) || SENT_FROM.test(l) || DISCLAIMER.test(l) || ON_WROTE.test(l));
    result = tidy((stop >= 0 ? below.slice(0, stop) : below).join("\n"));
  }

  return cap(result || fallback);
}
