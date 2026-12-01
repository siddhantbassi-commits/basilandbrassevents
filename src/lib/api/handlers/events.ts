import * as service from "@/lib/app/service";
import type { Issue } from "@/lib/types";
import { clientKey } from "../client-key";
import { errorResponse, jsonResponse, originOf, queryOf } from "../http";
import { looksLikeBadKey, resolveRunId } from "../ids";
import { parseFinalEmail } from "../final-email";
import { readIntake } from "../intake";
import { flatSummary, secondsRemaining } from "../run-summary";

function notFound(what = "event"): Response {
  return errorResponse(404, `No ${what} was found with that id. Use the runId returned when the roster was uploaded (or an event id such as EV-01).`);
}

function linksFor(origin: string, runId: string) {
  return {
    view: `${origin}/api/events/${runId}`,
    final: `${origin}/api/events/${runId}/final`,
    messages: `${origin}/api/events/${runId}/messages`,
  };
}

function flag(v: string | null, dflt: boolean): boolean {
  if (v === null) return dflt;
  return !/^(0|false|no|off)$/i.test(v.trim());
}

/** Run a service call keyed by run id; a database complaint about a malformed key is "not found". */
async function guarded<T>(call: () => Promise<T | null>): Promise<T | null> {
  try {
    return await call();
  } catch (e) {
    if (looksLikeBadKey(e)) return null;
    throw e;
  }
}

// ---------------------------------------------------------------- POST /api/events (and /api/upload, /api/rosters)

export async function createEvent(req: Request): Promise<Response> {
  const intake = await readIntake(req);
  if (!intake.ok) return errorResponse(intake.status, intake.message, { errors: intake.errors, hostNotified: false });

  const result = await service.submitRoster({
    bytes: intake.bytes,
    filename: intake.filename,
    source: "api",
    clientKey: clientKey(req),
    mailMode: intake.mailMode,
    clockSpeed: intake.clockSpeed,
  });

  if (!result.ok) {
    const headers = result.status === 429 ? { "retry-after": "60" } : undefined;
    return errorResponse(result.status, result.message, { errors: result.errors, warnings: result.warnings, hostNotified: result.hostNotified }, headers);
  }
  const origin = originOf(req);
  return jsonResponse(
    {
      ok: true,
      runId: result.runId,
      eventId: result.eventId,
      guestCount: result.guestCount,
      warnings: result.warnings,
      firstEmailsSent: result.firstEmailsSent,
      mailMode: result.mailMode,
      links: linksFor(origin, result.runId),
    },
    201,
    { location: `${origin}/api/events/${result.runId}` },
  );
}

// ---------------------------------------------------------------- POST /api/validate

function statusForIssues(errors: Issue[]): 400 | 413 | 415 | 422 {
  const codes = new Set(errors.map((e) => e.code));
  if (codes.has("TOO_LARGE")) return 413;
  if (codes.has("NOT_XLSX")) return 415;
  if (codes.has("EMPTY_FILE")) return 400;
  return 422;
}

export async function validateRoster(req: Request): Promise<Response> {
  const intake = await readIntake(req);
  if (!intake.ok) return errorResponse(intake.status, intake.message, { errors: intake.errors, hostNotified: false });
  const report = await service.validateOnly(intake.bytes);
  if (report.ok) {
    return jsonResponse({ ok: true, valid: true, eventId: report.eventId, guestCount: report.guestCount, errors: [], warnings: report.warnings, ...(report.details ? { details: report.details } : {}) });
  }
  const errors = report.errors.length > 0 ? report.errors : [{ severity: "error" as const, code: "INVALID_ROSTER", message: "The roster could not be validated." }];
  const first = errors[0];
  const message = errors.length > 1 ? `${first?.message ?? "The roster has problems."} (${errors.length} problems found in total.)` : first?.message ?? "The roster has problems.";
  return errorResponse(statusForIssues(errors), message, { errors, warnings: report.warnings, valid: false, eventId: report.eventId, hostNotified: false });
}

// ---------------------------------------------------------------- GET /api/events

export async function listEvents(req: Request): Promise<Response> {
  const q = queryOf(req);
  const rawLimit = Number(q.get("limit") ?? "50");
  const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.trunc(rawLimit))) : 50;
  const events = await service.listRuns({ limit, tick: flag(q.get("tick"), true) });
  return jsonResponse({ ok: true, count: events.length, events });
}

// ---------------------------------------------------------------- GET /api/events/[id]

export async function getEvent(req: Request, id: string): Promise<Response> {
  const runId = await resolveRunId(id);
  if (!runId) return notFound();
  const tick = flag(queryOf(req).get("tick"), true);
  const view = await guarded(() => service.getRunView(runId, { tick }));
  if (!view) return notFound();
  const flat = flatSummary(view);
  return jsonResponse({ ok: true, ...flat, ...view, summary: flat, links: linksFor(originOf(req), runId) });
}

// ---------------------------------------------------------------- GET /api/events/[id]/final

export async function getFinalHeadcount(req: Request, id: string): Promise<Response> {
  const runId = await resolveRunId(id);
  if (!runId) return notFound();
  const tick = flag(queryOf(req).get("tick"), true);
  const res = await guarded(() => service.getFinal(runId, { tick }));
  if (!res) return notFound();

  if (!res.closed) {
    const view = await guarded(() => service.getRunView(runId, { tick: false }));
    if (!view) return notFound();
    return jsonResponse({
      ok: true,
      runId,
      closed: false,
      status: view.run.phase,
      closesAt: view.run.closesAt,
      secondsRemaining: secondsRemaining(view.run.closesAt, view.now, view.run.clockSpeed),
    });
  }

  const f = res.final;
  const parsed = parseFinalEmail(f.finalEmail.body);
  return jsonResponse({
    ok: true,
    runId,
    closed: true,
    subject: f.finalEmail.subject,
    body: f.finalEmail.body,
    lines: parsed.lines,
    totalHeadcount: parsed.totalHeadcount ?? f.totalHeadcount,
    dietary: parsed.dietary,
    escalations: f.escalations.map((e) => ({ guestId: e.guestId, subject: e.subject, body: e.body })),
  });
}

// ---------------------------------------------------------------- GET /api/events/[id]/messages

export async function getEventMessages(req: Request, id: string): Promise<Response> {
  const runId = await resolveRunId(id);
  if (!runId) return notFound();
  const q = queryOf(req);
  const dirRaw = q.get("direction")?.trim().toUpperCase();
  if (dirRaw && dirRaw !== "OUT" && dirRaw !== "IN") return errorResponse(400, "direction must be OUT or IN.");
  const guestId = q.get("guest_id") ?? q.get("guestId") ?? undefined;
  const messages = await guarded(() =>
    service.getMessages(runId, { direction: dirRaw as "OUT" | "IN" | undefined, guestId: guestId?.trim() || undefined, html: q.get("html") === "1" }),
  );
  if (!messages) return notFound();
  return jsonResponse({ ok: true, runId, count: messages.length, messages });
}
