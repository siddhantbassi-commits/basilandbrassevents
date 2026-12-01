/**
 * One-off operational helper: marks every message currently in the shared mailbox as read and points the app's IMAP
 * cursor at the newest one, so only mail that arrives from now on is treated as a reply. Run before going live or after
 * clearing test data:  npx tsx --env-file=.env.local scripts/reset-mailbox.ts   (prints counts only, no secrets)
 */
import { ImapFlow } from "imapflow";
import { Client } from "pg";

async function main() {
  const user = process.env.SMTP_USER!;
  const pass = (process.env.SMTP_APP_PASSWORD ?? "").replace(/\s+/g, "");
  const imap = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass }, logger: false });
  await imap.connect();
  let uidValidity = "0", lastUid = 0, unseen = 0;
  const lock = await imap.getMailboxLock("INBOX");
  try {
    uidValidity = String(imap.mailbox ? imap.mailbox.uidValidity : 0);
    lastUid = imap.mailbox ? Math.max(0, Number(imap.mailbox.uidNext) - 1) : 0;
    const ids = (await imap.search({ seen: false }, { uid: true })) || [];
    unseen = ids.length;
    if (ids.length) await imap.messageFlagsAdd(ids.join(","), ["\\Seen"], { uid: true });
  } finally {
    lock.release();
  }
  await imap.logout();
  const db = new Client({ connectionString: process.env.DATABASE_URL_MIGRATE, ssl: { rejectUnauthorized: false } });
  await db.connect();
  await db.query("insert into kv (key, value, updated_at) values ('imap_cursor', $1::jsonb, now()) on conflict (key) do update set value = excluded.value, updated_at = now()", [JSON.stringify({ uidValidity, lastUid })]);
  await db.query("delete from kv where key = 'imap_poll'");
  await db.end();
  console.log(`Marked ${unseen} unread message(s) as read; cursor set to UID ${lastUid} (validity ${uidValidity}).`);
}
main().catch((e) => { console.error("failed:", String(e?.message ?? e).slice(0, 200)); process.exit(1); });
