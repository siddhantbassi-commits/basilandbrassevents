/**
 * Applies supabase/migrations/*.sql to the database in DATABASE_URL, in order, once each (recorded in schema_migrations).
 * Safe to run any number of times:  npm run db:migrate
 * Reads DATABASE_URL from the environment or from .env.local / .env (never printed).
 */
import fs from "node:fs";
import { applyMigrations } from "../src/lib/db/migrate";
import { createPgDb } from "../src/lib/db/pg";

function loadEnvFiles(): void {
  for (const f of [".env.local", ".env"]) {
    if (!fs.existsSync(f)) continue;
    try {
      process.loadEnvFile(f);
    } catch {
      // an unreadable env file is not fatal: DATABASE_URL may come from the shell
    }
  }
}

async function main(): Promise<void> {
  loadEnvFiles();
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error("DATABASE_URL is not set. Put the Supabase connection string in .env.local (DATABASE_URL=...) or export it, then run again.");
    process.exit(1);
  }
  const db = await createPgDb(url, { max: 1 });
  try {
    const r = await applyMigrations(db);
    if (!r.dirFound) {
      console.error(`Migrations folder not found: ${r.dir}`);
      process.exit(1);
    }
    for (const f of r.applied) console.log(`applied  ${f}`);
    for (const f of r.skipped) console.log(`skipped  ${f} (already applied)`);
    console.log(r.applied.length === 0 ? "Database is up to date." : `Done: ${r.applied.length} migration(s) applied.`);
  } finally {
    await db.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
