import { isSandboxAddress, isValidEmail, normaliseEmail } from "../addresses";
import type { MailMode } from "../types";
import { MailNotConfiguredError, MailSendError, RecipientGuardError, type MailAttachment, type MailTransport } from "./types";

/**
 * The one place a message leaves the application. In order:
 *  1. the HARD recipient guard (throws): only the run's host or one of its guests, a single clean address;
 *  2. the sandbox rule: reserved test domains, MAIL_MODE=sandbox or a sandbox run are never sent, only stored;
 *  3. the kill switch and the daily live cap (the message stays queued and is retried later);
 *  4. the transport.
 */

export interface DeliveryContext {
  hostEmail: string;
  guestEmails: readonly string[];
  runMailMode: MailMode;
}

export interface DeliveryMessage {
  to: string;
  subject: string;
  text: string;
  html?: string | null;
  providerMessageId: string;
  replyTo?: string;
  listUnsubscribe?: string;
  /** Optional attachments (the calendar invite). Sent by the transport; a sandboxed message never leaves, so it carries none. */
  attachments?: MailAttachment[];
}

export type DeliveryResult =
  | { status: "sent"; messageId: string }
  | { status: "sandboxed" }
  | { status: "deferred"; reason: "cap" | "kill_switch" };

export interface SenderDeps {
  transport: MailTransport;
  /** Takes one of today's live sends; false when the daily cap is used up. */
  reserveLive: () => Promise<boolean>;
  /** Gives the reserved send back when the transport failed. */
  releaseLive: () => Promise<void>;
  config: () => { mailMode: MailMode; killSwitch: boolean; fromAddress: string; fromName: string };
}

export function assertRecipientAllowed(to: string, ctx: DeliveryContext): string {
  const addr = normaliseEmail(to);
  if (!isValidEmail(addr) || /[\s,;<>]/.test(to.trim())) throw new RecipientGuardError(to, "it is not a single valid address");
  const allowed = new Set<string>([normaliseEmail(ctx.hostEmail), ...ctx.guestEmails.map(normaliseEmail)]);
  if (!allowed.has(addr)) throw new RecipientGuardError(to);
  return addr;
}

/** True when this message must stay inside the application (stored as "sandboxed", never handed to SMTP). */
export function isSandboxed(to: string, runMailMode: MailMode, envMailMode: MailMode): boolean {
  return runMailMode === "sandbox" || envMailMode === "sandbox" || isSandboxAddress(to);
}

const clean = (s: string): string => s.replace(/[\r\n]+/g, " ").trim();

export function createSender(deps: SenderDeps) {
  return {
    async deliver(msg: DeliveryMessage, ctx: DeliveryContext): Promise<DeliveryResult> {
      const to = assertRecipientAllowed(msg.to, ctx);
      const cfg = deps.config();
      if (isSandboxed(to, ctx.runMailMode, cfg.mailMode)) return { status: "sandboxed" };
      if (cfg.killSwitch) return { status: "deferred", reason: "kill_switch" };
      if (!deps.transport.configured) throw new MailNotConfiguredError();
      if (!(await deps.reserveLive())) return { status: "deferred", reason: "cap" };
      try {
        const sent = await deps.transport.send({
          messageId: msg.providerMessageId,
          fromAddress: cfg.fromAddress,
          fromName: cfg.fromName,
          to,
          ...(msg.replyTo ? { replyTo: clean(msg.replyTo) } : {}),
          subject: clean(msg.subject),
          text: msg.text,
          ...(msg.html ? { html: msg.html } : {}),
          ...(msg.listUnsubscribe ? { listUnsubscribe: clean(msg.listUnsubscribe) } : {}),
          ...(msg.attachments && msg.attachments.length > 0 ? { attachments: msg.attachments } : {}),
        });
        return { status: "sent", messageId: sent.messageId || msg.providerMessageId };
      } catch (e) {
        await deps.releaseLive().catch(() => undefined);
        throw classifySendError(e);
      }
    },
  };
}

export type Sender = ReturnType<typeof createSender>;

/** Turns whatever the transport threw into a MailSendError with a readable message and a permanent/transient flag. */
export function classifySendError(e: unknown): MailSendError {
  if (e instanceof MailSendError) return e;
  const err = e as { message?: unknown; responseCode?: unknown; code?: unknown } | null;
  const code = typeof err?.responseCode === "number" ? err.responseCode : undefined;
  const raw = typeof err?.message === "string" && err.message ? err.message : "The mail server rejected the message";
  // 5xx = the server refused this message for good (bad recipient, policy). 535 = bad credentials: fixing them fixes the retry.
  const permanent = code !== undefined && code >= 500 && code < 600 && code !== 535 && code !== 534;
  return new MailSendError(raw.replace(/\s+/g, " ").slice(0, 300), permanent);
}
