// Schedules a once-a-minute call to /api/worker/tick from inside Supabase (pg_cron + pg_net).
// Run: node scripts/schedule-tick.mjs   (reads DATABASE_URL_MIGRATE and CRON_SECRET from .env.local; prints no secrets)
import fs from "node:fs";
import pg from "pg";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l && !l.startsWith("#") && l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const appUrl = (process.argv[2] || "https://basilandbrassevents.vercel.app").replace(/\/+$/, "");
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

const client = new pg.Client({ connectionString: env.DATABASE_URL_MIGRATE, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query("create extension if not exists pg_cron");
  await client.query("create extension if not exists pg_net");
  const call =
    "select net.http_post(url := " + q(appUrl + "/api/worker/tick") +
    ", headers := jsonb_build_object('x-cron-secret', " + q(env.CRON_SECRET) + ", 'content-type', 'application/json')" +
    ", body := '{}'::jsonb, timeout_milliseconds := 55000)";
  const old = await client.query("select jobid from cron.job where jobname = 'curtain-call-tick'");
  for (const row of old.rows) await client.query("select cron.unschedule($1::bigint)", [row.jobid]);
  // pg_cron 1.5+ accepts "N seconds" (1 to 59): replies by email are read within about N seconds. Falls back to every minute.
  const every = process.argv[3] || "15 seconds";
  let r;
  try {
    r = await client.query("select cron.schedule('curtain-call-tick', $1, $2) as id", [every, call]);
    console.log(`Scheduled every ${every}: job`, r.rows[0].id, "->", appUrl + "/api/worker/tick");
  } catch (e) {
    r = await client.query("select cron.schedule('curtain-call-tick', '* * * * *', $1) as id", [call]);
    console.log(`"${every}" not supported here (${String(e.message).slice(0, 60)}); scheduled every minute: job`, r.rows[0].id);
  }
} finally {
  await client.end();
}
