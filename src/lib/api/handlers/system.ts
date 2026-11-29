import { createHash, timingSafeEqual } from "node:crypto";
import * as service from "@/lib/app/service";
import { buildOpenApiDocument } from "../openapi";
import { errorResponse, jsonResponse, originOf, queryOf } from "../http";

const sha = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time string comparison (both sides are hashed first so lengths do not leak). */
export function secretsMatch(given: string | null | undefined, expected: string | undefined): boolean {
  if (!expected || !given) return false;
  return timingSafeEqual(sha(given), sha(expected));
}

export function presentedSecret(req: Request): string | null {
  const header = req.headers.get("x-cron-secret");
  if (header) return header.trim();
  const auth = req.headers.get("authorization");
  const m = auth ? /^Bearer\s+(.+)$/i.exec(auth.trim()) : null;
  return m?.[1]?.trim() ?? null;
}

export async function workerTick(req: Request): Promise<Response> {
  if (!secretsMatch(presentedSecret(req), process.env.CRON_SECRET)) {
    return errorResponse(401, "Unauthorized. Send the worker secret in the x-cron-secret header or as Authorization: Bearer <secret>.", {}, { "www-authenticate": "Bearer" });
  }
  const runId = queryOf(req).get("runId") ?? queryOf(req).get("run_id") ?? undefined;
  const summary = await service.tick(runId?.trim() || undefined);
  return jsonResponse({ ok: true, ...summary });
}

export async function healthCheck(): Promise<Response> {
  const commit = process.env.VERCEL_GIT_COMMIT_SHA ?? null;
  try {
    const h = await service.health();
    return jsonResponse({ ...h, commit: commit ?? h.commit ?? null, service: "basilandbrassevents", time: new Date().toISOString() });
  } catch {
    // Still 200: the process is up. Say plainly what we could not check.
    return jsonResponse({
      ok: false,
      degraded: true,
      db: false,
      ai: false,
      mail: { mode: "sandbox", smtp: false, imap: false },
      commit,
      service: "basilandbrassevents",
      time: new Date().toISOString(),
      problems: ["The service layer could not report its health."],
    });
  }
}

export function openApi(req: Request): Response {
  return jsonResponse(buildOpenApiDocument(originOf(req)));
}
