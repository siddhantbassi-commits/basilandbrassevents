/** The mail layer's small interfaces. SMTP and IMAP sit behind them so tests inject fakes and nothing else changes. */

export interface OutboundMail {
  /** Message-ID we choose (with angle brackets). Stored as provider_message_id. */
  messageId: string;
  /** Mailbox address we send from. */
  fromAddress: string;
  fromName: string;
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html?: string;
  /** Value of the List-Unsubscribe header, e.g. "<mailto:basilbrass+k3f9ab-12@gmail.com?subject=STOP>". */
  listUnsubscribe?: string;
  /** Files to attach (the calendar invite). `content` is text; `contentType` e.g. "text/calendar; charset=utf-8; method=PUBLISH". */
  attachments?: MailAttachment[];
}

export interface MailAttachment { filename: string; contentType: string; content: string }

export interface MailTransport {
  /** False when SMTP credentials are missing: live sends then fail visibly instead of pretending. */
  readonly configured: boolean;
  send(mail: OutboundMail): Promise<{ messageId: string }>;
}

export interface InboundMail {
  /** IMAP UID in the mailbox (0 for mail that did not come from IMAP). */
  uid: number;
  /** Message-ID with angle brackets, or null when the mail has none. */
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  /** Sender address, lower case ("" when unparseable). */
  from: string;
  fromName: string;
  to: string[];
  cc: string[];
  deliveredTo: string[];
  subject: string;
  /** Plain text (html converted when there is no text part), capped. */
  text: string;
  truncated: boolean;
  /** The Date header (sender controlled, so never trusted for ordering), epoch ms, or null. */
  date: number | null;
  /** When the mail server received it (IMAP internal date), epoch ms, or null. This is the reply's timestamp. */
  receivedAt: number | null;
  /** Lower-cased header name -> value, for the headers the reader looks at (Auto-Submitted, Precedence, ...). */
  headers: Record<string, string>;
}

export interface ImapCursor { uidValidity: string; lastUid: number }

export interface Inbox {
  readonly configured: boolean;
  /** Mail newer than the cursor (or all UNSEEN mail when there is no usable cursor), oldest first, at most `max`. */
  fetchNew(cursor: ImapCursor | null, max: number, budgetMs?: number): Promise<{ mails: InboundMail[]; uidValidity: string }>;
  /** Marks messages as read. Called only after their content has been stored. */
  markSeen(uids: number[]): Promise<void>;
}

/** The hard recipient guard refused: the address is neither the run's host nor one of its guests. */
export class RecipientGuardError extends Error {
  readonly code = "RECIPIENT_NOT_ALLOWED" as const;
  constructor(readonly recipient: string, detail = "it is neither the host nor a guest of this run") {
    super(`Refusing to send to ${recipient}: ${detail}`);
    this.name = "RecipientGuardError";
  }
}

/** SMTP credentials are missing. */
export class MailNotConfiguredError extends Error {
  readonly code = "MAIL_NOT_CONFIGURED" as const;
  constructor() {
    super("Email sending is not configured on this server (SMTP_USER and SMTP_APP_PASSWORD are not set).");
    this.name = "MailNotConfiguredError";
  }
}

/** The transport reported a failure. `permanent` means retrying cannot help (a 5xx rejection). */
export class MailSendError extends Error {
  constructor(message: string, readonly permanent: boolean) {
    super(message);
    this.name = "MailSendError";
  }
}
