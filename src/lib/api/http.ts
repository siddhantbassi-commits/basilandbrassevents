/**
 * Shared HTTP plumbing for the API routes: JSON responses, CORS, the "never throw" wrapper and 405 helpers.
 * Only Web Request/Response APIs are used, so handlers are trivially testable without a Next server.
 */
import type { Issue } from "@/lib/types";

export const CORS_HEADERS: Readonly<Record<string, string>> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "Content-Type, Authorization, X-Cron-Secret, Accept",
  "access-control-expose-headers": "Retry-After",
  "access-control-max-age": "86400",
};

export const INTERNAL_ERROR_MESSAGE = "Something went wrong on our side";

const CODE_FOR_STATUS: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  404: "NOT_FOUND",
  405: "METHOD_NOT_ALLOWED",
  409: "CONFLICT",
  413: "TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  422: "UNPROCESSABLE",
  429: "RATE_LIMITED",
  500: "INTERNAL_ERROR",
  503: "UNAVAILABLE",
};

function applyCommonHeaders(h: Headers): void {
  for (const [k, v] of Object.entries(CORS_HEADERS)) h.set(k, v);
  h.set("cache-control", "no-store");
  h.set("x-content-type-options", "nosniff");
}

function safeStringify(body: unknown): string {
  try {
    return JSON.stringify(body) ?? "null";
  } catch {
    return JSON.stringify({ ok: false, message: INTERNAL_ERROR_MESSAGE, errors: [] });
  }
}

export function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
  applyCommonHeaders(headers);
  if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  return new Response(safeStringify(body), { status, headers });
}

export interface ErrorExtras {
  errors?: Issue[];
  warnings?: Issue[];
  [key: string]: unknown;
}

/** Always `{ ok:false, message, errors:[Issue...] }` (plus any extras). `errors` is never empty. */
export function errorResponse(status: number, message: string, extras: ErrorExtras = {}, headers?: Record<string, string>): Response {
  const errors: Issue[] =
    extras.errors && extras.errors.length > 0
      ? extras.errors
      : [{ severity: "error", code: CODE_FOR_STATUS[status] ?? "ERROR", message }];
  const { errors: _drop, ...rest } = extras;
  void _drop;
  return jsonResponse({ ok: false, message, errors, ...rest }, status, headers);
}

export function preflightResponse(): Response {
  const headers = new Headers();
  applyCommonHeaders(headers);
  return new Response(null, { status: 204, headers });
}

/** Make sure a response produced by anything (including a service error path) carries the common headers. */
function finalise(res: Response): Response {
  try {
    applyCommonHeaders(res.headers);
    if (!res.headers.has("content-type") && res.status !== 204) res.headers.set("content-type", "application/json; charset=utf-8");
    return res;
  } catch {
    // Immutable headers (e.g. a redirect Response): rebuild.
    const headers = new Headers(res.headers);
    applyCommonHeaders(headers);
    return new Response(res.body, { status: res.status, headers });
  }
}

function logServerError(where: string, e: unknown): void {
  // Server log only; nothing from here ever reaches the response body.
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  console.error(`[api] ${where} failed: ${msg}`);
}

/** The service throws DbUnavailableError (status 503, code DB_UNAVAILABLE) when no database is configured or reachable. */
export function isDbUnavailableError(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const o = e as { name?: unknown; code?: unknown; status?: unknown };
  return o.name === "DbUnavailableError" || o.code === "DB_UNAVAILABLE" || (o.status === 503 && e instanceof Error);
}

function failureResponse(e: unknown): Response {
  if (isDbUnavailableError(e)) {
    return errorResponse(503, "The database is not available right now, so nothing can be saved or read. Please try again shortly.", {}, { "retry-after": "30" });
  }
  return errorResponse(500, INTERNAL_ERROR_MESSAGE);
}

export type PlainHandler = (req: Request) => Promise<Response> | Response;
export type IdHandler = (req: Request, id: string) => Promise<Response> | Response;
export interface IdContext {
  params: Promise<{ id: string }>;
}

/** Wrap a handler so that nothing it does can throw or leak internals. */
export function route(handler: PlainHandler): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      return finalise(await handler(req));
    } catch (e) {
      logServerError(`${req.method} ${safePath(req)}`, e);
      return failureResponse(e);
    }
  };
}

/** Same, for routes under /api/events/[id]: `params` is a Promise in current Next versions. */
export function routeWithId(handler: IdHandler): (req: Request, ctx: IdContext) => Promise<Response> {
  return async (req, ctx) => {
    try {
      const params = await ctx.params;
      const raw = params?.id;
      const id = typeof raw === "string" ? raw : "";
      return finalise(await handler(req, id));
    } catch (e) {
      logServerError(`${req.method} ${safePath(req)}`, e);
      return failureResponse(e);
    }
  };
}

function safePath(req: Request): string {
  try {
    return new URL(req.url).pathname;
  } catch {
    return "?";
  }
}

/** A handler for a method the route does not support: JSON 405 with an Allow header. */
export function methodNotAllowed(allowed: string[]): (req: Request) => Response {
  const allow = [...new Set([...allowed, "OPTIONS"])].join(", ");
  return (req) =>
    finalise(
      errorResponse(405, `Method ${req.method} is not allowed on this endpoint. Use: ${allow}.`, {}, { allow }),
    );
}

export const preflight = (): Response => preflightResponse();

/** Public origin for building absolute links, honouring the usual proxy headers. */
export function originOf(req: Request): string {
  try {
    const url = new URL(req.url);
    const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || url.host;
    const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "");
    if (!/^[A-Za-z0-9.:\-[\]]+$/.test(host) || !/^https?$/.test(proto)) return url.origin;
    return `${proto}://${host}`;
  } catch {
    return "";
  }
}

export function queryOf(req: Request): URLSearchParams {
  try {
    return new URL(req.url).searchParams;
  } catch {
    return new URLSearchParams();
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
