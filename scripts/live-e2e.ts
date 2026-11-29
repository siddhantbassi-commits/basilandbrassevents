/**
 * A REAL end-to-end run against the deployed app with LIVE mail through the project's own Gmail mailbox.
 * Guests and the host are plus-addresses of that mailbox, so every email really travels and lands in one inbox;
 * guest replies are real emails sent to each guest's reply-to token address. Takes about six minutes.
 *   npx tsx --env-file=.env.local scripts/live-e2e.ts [BASE_URL]
 * Prints no secrets.
 */
import { buildRosterXlsx } from "../tests/helpers/xlsx";
import { getEnv } from "../src/lib/env";
import { createSmtpTransport } from "../src/lib/mail/smtp";
import { createImapInbox } from "../src/lib/mail/imap";
import { makeReplyAddress } from "../src/lib/engine/api";

const BASE = (process.argv[2] ?? "https://basilandbrassevents.vercel.app").replace(/\/+$/, "");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function main() {
  const env = getEnv();
  const me = env.smtpUser!;
  const plus = (tag: string) => me.replace("@", `+${tag}@`);
  const smtp = createSmtpTransport(env);
  const stamp = Date.now().toString(36).slice(-4);
  const eventId = `EV-L${stamp.toUpperCase()}`;

  const guests = [
    { guest_id: "G001", name: "Silent VIP", email: plus(`v1${stamp}`), vip: "Yes" },
    { guest_id: "G002", name: "Asha VIP", email: plus(`a2${stamp}`), vip: "Yes" },
    { guest_id: "G003", name: "Maybe Mehul", email: plus(`m3${stamp}`), vip: "No" },
    { guest_id: "G004", name: "Decline Dev", email: plus(`d4${stamp}`), vip: "No" },
    { guest_id: "G005", name: "Plus Priya", email: plus(`p5${stamp}`), vip: "No" },
    { guest_id: "G006", name: "Stop Sam", email: plus(`s6${stamp}`), vip: "No" },
    { guest_id: "G007", name: "Late Lata", email: plus(`l7${stamp}`), vip: "No" },
  ];
  const bytes = await buildRosterXlsx({
    guests,
    event: { event_id: eventId, event_name: "Live E2E Dinner", venue_capacity: 5, host_email: plus(`host${stamp}`), reminder_gap_minutes: 1, rsvp_window_minutes: 5 },
  });

  log("uploading", eventId, "to", BASE);
  const fd = new FormData();
  fd.append("file", new Blob([bytes as BlobPart]), "roster.xlsx");
  const up = await fetch(`${BASE}/api/events`, { method: "POST", body: fd });
  const upBody = (await up.json()) as { ok?: boolean; runId?: string; guestCount?: number; firstEmailsSent?: number; message?: string; mailMode?: string };
  log("upload:", up.status, JSON.stringify({ ok: upBody.ok, guests: upBody.guestCount, firstEmailsSent: upBody.firstEmailsSent, mailMode: upBody.mailMode, message: upBody.message }));
  if (!upBody.runId) process.exit(1);
  const runId = upBody.runId;

  const view = (await (await fetch(`${BASE}/api/events/${runId}`)).json()) as { run: { shortCode: string } };
  const short = view.run.shortCode;
  const replyTo = (idx: number) => makeReplyAddress(me, short, idx);
  const reply = async (idx: number, text: string, subject: string) => {
    await smtp.send({ messageId: `<e2e-${stamp}-${idx}-${Date.now()}@curtain-call.local>`, fromAddress: me, fromName: "Guest", to: replyTo(idx), subject, text });
    log(`reply G00${idx}:`, JSON.stringify(text));
  };

  await sleep(20000);
  await reply(2, "Yes! Count me in, bringing my wife. She is vegetarian.", `Re: [${eventId}] RSVP`);
  await reply(3, "Maybe, let me check my calendar", `Re: [${eventId}] RSVP`);
  await reply(4, "Sorry, I can't make it.", `Re: [${eventId}] RSVP`);
  await reply(5, "Will bring my husband and one friend. 2 vegans.", `Re: [${eventId}] RSVP`);
  await reply(6, "Please stop emailing me.", `Re: [${eventId}] RSVP`);
  await sleep(70000);
  await reply(3, "Ok yes, I'll come alone.", `Re: [${eventId}] Quick question`);
  await reply(7, "I will come with 2 people", `Re: [${eventId}] RSVP`);

  log("waiting for the window to close (5 minutes from upload)...");
  let final: { closed?: boolean; subject?: string; body?: string; lines?: unknown[]; escalations?: { subject: string }[] } = {};
  for (let i = 0; i < 40; i++) {
    final = (await (await fetch(`${BASE}/api/events/${runId}/final`)).json()) as typeof final;
    if (final.closed) break;
    await sleep(10000);
  }
  if (!final.closed) { log("NOT CLOSED in time"); process.exit(2); }
  console.log("\n=== FINAL (from API) ===\n" + final.subject + "\n" + final.body);
  console.log("=== ESCALATIONS ===\n" + JSON.stringify(final.escalations?.map((e) => e.subject)));

  const msgs = (await (await fetch(`${BASE}/api/events/${runId}/messages`)).json()) as { messages: { direction: string; kind: string; status: string; to: string; subject: string }[] };
  const out = msgs.messages.filter((m) => m.direction === "OUT");
  const tally: Record<string, number> = {};
  for (const m of out) tally[`${m.kind}/${m.status}`] = (tally[`${m.kind}/${m.status}`] ?? 0) + 1;
  console.log("=== OUTBOUND TALLY ===\n" + JSON.stringify(tally));
  const inn: Record<string, number> = {};
  for (const m of msgs.messages.filter((x) => x.direction === "IN")) inn[`${m.kind}/${m.status}`] = (inn[`${m.kind}/${m.status}`] ?? 0) + 1;
  console.log("=== INBOUND TALLY ===\n" + JSON.stringify(inn));

  // Did the real emails arrive in the mailbox? Look for the host's Final headcount email.
  const inbox = createImapInbox(env);
  const r = await inbox.fetchNew(null, 200);
  const mine = r.mails.filter((m) => m.subject.includes(eventId));
  const finals = mine.filter((m) => /Final headcount/.test(m.subject));
  console.log(`=== MAILBOX === ${mine.length} messages mention ${eventId}; Final headcount emails delivered: ${finals.length}`);
  if (finals[0]) console.log("delivered to:", finals[0].to.join(","), "\n" + finals[0].text.slice(0, 400));
}

main().catch((e) => { console.error("ERR", String(e?.message ?? e).slice(0, 200)); process.exit(1); });
