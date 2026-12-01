import * as service from "@/lib/app/service";
import { getEnv } from "@/lib/env";
import { redactRunView } from "@/lib/share/redact";
import { VIEW_TOKEN_MAX_CHARS, deriveViewSecret, verifyViewToken, viewUrlFor } from "@/lib/share/token";
import { errorResponse, jsonResponse, originOf } from "../http";
import { looksLikeBadKey, resolveRunId } from "../ids";

const SHARE_HEADERS = { "x-robots-tag": "noindex, nofollow, noarchive", "referrer-policy": "no-referrer" };

const secretNow = (): string | null => {
  const e = getEnv();
  return deriveViewSecret(e.rsvpSecret, e.cronSecret);
};

/** The same answer for a malformed token, a forged one, a token of an RSVP link and a run that does not exist. */
const invalid = (): Response => errorResponse(404, "This link is not valid.", { state: "invalid" }, SHARE_HEADERS);

// ---------------------------------------------------------------- GET /api/view/[token]

export async function getShareView(_req: Request, token: string): Promise<Response> {
  if (typeof token !== "string" || token.length === 0 || token.length > VIEW_TOKEN_MAX_CHARS) return invalid();
  const secret = secretNow();
  const runId = verifyViewToken(secret, token);
  if (!runId) return invalid();
  let view;
  try {
    view = await service.getRunView(runId, { tick: true });
  } catch (e) {
    if (looksLikeBadKey(e)) return invalid();
    throw e;
  }
  if (!view) return invalid();
  if (view.run.phase === "CANCELLED") {
    return errorResponse(410, "This event was cancelled.", { state: "cancelled", eventName: view.run.eventName.replace(/\S*@\S*/g, "").trim() }, SHARE_HEADERS);
  }
  return jsonResponse({ ok: true, ...redactRunView(view, { secret }) }, 200, SHARE_HEADERS);
}

// ---------------------------------------------------------------- POST /api/events/[id]/share

export async function createShareLink(req: Request, id: string): Promise<Response> {
  const secret = secretNow();
  if (!secret) {
    return errorResponse(503, "Client links are not switched on here. Set RSVP_SECRET (or CRON_SECRET) on the server to enable them.", { state: "unavailable" });
  }
  const runId = await resolveRunId(id);
  if (!runId) return errorResponse(404, "No event was found with that id.");
  let view;
  try {
    view = await service.getRunView(runId, { tick: false });
  } catch (e) {
    if (looksLikeBadKey(e)) return errorResponse(404, "No event was found with that id.");
    throw e;
  }
  if (!view) return errorResponse(404, "No event was found with that id.");
  if (view.run.phase === "CANCELLED") return errorResponse(409, "This event was cancelled, so there is nothing to share.");
  const url = viewUrlFor(getEnv().appUrl, secret, runId) ?? viewUrlFor(originOf(req), secret, runId);
  if (!url) return errorResponse(500, "The link could not be built.");
  return jsonResponse({ ok: true, runId, url });
}
