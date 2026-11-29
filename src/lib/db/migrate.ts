import fs from "node:fs";
import path from "node:path";
import type { Db } from "./port";

/**
 * Applies supabase/migrations/*.sql in file-name order, once each, recorded in schema_migrations. Idempotent, and safe
 * when two instances start at the same time (an advisory lock inside the transaction serialises them). The very same
 * code migrates PGlite in tests and Supabase in production (`npm run db:migrate`).
 */

export const DEFAULT_MIGRATIONS_DIR = (): string => path.join(process.cwd(), "supabase", "migrations");
const FOUNDATION = "20261129000100_schema.sql";
const LOCK_KEY = 7_340_011;

export interface MigrationResult {
  applied: string[];
  skipped: string[];
  dir: string;
  dirFound: boolean;
}

export function listMigrationFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => n.endsWith(".sql")).sort();
}

export async function applyMigrations(db: Db, dir: string = DEFAULT_MIGRATIONS_DIR()): Promise<MigrationResult> {
  const files = listMigrationFiles(dir);
  const result: MigrationResult = { applied: [], skipped: [], dir, dirFound: fs.existsSync(dir) };
  if (files.length === 0) return result;

  await db.exec("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");

  for (const file of files) {
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    await db.tx(async (q) => {
      await q.query("select pg_advisory_xact_lock($1)", [LOCK_KEY]);
      const done = await q.query<{ name: string }>("select name from schema_migrations where name = $1", [file]);
      if (done.length > 0) {
        result.skipped.push(file);
        return;
      }
      if (file === FOUNDATION) {
        // The foundation schema may have been pasted into the Supabase SQL editor before this runner existed.
        const exists = await q.query<{ r: string | null }>("select to_regclass('public.runs')::text as r");
        if (exists[0]?.r) {
          await q.query("insert into schema_migrations (name) values ($1) on conflict do nothing", [file]);
          result.skipped.push(file);
          return;
        }
      }
      try {
        await q.exec(sql);
      } catch (e) {
        throw new Error(`Migration ${file} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      await q.query("insert into schema_migrations (name) values ($1)", [file]);
      result.applied.push(file);
    });
  }
  return result;
}
