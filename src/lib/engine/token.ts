/**
 * Reply addressing. A guest's reply-to address is a plus-address of the shared mailbox:
 *   basilbrass@gmail.com  ->  basilbrass+k<shortCode>-<idx>@gmail.com
 * The token is also written (as "ref k<shortCode>-<idx>") in the footer of every guest email, so it can be found in
 * quoted text, a subject or a header.
 */

const SHORT_RE = /^[a-z0-9]{3,12}$/;

/** "basilbrass+k3f9ab1-12@gmail.com" from base "basilbrass@gmail.com", run short code "3f9ab1" and guest idx 12. */
export function makeReplyAddress(baseAddress: string, shortCode: string, guestIdx: number): string {
  if (typeof baseAddress !== "string") throw new TypeError("makeReplyAddress: base address must be a string");
  const base = baseAddress.trim();
  const at = base.lastIndexOf("@");
  if (at < 1 || at === base.length - 1) throw new Error("makeReplyAddress: base address must look like name@domain");
  const code = String(shortCode).trim().toLowerCase();
  if (!SHORT_RE.test(code)) throw new Error("makeReplyAddress: short code must be 3 to 12 lowercase letters or digits");
  if (!Number.isInteger(guestIdx) || guestIdx < 1 || guestIdx > 999999) {
    throw new Error("makeReplyAddress: guest index must be a whole number from 1 to 999999");
  }
  const local = base.slice(0, at);
  const domain = base.slice(at + 1);
  const plus = local.indexOf("+");
  const bareLocal = plus >= 0 ? local.slice(0, plus) : local;
  if (bareLocal.length === 0) throw new Error("makeReplyAddress: base address has no local part");
  return `${bareLocal}+${tokenText(code, guestIdx)}@${domain}`;
}

/** "k3f9ab1-12": the token as it is written in a footer or reference. */
export function tokenText(shortCode: string, guestIdx: number): string {
  return `k${shortCode}-${guestIdx}`;
}

// Address form: "...+k3f9ab1-12@host". Only accepted directly after a plus and directly before an "@".
const ADDRESS_RE = /\+k([a-z0-9]{3,12})-(\d{1,6})@/i;
// Reference form: "ref k3f9ab1-12", "Ref: K3F9AB1-12", "(ref #k3f9ab1-12)".
const REF_RE = /(?<![a-z0-9])ref[\s:#=.\-]*k([a-z0-9]{3,12})-(\d{1,6})(?![a-z0-9-])/i;
// A bare token is accepted only when it is the whole text, ignoring surrounding punctuation and spaces.
const BARE_RE = /^[\s"'<>()[\]{}.,;:!?]*k([a-z0-9]{3,12})-(\d{1,6})[\s"'<>()[\]{}.,;:!?]*$/i;

/**
 * Finds { shortCode, guestIdx } in any address, header value or subject text. null when absent.
 * It never matches ordinary words: the plus-address form needs "+k...-N@", the reference form needs the word "ref",
 * and a bare token must be the whole text.
 */
export function parseReplyToken(text: string): { shortCode: string; guestIdx: number } | null {
  if (typeof text !== "string" || text.length === 0) return null;
  const t = text.length > 20000 ? text.slice(0, 20000) : text;
  const m = ADDRESS_RE.exec(t) ?? REF_RE.exec(t) ?? BARE_RE.exec(t);
  if (!m) return null;
  const guestIdx = Number.parseInt(m[2], 10);
  if (!Number.isInteger(guestIdx) || guestIdx < 1) return null;
  return { shortCode: m[1].toLowerCase(), guestIdx };
}
