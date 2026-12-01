/**
 * The guest RSVP link token. Pure helpers, no I/O, no clock.
 *
 * A token is stateless: base64url(`${runId}.${guestId}`) + "." + the first 22 characters of
 * base64url(HMAC-SHA256(secret, `${runId}.${guestId}`)). Nothing is stored, so a link works for as long as the run does
 * (the page itself refuses once the run is closed). The secret is RSVP_SECRET, else a derivation of CRON_SECRET; with
 * neither set the feature is off: no link in any email, and the page says it is unavailable.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const RSVP_SIG_CHARS = 22;
/** Longer than any real token (a UUID, a guest id of a few dozen characters and a signature). Anything bigger is refused unread. */
export const RSVP_TOKEN_MAX_CHARS = 640;
const GUEST_ID_MAX_BYTES = 200;
const RUN_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

const b64url = (buf: Buffer): string => buf.toString("base64url");

/** RSVP_SECRET if set, else SHA-256 of "rsvp:v1:" + CRON_SECRET, else null (feature off). Never logs or returns the inputs. */
export function deriveRsvpSecret(rsvpSecret: string | null | undefined, cronSecret: string | null | undefined): string | null {
  const direct = (rsvpSecret ?? "").trim();
  if (direct) return direct;
  const cron = (cronSecret ?? "").trim();
  if (!cron) return null;
  return createHash("sha256").update(`rsvp:v1:${cron}`).digest("hex");
}

function signature(secret: string, payload: string): string {
  return b64url(createHmac("sha256", secret).update(payload).digest()).slice(0, RSVP_SIG_CHARS);
}

/** Makes a token for one guest of one run. Returns null for an unusable secret, run id or guest id (never throws). */
export function makeRsvpToken(secret: string | null | undefined, runId: string, guestId: string): string | null {
  if (!secret || typeof runId !== "string" || typeof guestId !== "string") return null;
  if (!RUN_ID_RE.test(runId) || guestId === "" || Buffer.byteLength(guestId, "utf8") > GUEST_ID_MAX_BYTES) return null;
  if (Buffer.from(guestId, "utf8").toString("utf8") !== guestId) return null; // lone surrogates cannot survive the round trip
  const payload = `${runId.toLowerCase()}.${guestId}`;
  return `${b64url(Buffer.from(payload, "utf8"))}.${signature(secret, payload)}`;
}

/** The run and guest a token names, or null when it is malformed, oversize, tampered with or signed with another secret. */
export function verifyRsvpToken(secret: string | null | undefined, token: unknown): { runId: string; guestId: string } | null {
  if (!secret || typeof token !== "string" || token.length < 30 || token.length > RSVP_TOKEN_MAX_CHARS) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || token.indexOf(".", dot + 1) !== -1) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!B64URL_RE.test(body) || sig.length !== RSVP_SIG_CHARS || !B64URL_RE.test(sig)) return null;
  let payload: string;
  try {
    payload = Buffer.from(body, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const split = payload.indexOf(".");
  if (split !== 36) return null;
  const runId = payload.slice(0, split);
  const guestId = payload.slice(split + 1);
  if (!RUN_ID_RE.test(runId) || guestId === "" || payload.includes("�")) return null;
  const want = Buffer.from(signature(secret, payload), "utf8");
  const got = Buffer.from(sig, "utf8");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return { runId, guestId };
}

/** `${APP_URL}/rsvp/${token}`, or null when there is no usable absolute http(s) APP_URL, no secret or no valid ids. */
export function rsvpUrlFor(appUrl: string | null | undefined, secret: string | null | undefined, runId: string, guestId: string): string | null {
  const base = (appUrl ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/i.test(base)) return null;
  const token = makeRsvpToken(secret, runId, guestId);
  return token ? `${base}/rsvp/${token}` : null;
}
