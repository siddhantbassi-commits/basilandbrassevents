import * as service from "@/lib/app/service";
import type { IngestInput } from "@/lib/app/service";
import { clientKey } from "../client-key";
import { errorResponse, isRecord, jsonResponse, originOf, queryOf } from "../http";
import { looksLikeBadKey, resolveRunId } from "../ids";

const MAX_BODY_BYTES = 256 * 1024;
const MAX_REPLY_CHARS = 50_000;

function notFound(): Response {
  return errorResponse(404, "No event was found with that id. Use the runId returned when the roster was uploaded (or an event id such as EV-01).");
}

type Fields = Record<string, unknown>;

/** Read a small request body as a flat field map: JSON, form-urlencoded, multipart text fields, or plain text (= the reply body). */
async function readFields(req: Request): Promise<{ ok: true; fields: Fields } | { ok: false; res: Response }> {
  const declared = Number(req.headers.get("content-length"));
  if (req.headers.get("content-length") !== null && Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return { ok: false, res: errorResponse(413, "The request body is too large for this endpoint (limit 256 KB).") };
  }
  const mime = (req.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const query = queryOf(req);
  const fromQuery: Fields = {};
  for (const [k, v] of query.entries()) fromQuery[k] = v;

  if (mime.startsWith("multipart/form-data")) {
    try {
      const form = await req.formData();
      const f: Fields = { ...fromQuery };
      for (const [k, v] of form.entries()) if (typeof v === "string") f[k] = v;
      return { ok: true, fields: f };
    } catch {
      return { ok: false, res: errorResponse(400, "The multipart body could not be read.") };
    }
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { ok: false, res: errorResponse(400, "The request body could not be read.") };
  }
  if (text.length > MAX_BODY_BYTES) return { ok: false, res: errorResponse(413, "The request body is too large for this endpoint (limit 256 KB).") };
  if (text.trim() === "") return { ok: false, res: errorResponse(400, "The request body is empty. Send JSON such as { \"guest_id\": \"G001\", \"body\": \"Yes, I'll be there\" }.") };

  if (mime === "application/x-www-form-urlencoded") {
    return { ok: true, fields: { ...fromQuery, ...Object.fromEntries(new URLSearchParams(text).entries()) } };
  }
  if (mime === "text/plain" && !text.trimStart().startsWith("{")) {
    return { ok: true, fields: { ...fromQuery, body: text } };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) return { ok: false, res: errorResponse(400, "The JSON body must be an object.") };
    return { ok: true, fields: { ...fromQuery, ...parsed } };
  } catch {
    return { ok: false, res: errorResponse(400, "The request body is not valid JSON.") };
  }
}

function pickString(f: Fields, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = f[k];
    if (typeof v === "string" && v.trim() !== "") return v;
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return undefined;
}

function pickHeaders(f: Fields): Record<string, string> | undefined {
  const h = f.headers;
  if (!isRecord(h)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) if (typeof v === "string" && k.length <= 100) out[k] = v.slice(0, 1000);
  return Object.keys(out).length > 0 ? out : undefined;
}

