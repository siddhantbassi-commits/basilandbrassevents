import { getEnv } from "../env";
import { applyMigrations } from "./migrate";
import { createPgDb } from "./pg";
import { createPgliteDb } from "./pglite";
import { DbUnavailableError, type Db } from "./port";

export * from "./port";
export { applyMigrations } from "./migrate";

/**
 * Which database this process uses.
 *  - DATABASE_URL set: Postgres (Supabase).
 *  - Not set, and not on Vercel / NODE_ENV=production: an in-memory PGlite (tests and local development).
 *  - Not set on Vercel or in production: no database. Every write is refused with a 503-style DbUnavailableError and
 *    health reports db:false. The app never silently falls back to a database that forgets everything.
 */
export type DbMode = "pg" | "pglite" | "none";

export function dbMode(env = getEnv()): DbMode {
  if (env.databaseUrl) return "pg";
  if (!env.isProduction || env.allowEphemeralDb) return "pglite";
  return "none";
}

interface Holder {
  promise: Promise<Db> | null;
  override: Db | null;
}
const g = globalThis as unknown as { __curtainCallDb?: Holder };
const holder: Holder = (g.__curtainCallDb ??= { promise: null, override: null });

export async function getDb(): Promise<Db> {
  if (holder.override) return holder.override;
  if (holder.promise) return holder.promise;
  const env = getEnv();
  const mode = dbMode(env);
  if (mode === "none") throw new DbUnavailableError("No DATABASE_URL is configured on this deployment, so nothing can be saved. Set DATABASE_URL.");
  const create = async (): Promise<Db> => {
    const db = mode === "pg" ? await createPgDb(env.databaseUrl as string) : await createPgliteDb();
    if (process.env.AUTO_MIGRATE !== "0") await applyMigrations(db);
    return db;
  };
  const p = create();
  holder.promise = p;
  try {
    return await p;
  } catch (e) {
    holder.promise = null; // try again next time
    throw e instanceof DbUnavailableError ? e : new DbUnavailableError(`The database could not be reached: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Tests: use this database for everything until cleared with null. */
export function setDbForTests(db: Db | null): void {
  holder.override = db;
}

/** A fresh in-memory database with every migration applied (tests). */
export async function createMigratedPglite(): Promise<Db> {
  const db = await createPgliteDb();
  await applyMigrations(db);
  return db;
}
