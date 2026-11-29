import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";

async function main() {
  const db = new PGlite();
  for (const f of fs.readdirSync("supabase/migrations").sort()) await db.exec(fs.readFileSync(path.join("supabase/migrations", f), "utf8"));
  await db.exec("insert into runs (short_code,event_id,event_name,venue_capacity,host_email,reminder_gap_minutes,rsvp_window_minutes,closes_at) values ('abc123','EV-01','x',10,'h@example.com',15,45,now()+interval '1 hour')");
  const r = await db.query("select id from runs");
  const id = (r.rows[0] as { id: string }).id;
  await db.exec(`insert into guests (run_id,idx,guest_id,name,email,vip,do_not_contact) values ('${id}',1,'G001','A','a@example.com',false,true)`);
  let blocked = false;
  try { await db.exec(`insert into messages (run_id,guest_id,direction,kind,seq,status) values ('${id}','G001','OUT','INITIAL',0,'queued')`); } catch { blocked = true; }
  console.log("schema ok; do-not-contact trigger blocks send:", blocked);
}
main();