function pickTime(f: Fields): number | undefined {
  for (const k of ["at", "at_ms", "timestamp", "received_at", "receivedAt"]) {
    const v = f[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return Math.trunc(v);
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) return Math.trunc(n);
      const d = Date.parse(v);
      if (Number.isFinite(d)) return d;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- POST /api/events/[id]/replies

export async function postReply(req: Request, id: string): Promise<Response> {
  const runId = await resolveRunId(id);
  if (!runId) return notFound();
  const read = await readFields(req);
  if (!read.ok) return read.res;
  const f = read.fields;

  const guestId = pickString(f, ["guest_id", "guestId", "guest"]);
  const from = pickString(f, ["from", "sender", "from_email", "fromEmail", "email"]);
  const to = pickString(f, ["to", "recipient"]);
  const subject = pickString(f, ["subject"]);
  const rawBody = ["body", "text", "message", "content", "reply", "reply_text", "plain"].map((k) => f[k]).find((v) => typeof v === "string") as string | undefined;

  if (!guestId && !from && !to && !subject) {
    return errorResponse(400, "Say who the reply is from: send guest_id (for example \"G001\"), or from (the sender's email address).");
  }
  if (rawBody === undefined || rawBody.trim() === "") {
    return errorResponse(400, "The reply needs text. Send it as body (also accepted: text, message).");
  }
  if (rawBody.length > MAX_REPLY_CHARS) return errorResponse(413, "The reply text is too long (limit 50,000 characters).");

  const input: IngestInput = {
    guestId: guestId?.trim(),
    from: from?.trim(),
    to: to?.trim(),
    subject,
    body: rawBody,
    messageId: pickString(f, ["message_id", "messageId", "messageID"]),
    inReplyTo: pickString(f, ["in_reply_to", "inReplyTo"]),
    headers: pickHeaders(f),
    clientKey: clientKey(req),
    at: pickTime(f),
  };
  let result;
  try {
    result = await service.ingestReply(runId, input);
  } catch (e) {
    if (looksLikeBadKey(e)) return notFound();
    throw e;
  }
  if (!result.ok) return errorResponse(result.status, result.message);
  return jsonResponse(result, 200);
}

// ---------------------------------------------------------------- close / cancel / override

function failureStatus(message: string | undefined): 400 | 404 | 409 {
  const m = message ?? "";
  if (/not found|no such|unknown|does not exist/i.test(m)) return 404;
  if (/\b(required|must be|invalid|at least)\b/i.test(m)) return 400;
  return 409;
}

async function simpleAction(
  id: string,
  call: (runId: string) => Promise<{ ok: boolean; message?: string }>,
  doneMessage: string,
  req: Request,
): Promise<Response> {
  const runId = await resolveRunId(id);
  if (!runId) return notFound();
  let res;
  try {
    res = await call(runId);
  } catch (e) {
    if (looksLikeBadKey(e)) return notFound();
    throw e;
  }
  if (!res.ok) return errorResponse(failureStatus(res.message), res.message ?? "That action could not be completed.");
  const origin = originOf(req);
  return jsonResponse({ ok: true, runId, message: res.message ?? doneMessage, links: { view: `${origin}/api/events/${runId}`, final: `${origin}/api/events/${runId}/final` } });
}

export function closeEvent(req: Request, id: string): Promise<Response> {
  return simpleAction(id, (runId) => service.closeRunNow(runId), "The window was closed and the final headcount was sent to the host.", req);
}

export function cancelEvent(req: Request, id: string): Promise<Response> {
  return simpleAction(id, (runId) => service.cancelRun(runId), "The run was cancelled. No further emails will be sent.", req);
}

export async function overrideGuest(req: Request, id: string): Promise<Response> {
  const runId = await resolveRunId(id);
  if (!runId) return notFound();
  const read = await readFields(req);
  if (!read.ok) return read.res;
  const f = read.fields;
  const guestId = pickString(f, ["guest_id", "guestId", "guest"]);
  if (!guestId) return errorResponse(400, "guest_id is required (for example \"G004\").");
  const seatsRaw = f.seats ?? f.seat ?? f.count;
  const seats = typeof seatsRaw === "number" ? seatsRaw : typeof seatsRaw === "string" && seatsRaw.trim() !== "" ? Number(seatsRaw) : NaN;
  if (!Number.isInteger(seats) || seats < 0 || seats > 1000) {
    return errorResponse(400, "seats must be a whole number from 0 to 1000 (the guest plus any plus-ones).");
  }
  const reason = (pickString(f, ["reason", "note"]) ?? "Host override via API").slice(0, 500);
  let res;
  try {
    res = await service.hostOverride(runId, guestId.trim(), seats, reason);
  } catch (e) {
    if (looksLikeBadKey(e)) return notFound();
    throw e;
  }
  if (!res.ok) return errorResponse(failureStatus(res.message), res.message ?? "That override could not be applied.");
  return jsonResponse({ ok: true, runId, guestId: guestId.trim(), seats, reason, message: res.message ?? "The host override was recorded." });
}

// ---------------------------------------------------------------- POST /api/events/[id]/checkin (event-night check-in)

/** `true`/`false` or the strings "true"/"false"/"yes"/"no"/"1"/"0"; anything else is undefined. */
function pickBoolean(f: Fields, keys: string[]): boolean | undefined {
  for (const k of keys) {
    const v = f[k];
    if (typeof v === "boolean") return v;
    if (typeof v === "string") {
      const t = v.trim().toLowerCase();
      if (["true", "yes", "y", "1"].includes(t)) return true;
      if (["false", "no", "n", "0"].includes(t)) return false;
    }
  }
  return undefined;
}

export async function checkInGuest(req: Request, id: string): Promise<Response> {
  const runId = await resolveRunId(id);
  if (!runId) return notFound();
  const read = await readFields(req);
  if (!read.ok) return read.res;
  const f = read.fields;
  const guestId = pickString(f, ["guest_id", "guestId", "guest"]);
  if (!guestId) return errorResponse(400, "guest_id is required (for example \"G004\"): say which guest arrived.");

  // arrived: a whole number of people; or present: true = everyone in the party, false = nobody.
  let arrived: number | "all" | undefined;
  const raw = f.arrived ?? f.count;
  if (raw !== undefined && raw !== null && !(typeof raw === "string" && raw.trim() === "")) {
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > 1000) {
      return errorResponse(422, "arrived must be a whole number of people, 0 or more (at most the seats the party holds).");
    }
    arrived = n;
  } else {
    const present = pickBoolean(f, ["present", "here", "all"]);
    if (present !== undefined) arrived = present ? "all" : 0;
  }
  if (arrived === undefined) {
    return errorResponse(422, "Send arrived (a whole number of people) or present (true = the whole party is here, false = nobody).");
  }
  const reason = pickString(f, ["reason", "note"])?.slice(0, 300);

  let res;
  try {
    res = await service.checkIn(runId, guestId.trim(), arrived, { reason });
  } catch (e) {
    if (looksLikeBadKey(e)) return notFound();
    throw e;
  }
  if (!res.ok) return errorResponse(res.status, res.message);
  return jsonResponse({
    ok: true, guestId: res.guestId, name: res.name, arrived: res.arrived, seats: res.seats, changed: res.changed,
    totalArrived: res.totalArrived, totalExpected: res.totalExpected,
  });
}
