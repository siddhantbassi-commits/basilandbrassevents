import nodemailer, { type SendMailOptions, type SentMessageInfo } from "nodemailer";
import type { AppEnv } from "../env";
import { smtpConfigured } from "../env";
import { MailSendError, type MailTransport, type OutboundMail } from "./types";
import { classifySendError } from "./sender";

/** SMTP through nodemailer (Gmail with an app password). Without credentials it reports `configured: false` and refuses to send. */
export interface Mailer { sendMail(options: SendMailOptions): Promise<SentMessageInfo> }

/** `mailer` is for tests (a stream or JSON transport); production builds the pooled Gmail transport. */
export function createSmtpTransport(env: AppEnv, mailer?: Mailer): MailTransport {
  const configured = smtpConfigured(env);
  let transporter: Mailer | null = mailer ?? null;

  const get = (): Mailer => {
    if (!transporter) {
      transporter = nodemailer.createTransport({
        host: env.smtpHost,
        port: env.smtpPort,
        secure: env.smtpPort === 465,
        auth: { user: env.smtpUser ?? "", pass: env.smtpPassword ?? "" },
        pool: true,
        maxConnections: 3,
        maxMessages: 100,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 25_000,
      });
    }
    return transporter;
  };

  return {
    configured,
    async send(mail: OutboundMail): Promise<{ messageId: string }> {
      if (!configured) throw new MailSendError("SMTP credentials are not set", false);
      try {
        const info = await get().sendMail({
          from: { name: mail.fromName, address: mail.fromAddress },
          to: mail.to,
          ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
          subject: mail.subject,
          text: mail.text,
          ...(mail.html ? { html: mail.html } : {}),
          ...(mail.attachments && mail.attachments.length > 0
            ? { attachments: mail.attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType, contentDisposition: "attachment" as const })) }
            : {}),
          messageId: mail.messageId,
          headers: mail.listUnsubscribe ? { "List-Unsubscribe": mail.listUnsubscribe } : {},
        });
        const rejected = Array.isArray(info.rejected) ? info.rejected : [];
        if (rejected.length > 0) throw new MailSendError(`The mail server rejected the recipient ${String(rejected[0])}`, true);
        return { messageId: typeof info.messageId === "string" && info.messageId ? info.messageId : mail.messageId };
      } catch (e) {
        throw classifySendError(e);
      }
    },
  };
}
