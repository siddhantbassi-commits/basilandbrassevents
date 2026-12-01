import * as service from "@/lib/app/service";
import { clientKey } from "../client-key";
import { errorResponse, isRecord, jsonResponse } from "../http";
import { RSVP_TOKEN_MAX_CHARS } from "@/lib/rsvp/token";

const MAX_BODY_BYTES = 8 * 1024;

/** Same answer for a malformed token, a forged one and a token of a run that does not exist: nothing about runs is revealed. */
const notFound = (): Response =>
  errorResponse(404, "This link is not valid. Please use the link in your invitation email, or simply reply to that email.", { state: "invalid" });

const tokenOk = (t: string): boolean => typeof t === "string" && t.length > 0 && t.length <= RSVP_TOKEN_MAX_CHARS;

// ---------------------------------------------------------------- GET /api/rsvp/[token]

export async function getRsvp(_req: Request, token: string): Promise<Response> {
  if (!tokenOk(token)) return notFound();
  const s = await service.getRsvpState(token);
  if (s.state === "invalid") return notFound();
  if (s.state === "unavailable") return errorResponse(503, s.message ?? "Online answers are not available.", { state: "unavailable" });
  return jsonResponse(s, 200);
}

// ---------------------------------------------------------------- POST /api/rsvp/[token]

export async function postRsvp(req: Request, token: string): Promise<Response> {
  if (!tokenOk(token)) return notFound();
  const declared = Number(req.headers.get("content-length"));
  if (req.headers.get("content-length") !== null && Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return errorResponse(413, "That answer is too large.");
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    return errorResponse(400, "Your answer could not be read.");
  }
  if (text.length > MAX_BODY_BYTES) return errorResponse(413, "That answer is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return errorResponse(400, "Your answer was not valid JSON.");
  }
  if (!isRecord(body)) return errorResponse(400, "Your answer must be a JSON object.");

  const r = await service.submitRsvp(token, body, { clientKey: clientKey(req) });
  if (r.ok) return jsonResponse(r, 200);
  if (r.status === 404) return notFound();
  return errorResponse(r.status, r.message, { errors: r.errors, state: r.state, ...(r.lateMessage ? { lateMessage: r.lateMessage } : {}) }, r.status === 429 ? { "retry-after": "30" } : undefined);
}

// ---------------------------------------------------------------- GET /api/rsvp/[token]/calendar

/** The guest's calendar file. A bad token, a cancelled event and an event with no date are all the same plain 404. */
export async function getRsvpCalendar(_req: Request, token: string): Promise<Response> {
  if (!tokenOk(token)) return notFound();
  const r = await service.getRsvpCalendar(token);
  if (!r.ok) return r.status === 503 ? errorResponse(503, "Online answers are not available.", { state: "unavailable" }) : notFound();
  return new Response(r.content, {
    status: 200,
    headers: {
      "content-type": "text/calendar; charset=utf-8; method=PUBLISH",
      "content-disposition": `attachment; filename="${r.filename}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "access-control-allow-origin": "*",
    },
  });
}
