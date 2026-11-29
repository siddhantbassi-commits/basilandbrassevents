/**
 * SERVICE CONTRACT (owner: Agent B). The one layer the API routes and the UI call. Everything below composes the
 * engine (A), the reader (C), the store and the mail layer (B). Keep these names and shapes; add more if needed.
 * Every read function may "lazy tick" (process anything due for that run first) when `tick` is true (default).
 */
import type {
  Issue, MailMode, MessageRecord, RunSummary, RunView, FinalOutcome,
} from "../types";

export interface SubmitInput {
  bytes: Uint8Array;
  filename?: string;
  source: "ui" | "api";
  /** Rate-limit key (hashed IP). */
  clientKey?: string;
  /** Overrides the default MAIL_MODE for this run (sandbox only ever tightens). */
  mailMode?: MailMode;
  /** Demo clock, sandbox runs only. */
  clockSpeed?: number;
}

export type SubmitResult =
  | { ok: true; runId: string; eventId: string; guestCount: number; warnings: Issue[]; firstEmailsSent: number; mailMode: MailMode }
  | {
      ok: false;
      /** Suggested HTTP status: 400 bad request, 413 too large, 415 not xlsx, 422 roster problem, 429 rate limited, 503 mail/db down. */
      status: 400 | 413 | 415 | 422 | 429 | 503;
      message: string;
      errors: Issue[];
      warnings: Issue[];
      /** True when an email explaining the problem went to the host (only possible with a valid host address). */
      hostNotified: boolean;
    };

export interface ValidateReport { ok: boolean; errors: Issue[]; warnings: Issue[]; eventId?: string; guestCount?: number }

export interface IngestInput {
  /** Find the guest by id... */
  guestId?: string;
  /** ...or by the sender's address, or by a reply token in `to` / subject. */
  from?: string;
  to?: string;
  subject?: string;
  body: string;
  messageId?: string;
  inReplyTo?: string;
  headers?: Record<string, string>;
  /** Epoch ms; defaults to run virtual now. */
  at?: number;
}

export type IngestResult =
  | { ok: true; matched: true; guestId: string; intent: string; late: boolean; duplicate: boolean }
  | { ok: true; matched: false; reason: "UNMATCHED" | "AUTO_REPLY" | "BOUNCE" | "LATE" | "RUN_CLOSED" }
  | { ok: false; status: 400 | 404 | 422 | 429; message: string };

export interface TickSummary { runsChecked: number; sent: number; closed: number; repliesRead: number; errors: string[] }

const todo = (n: string): never => { throw new Error(`service: ${n} is not implemented yet`); };

export async function submitRoster(_i: SubmitInput): Promise<SubmitResult> { return todo("submitRoster"); }
export async function validateOnly(_bytes: Uint8Array): Promise<ValidateReport> { return todo("validateOnly"); }
export async function getRunView(_runId: string, _opts?: { tick?: boolean }): Promise<RunView | null> { return todo("getRunView"); }
export async function listRuns(_opts?: { limit?: number; tick?: boolean }): Promise<RunSummary[]> { return todo("listRuns"); }
/** null when the run does not exist; { closed:false } while open; the frozen FinalOutcome once closed. */
export async function getFinal(_runId: string, _opts?: { tick?: boolean }): Promise<null | { closed: false } | { closed: true; final: FinalOutcome }> { return todo("getFinal"); }
export async function getMessages(_runId: string, _f?: { direction?: "OUT" | "IN"; guestId?: string }): Promise<MessageRecord[] | null> { return todo("getMessages"); }
export async function ingestReply(_runId: string, _i: IngestInput): Promise<IngestResult> { return todo("ingestReply"); }
export async function closeRunNow(_runId: string): Promise<{ ok: boolean; message?: string }> { return todo("closeRunNow"); }
export async function cancelRun(_runId: string): Promise<{ ok: boolean; message?: string }> { return todo("cancelRun"); }
/** Host's call on a silent VIP (or anyone): count them with `seats` seats. Before close only. Recorded in the audit. */
export async function hostOverride(_runId: string, _guestId: string, _seats: number, _reason: string): Promise<{ ok: boolean; message?: string }> { return todo("hostOverride"); }
/** Process one run (by id) or all open runs: poll the inbox, read replies, send what is due, close what is due. */
export async function tick(_runId?: string): Promise<TickSummary> { return todo("tick"); }
export async function health(): Promise<{ ok: boolean; db: boolean; ai: boolean; mail: { mode: MailMode; smtp: boolean; imap: boolean }; commit: string | null }> { return todo("health"); }
