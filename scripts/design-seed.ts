/**
 * Seeds a SANDBOX dev server with realistic runs for visual review (in-memory database only):
 *   DATABASE_URL= ALLOW_EPHEMERAL_DB=1 MAIL_MODE=sandbox NEXT_DIST_DIR=.next-n npx next dev -p 4000
 *   npx tsx scripts/design-seed.ts http://localhost:4000
 * Writes the created run ids to scripts/.design-runs.json (git-ignored by being a dotfile; safe to delete).
 */
import fs from "node:fs";
import { buildRosterXlsx } from "../tests/helpers/xlsx";

const BASE = (process.argv[2] ?? "http://localhost:4000").replace(/\/+$/, "");
const FIRST = ["Aarav", "Meera", "Rohan", "Ananya", "Vikram", "Isha", "Kabir", "Diya", "Arjun", "Saanvi", "Neil", "Tara", "Rahul", "Kiara", "Yash", "Pooja", "Dev", "Riya", "Siddharth", "Nisha"];
const LAST = ["Sharma", "Kulkarni", "Deshmukh", "Iyer", "Patil", "Menon", "Joshi", "Kapoor", "Bhatt", "Nair", "Gokhale", "Rao", "Chopra", "Pillai", "Mehta"];

function guests(n: number, vipEvery: number) {
  return Array.from({ length: n }, (_, i) => {
    const num = String(i + 1).padStart(3, "0");
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7 + 3) % LAST.length]}`;
    return { guest_id: `G${num}`, name, email: `guest${num}@example.com`, vip: vipEvery && (i + 1) % vipEvery === 0 ? "Yes" : "No" };
  });
}

async function upload(eventId: string, eventName: string, n: number, capacity: number, vipEvery: number, windowMin: number, extra: Record<string, unknown> = {}) {
  const bytes = await buildRosterXlsx({
    guests: guests(n, vipEvery),
    event: { event_id: eventId, event_name: eventName, venue_capacity: capacity, host_email: "host@example.com", reminder_gap_minutes: Math.max(5, Math.floor(windowMin / 3)), rsvp_window_minutes: windowMin, ...extra },
  });
  const fd = new FormData();
  fd.append("file", new Blob([bytes as BlobPart]), "roster.xlsx");
  const r = await fetch(`${BASE}/api/events?mail_mode=sandbox`, { method: "POST", body: fd });
  const j = (await r.json()) as { ok?: boolean; runId?: string; message?: string };
  if (!j.runId) throw new Error(`upload ${eventId}: ${r.status} ${j.message}`);
  return j.runId;
}

const YES = [
  "Yes, I will be there.",
  "Count me in! Bringing my wife. We are both vegetarian.",
  "Yes, coming with 2 others. One is vegan, one has a nut allergy.",
  "Definitely attending. No dietary needs.",
  "Yes, and I'm bringing a guest. Jain food please.",
  "Happy to come, just me. Gluten free.",
  "Yes! Bringing my husband and daughter.",
  "I'll be there, halal please.",
];
const NO = ["Sorry, I can't make it.", "Unfortunately I am travelling, will have to decline.", "No, can't attend."];
const MAYBE = ["Maybe, let me check my calendar.", "Not sure yet, will confirm later."];

async function reply(runId: string, gid: string, body: string) {
  const r = await fetch(`${BASE}/api/events/${runId}/replies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guest_id: gid, body }) });
  if (!r.ok) console.warn("reply failed", gid, r.status);
}

async function replyMany(runId: string, n: number, yesCount: number, noCount: number, maybeCount: number) {
  let k = 0;
  const order = Array.from({ length: n }, (_, i) => i);
  // deterministic shuffle
  order.sort((a, b) => ((a * 37) % 101) - ((b * 37) % 101));
  for (const i of order) {
    const gid = `G${String(i + 1).padStart(3, "0")}`;
    if (k < yesCount) await reply(runId, gid, YES[k % YES.length]!);
    else if (k < yesCount + noCount) await reply(runId, gid, NO[k % NO.length]!);
    else if (k < yesCount + noCount + maybeCount) await reply(runId, gid, MAYBE[k % MAYBE.length]!);
    else break;
    k++;
  }
}

async function main() {
  const out: Record<string, string> = {};
  // open runs
  out.open60 = await upload("EV-60", "Annual Client Dinner", 60, 48, 5, 600, { venue_name: "The Ritz-Carlton Ballroom", venue_address: "Senapati Bapat Road, Pune", dress_code: "Black tie", event_date_time: "2026-12-18 19:30" });
  await replyMany(out.open60, 60, 42, 6, 3);
  out.open6 = await upload("EV-06", "Board Dinner", 6, 6, 3, 600);
  await replyMany(out.open6, 6, 3, 1, 0);
  // closed runs
  out.closed60 = await upload("EV-61", "Founders Offsite Gala", 60, 40, 6, 600);
  await replyMany(out.closed60, 60, 36, 8, 2);
  await fetch(`${BASE}/api/events/${out.closed60}/close`, { method: "POST" });
  out.closed6 = await upload("EV-07", "Launch Supper", 6, 5, 2, 600);
  await replyMany(out.closed6, 6, 4, 1, 0);
  await fetch(`${BASE}/api/events/${out.closed6}/close`, { method: "POST" });
  fs.writeFileSync("scripts/.design-runs.json", JSON.stringify(out, null, 2));
  console.log(out);
}
main().catch((e) => { console.error(e); process.exit(1); });
