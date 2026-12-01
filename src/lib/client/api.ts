"use client";
/**
 * Typed browser helpers for the REST API. The ONLY way UI code should talk to the server from the browser.
 * Browser-safe: imports types only. Every function resolves (never throws): failures come back as { ok:false, ... }.
 */
import type { EventDetails, Issue, MailMode, MessageRecord, RunSummary, RunView } from "@/lib/types";

export type ApiFail = { ok: false; status: number; message: string; errors: Issue[]; warnings: Issue[]; hostNotified?: boolean };
export type ApiOk<T> = { ok: true } & T;
export type ApiResult<T> = ApiOk<T> | ApiFail;

async function call<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, { cache: "no-store", ...init });
    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      /* non-JSON body */
    }
    if (res.ok && body.ok !== false) return body as unknown as ApiOk<T>;
    return {
      ok: false,
      status: res.status,
      message: typeof body.message === "string" ? body.message : `The server answered ${res.status}.`,
      errors: Array.isArray(body.errors) ? (body.errors as Issue[]) : [],
      warnings: Array.isArray(body.warnings) ? (body.warnings as Issue[]) : [],
      hostNotified: typeof body.hostNotified === "boolean" ? body.hostNotified : undefined,
    };
  } catch {
    return { ok: false, status: 0, message: "Could not reach the server. Check your connection and try again.", errors: [], warnings: [] };
  }
}

const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export interface UploadOk { runId: string; eventId: string; guestCount: number; warnings: Issue[]; firstEmailsSent: number; mailMode: MailMode }
export interface ValidateOk { valid: true; eventId?: string; guestCount?: number; errors: Issue[]; warnings: Issue[]; details?: EventDetails }

function fileForm(file: Blob, extra?: { mailMode?: MailMode; clockSpeed?: number }): FormData {
  const fd = new FormData();
  fd.append("file", file, (file as File).name || "roster.xlsx");
  if (extra?.mailMode) fd.append("mail_mode", extra.mailMode);
  if (extra?.clockSpeed && extra.clockSpeed > 1) fd.append("clock_speed", String(extra.clockSpeed));
  return fd;
}

/** Checks a roster and sends nothing. */
export const validateRoster = (file: Blob) => call<ValidateOk>("/api/validate", { method: "POST", body: fileForm(file) });
/** Uploads a roster: validates, creates the run, sends the first emails. */
export const uploadRoster = (file: Blob, opts?: { mailMode?: MailMode; clockSpeed?: number }) =>
  call<UploadOk>("/api/events", { method: "POST", body: fileForm(file, opts) });

/** A RunView plus the API's flat convenience block. */
export type RunViewResponse = RunView & { ok: true };
export const fetchRun = (runId: string, tick = true) => call<RunView>(`/api/events/${encodeURIComponent(runId)}?tick=${tick ? 1 : 0}`);
export const fetchRuns = (limit = 50) => call<{ count: number; events: RunSummary[] }>(`/api/events?limit=${limit}`);
export const fetchMessages = (runId: string, f?: { direction?: "OUT" | "IN"; guestId?: string; html?: boolean }) => {
  const q = new URLSearchParams();
  if (f?.direction) q.set("direction", f.direction);
  if (f?.guestId) q.set("guest_id", f.guestId);
  if (f?.html) q.set("html", "1");
  return call<{ runId: string; count: number; messages: MessageRecord[] }>(`/api/events/${encodeURIComponent(runId)}/messages?${q}`);
};
export interface FinalClosed {
  runId: string; closed: true; subject: string; body: string;
  lines: { guestId: string; status: string; seats: number }[];
  totalHeadcount: number; dietary: Record<string, number>;
  escalations: { guestId: string; subject: string; body: string }[];
}
export interface FinalOpen { runId: string; closed: false; closesAt: number; secondsRemaining: number }
export const fetchFinal = (runId: string) => call<FinalClosed | FinalOpen>(`/api/events/${encodeURIComponent(runId)}/final`);

/** Simulate or deliver a guest's reply (works as the inbound webhook too). */
export const sendReply = (runId: string, r: { guestId: string; body: string; from?: string }) =>
  call<Record<string, unknown>>(`/api/events/${encodeURIComponent(runId)}/replies`, json({ guest_id: r.guestId, body: r.body, from: r.from }));
export const closeRun = (runId: string) => call<Record<string, unknown>>(`/api/events/${encodeURIComponent(runId)}/close`, { method: "POST" });
export const cancelRun = (runId: string) => call<Record<string, unknown>>(`/api/events/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
export const overrideGuest = (runId: string, guestId: string, seats: number, reason: string) =>
  call<Record<string, unknown>>(`/api/events/${encodeURIComponent(runId)}/override`, json({ guest_id: guestId, seats, reason }));

export interface CheckInOk { guestId: string; name?: string; arrived: number; seats: number; changed?: boolean; totalArrived: number; totalExpected: number }
/** Event-night check-in: sets how many people of a party are at the door (an absolute count; `"all"` means every seat). Closed events only. */
export const checkInGuest = (runId: string, guestId: string, arrived: number | "all", reason?: string) =>
  call<CheckInOk>(
    `/api/events/${encodeURIComponent(runId)}/checkin`,
    json({ guest_id: guestId, ...(arrived === "all" ? { present: true } : { arrived }), ...(reason ? { reason } : {}) }),
  );

export interface AttentionOk { items: import("@/lib/attention/rules").AttentionItem[]; counts: { urgent: number; soon: number; headsUp: number }; generatedAt: number; partial?: boolean }
/** The "Needs you" inbox: everything a person should act on across recent events, ranked. Read only. */
export const fetchAttention = (tick = true) => call<AttentionOk>(`/api/attention${tick ? "" : "?tick=0"}`);

export interface ShareOk { runId: string; url: string }
/** A read-only, redacted client link for one event. Sends no email. */
export const shareEvent = (runId: string) => call<ShareOk>(`/api/events/${encodeURIComponent(runId)}/share`, { method: "POST" });
