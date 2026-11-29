/** Email address helpers shared by validation, the mail layer and the API. */

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

export function normaliseEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function isValidEmail(raw: unknown): boolean {
  const e = normaliseEmail(raw);
  return e.length <= 254 && EMAIL_RE.test(e);
}

/** Domains that can never receive real mail. Mail to them is stored in the Mail Room (status "sandboxed") and never sent. */
const RESERVED_DOMAINS = ["example.com", "example.org", "example.net", "test", "invalid", "localhost", "example"];

export function isSandboxAddress(email: string): boolean {
  const domain = normaliseEmail(email).split("@")[1] ?? "";
  if (!domain) return true;
  return RESERVED_DOMAINS.some((d) => domain === d || domain.endsWith("." + d));
}
