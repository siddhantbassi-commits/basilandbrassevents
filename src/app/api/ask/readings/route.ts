import * as service from "@/lib/app/service";
import { errorResponse, jsonResponse, methodNotAllowed, preflight, route } from "@/lib/api/http";
import { resolveRunId } from "@/lib/api/ids";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/ask/readings?run=<runId or event id>
 * Read-only. What was understood from each guest reply (intent, seats, dietary, confidence, source) and the host's
 * hand-made decisions, taken from the audit log. Feeds "Why this number". Nothing here can change a run.
 */
export const GET = route(async (req) => {
  const raw = new URL(req.url).searchParams.get("run") ?? "";
  const runId = await resolveRunId(raw.trim());
  if (!runId) return errorResponse(404, "No event was found with that id.");
  const audit = await service.getAudit(runId, 1000);
  if (!audit) return errorResponse(404, "No event was found with that id.");

  const readings = audit
    .filter((a) => a.action === "REPLY_READ")
    .map((a) => {
      const d = a.detail as Record<string, unknown>;
      return {
        messageId: typeof d.messageId === "string" ? d.messageId : null,
        guestId: a.guestId,
        at: a.at,
        source: a.actor === "gemini" || a.actor === "api" ? a.actor : "rules",
        intent: typeof d.intent === "string" ? d.intent : "UNCLEAR",
        extraSeats: typeof d.extraSeats === "number" ? d.extraSeats : null,
        extraSeatsAmbiguous: d.extraSeatsAmbiguous === true,
        confidence: typeof d.confidence === "number" ? d.confidence : null,
        dietary: Array.isArray(d.dietary) ? d.dietary : [],
        model: typeof d.model === "string" ? d.model : null,
        afterClarification: d.afterClarification === true,
        rationale: a.reason ?? "",
      };
    })
    .reverse();

  const decisions = audit
    .filter((a) => ["HOST_OVERRIDE", "DO_NOT_CONTACT_SET", "DO_NOT_CONTACT_CLEARED", "REPLY_LATE", "AUTO_REPLY_IGNORED", "BOUNCE_RECORDED"].includes(a.action))
    .map((a) => ({ guestId: a.guestId, at: a.at, action: a.action, reason: a.reason ?? "", actor: a.actor, seats: typeof a.detail.seats === "number" ? a.detail.seats : null }))
    .reverse();

  return jsonResponse({ ok: true, runId, readings, decisions });
});

export const OPTIONS = preflight;
export const POST = methodNotAllowed(["GET"]);
export const PUT = methodNotAllowed(["GET"]);
export const PATCH = methodNotAllowed(["GET"]);
export const DELETE = methodNotAllowed(["GET"]);
