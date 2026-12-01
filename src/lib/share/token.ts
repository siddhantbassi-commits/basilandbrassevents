/**
 * The read-only client view link token. Pure helpers, no I/O, no clock.
 *
 * Same approach as the guest RSVP token (src/lib/rsvp/token.ts): stateless HMAC-SHA256, the same secret
 * (RSVP_SECRET, else a derivation of CRON_SECRET, else the feature is off) and a constant-time compare. The differences
 * that matter: the signed payload carries the label "view:v1", so a signature made for an RSVP link can never verify here
 * and vice versa, and it is bound to the run only (never to a guest). A token is `base64url(runId)` + "." + the first 22
 * characters of base64url(HMAC-SHA256(secret, "view:v1:" + runId)). A link works for as long as the run exists (the page
 * says so when the run is cancelled).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { deriveRsvpSecret } from "../rsvp/token";

export const VIEW_LABEL = "view:v1";
export const VIEW_SIG_CHARS = 22;
/** A UUID in base64url is 48 characters, plus a dot and the signature. Anything bigger is refused unread. */
export const VIEW_TOKEN_MAX_CHARS = 120;
const RUN_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

/** The same secret as the RSVP link. Null means the feature is off. Never logs or returns the inputs. */
export const deriveViewSecret = deriveRsvpSecret;

function signature(secret: string, runId: string): string {
  return createHmac("sha256", secret).update(`${VIEW_LABEL}:${runId}`).digest("base64url").slice(0, VIEW_SIG_CHARS);
}

/** A token for one run, or null for an unusable secret or run id (never throws). */
export function makeViewToken(secret: string | null | undefined, runId: string): string | null {
  if (!secret || typeof runId !== "string" || !RUN_ID_RE.test(runId)) return null;
  const id = runId.toLowerCase();
  return `${Buffer.from(id, "utf8").toString("base64url")}.${signature(secret, id)}`;
}

/** The run a token names, or null when it is malformed, oversize, tampered with or signed with another secret or label. */
export function verifyViewToken(secret: string | null | undefined, token: unknown): string | null {
  if (!secret || typeof token !== "string" || token.length < 30 || token.length > VIEW_TOKEN_MAX_CHARS) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!B64URL_RE.test(body) || sig.length !== VIEW_SIG_CHARS || !B64URL_RE.test(sig)) return null;
  let runId: string;
  try {
    runId = Buffer.from(body, "base64url").toString("utf8");
  } catch {
    return null;
  }
  if (!RUN_ID_RE.test(runId) || runId !== runId.toLowerCase()) return null;
  const want = Buffer.from(signature(secret, runId), "utf8");
  const got = Buffer.from(sig, "utf8");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return runId;
}

/** `${base}/view/${token}`, or null when there is no absolute http(s) base, no secret or no valid run id. */
export function viewUrlFor(base: string | null | undefined, secret: string | null | undefined, runId: string): string | null {
  const b = (base ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/i.test(b)) return null;
  const token = makeViewToken(secret, runId);
  return token ? `${b}/view/${token}` : null;
}
