import * as service from "@/lib/app/service";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

export function isUuid(id: string): boolean {
  return UUID_RE.test(id);
}

/**
 * Turn the `[id]` path segment into a run id.
 *  - a UUID is a run id and goes straight to the service (which validates it again);
 *  - something that looks like an event id ("EV-01") resolves to the NEWEST run of that event id (uploads can be repeated);
 *  - anything else (path tricks, huge strings, control characters) is null, so the route answers 404 and the database
 *    never sees it.
 */
export async function resolveRunId(id: string): Promise<string | null> {
  if (isUuid(id)) return id;
  if (!EVENT_ID_RE.test(id)) return null;
  try {
    const runs = await service.listRuns({ limit: 200, tick: false });
    const wanted = id.toLowerCase();
    const matches = runs.filter((r) => r.eventId.toLowerCase() === wanted).sort((a, b) => b.startedAt - a.startedAt);
    return matches[0]?.runId ?? null;
  } catch {
    return null;
  }
}

/** Database complaints about a malformed key are "not found" for the caller, never a 500. */
export function looksLikeBadKey(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /invalid input syntax|invalid uuid|malformed|22P02/i.test(msg);
}
