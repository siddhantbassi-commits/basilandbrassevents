/**
 * Typed, lazy reading of the environment. Nothing is read at import time, so tests can change process.env freely and
 * the Next.js build never needs a secret. Never log the result of `getEnv()`: it contains secrets.
 */
import type { MailMode } from "./types";

export interface AppEnv {
  databaseUrl: string | null;
  /** Running on Vercel or with NODE_ENV=production: an ephemeral database is never acceptable. */
  isProduction: boolean;
  /** Explicit local opt-in to the in-memory database in production mode (ignored on Vercel). */
  allowEphemeralDb: boolean;
  smtpUser: string | null;
  smtpPassword: string | null;
  smtpHost: string;
  smtpPort: number;
  imapHost: string;
  imapPort: number;
  imapUser: string | null;
  imapPassword: string | null;
  mailFromName: string;
  mailMode: MailMode;
  liveMailDailyCap: number;
  /** Global kill switch: live mail is left queued while it is on. */
  mailKillSwitch: boolean;
  maxActiveRuns: number;
  geminiApiKey: string | null;
  geminiModel: string | null;
  cronSecret: string | null;
  /** Signs the guest RSVP links. Optional: falls back to a derivation of CRON_SECRET; with neither, the RSVP link feature is off. */
  rsvpSecret: string | null;
  appUrl: string | null;
  commit: string | null;
}

type Source = Record<string, string | undefined>;

const str = (v: string | undefined): string | null => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

const int = (v: string | undefined, fallback: number, min = 0): number => {
  const n = Number.parseInt((v ?? "").trim(), 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
};

const flag = (v: string | undefined): boolean => /^(1|true|yes|on)$/i.test((v ?? "").trim());

export function getEnv(source: Source = process.env): AppEnv {
  const smtpUser = str(source.SMTP_USER);
  // Gmail shows app passwords in four groups separated by spaces; the spaces are not part of the password.
  const smtpPassword = str((source.SMTP_APP_PASSWORD ?? "").replace(/\s+/g, ""));
  const onVercel = Boolean(str(source.VERCEL));
  return {
    databaseUrl: str(source.DATABASE_URL),
    isProduction: onVercel || source.NODE_ENV === "production",
    allowEphemeralDb: !onVercel && flag(source.ALLOW_EPHEMERAL_DB),
    smtpUser,
    smtpPassword,
    smtpHost: str(source.SMTP_HOST) ?? "smtp.gmail.com",
    smtpPort: int(source.SMTP_PORT, 465, 1),
    imapHost: str(source.IMAP_HOST) ?? "imap.gmail.com",
    imapPort: int(source.IMAP_PORT, 993, 1),
    imapUser: str(source.IMAP_USER) ?? smtpUser,
    imapPassword: str((source.IMAP_PASSWORD ?? "").replace(/\s+/g, "")) ?? smtpPassword,
    mailFromName: str(source.MAIL_FROM_NAME) ?? "Basil & Brass Events",
    mailMode: (source.MAIL_MODE ?? "").trim().toLowerCase() === "sandbox" ? "sandbox" : "live",
    liveMailDailyCap: int(source.LIVE_MAIL_DAILY_CAP, 350, 0),
    mailKillSwitch: flag(source.MAIL_KILL_SWITCH),
    maxActiveRuns: int(source.MAX_ACTIVE_RUNS, 200, 1),
    geminiApiKey: str(source.GEMINI_API_KEY),
    geminiModel: str(source.GEMINI_MODEL),
    cronSecret: str(source.CRON_SECRET),
    rsvpSecret: str(source.RSVP_SECRET),
    appUrl: str(source.APP_URL),
    commit: str(source.VERCEL_GIT_COMMIT_SHA) ?? str(source.COMMIT_SHA),
  };
}

export const smtpConfigured = (e: AppEnv): boolean => Boolean(e.smtpUser && e.smtpPassword);
export const imapConfigured = (e: AppEnv): boolean => Boolean(e.imapUser && e.imapPassword);
