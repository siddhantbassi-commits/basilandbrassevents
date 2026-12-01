import { ImapFlow } from "imapflow";
import type { AppEnv } from "../env";
import { imapConfigured } from "../env";
import { parseInbound } from "./parse";
import type { ImapCursor, InboundMail, Inbox } from "./types";

/** Largest raw message we download (attachments beyond this are cut off; only the text matters). */
const MAX_SOURCE_BYTES = 400_000;

/** Reads the shared mailbox over IMAP. Nothing is marked as read here: the service does that after the reply is stored. */
export function createImapInbox(env: AppEnv): Inbox {
  const configured = imapConfigured(env);

  const connect = (): ImapFlow =>
    new ImapFlow({
      host: env.imapHost,
      port: env.imapPort,
      secure: env.imapPort === 993,
      auth: { user: env.imapUser ?? "", pass: env.imapPassword ?? "" },
      logger: false,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });

  return {
    configured,

    async fetchNew(cursor: ImapCursor | null, max: number, budgetMs?: number): Promise<{ mails: InboundMail[]; uidValidity: string }> {
      const deadline = typeof budgetMs === "number" && budgetMs > 0 ? Date.now() + budgetMs : Number.POSITIVE_INFINITY;
      const client = connect();
      client.on("error", () => undefined);
      await client.connect();
      try {
        const lock = await client.getMailboxLock("INBOX");
        try {
          const box = client.mailbox;
          const uidValidity = box ? String(box.uidValidity) : "0";
          let uids: number[];
          if (cursor && cursor.uidValidity === uidValidity) {
            const found = (await client.search({ uid: `${cursor.lastUid + 1}:*` }, { uid: true })) || [];
            // "N:*" always includes the newest message even when it is older than N.
            uids = found.filter((u) => u > cursor.lastUid);
          } else {
            // No usable cursor (first ever poll, or the mailbox was rebuilt): only recent unread mail matters. Old backlog would
            // otherwise be fetched one message at a time and could starve the replies that just arrived.
            uids = (await client.search({ seen: false, since: new Date(Date.now() - 6 * 3_600_000) }, { uid: true })) || [];
          }
          uids.sort((a, b) => a - b);
          const mails: InboundMail[] = [];
          for (const uid of uids.slice(0, Math.max(1, max))) {
            // Return what was fetched so far when the time budget is nearly used: oldest first, so the cursor still advances.
            if (mails.length > 0 && Date.now() > deadline) break;
            const msg = await client.fetchOne(String(uid), { uid: true, internalDate: true, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true });
            if (!msg || !msg.source) continue;
            const mail = await parseInbound(msg.source, uid);
            const received = msg.internalDate instanceof Date ? msg.internalDate.getTime() : typeof msg.internalDate === "string" ? Date.parse(msg.internalDate) : NaN;
            mails.push({ ...mail, receivedAt: Number.isFinite(received) ? received : null });
          }
          return { mails, uidValidity };
        } finally {
          lock.release();
        }
      } finally {
        await client.logout().catch(() => client.close());
      }
    },

    async markSeen(uids: number[]): Promise<void> {
      if (uids.length === 0) return;
      const client = connect();
      client.on("error", () => undefined);
      await client.connect();
      try {
        const lock = await client.getMailboxLock("INBOX");
        try {
          await client.messageFlagsAdd(uids.join(","), ["\\Seen"], { uid: true });
        } finally {
          lock.release();
        }
      } finally {
        await client.logout().catch(() => client.close());
      }
    },
  };
}
