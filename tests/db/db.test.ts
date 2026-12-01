import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations, createMigratedPglite, dbMode, getDb, setDbForTests } from "../../src/lib/db";
import { createPgliteDb } from "../../src/lib/db/pglite";
import { prepareConnection } from "../../src/lib/db/pg";
import { DbUnavailableError, isRaisedException, isUniqueViolation, sqlState, type Db } from "../../src/lib/db/port";
import { MAX_SEND_ATTEMPTS, createStore, isUuid, type NewRun, type Store } from "../../src/lib/db/store";
import { getEnv } from "../../src/lib/env";
import { createService } from "../../src/lib/app/service";
import { defaultGetStore } from "../../src/lib/app/deps";

let db: Db;
let store: Store;
const T = Date.UTC(2026, 10, 30, 6, 0, 0);

const newRun = (o: Partial<NewRun> = {}): NewRun => ({
  eventId: "EV-01", eventName: "Dinner", capacity: 10, hostEmail: "Host@Example.com", reminderGapMinutes: 15, rsvpWindowMinutes: 45,
  startedAt: T, closesAt: T + 45 * 60_000, mailMode: "live", clockSpeed: 1, warnings: [],
  guests: [
    { guestId: "G001", name: "Ann", email: "Ann@Example.com", vip: false },
    { guestId: "G002", name: "Bob", email: "bob@example.com", vip: true },
  ],
  ...o,
});

beforeEach(async () => {
  db = await createMigratedPglite();
  store = createStore(db);
});
afterEach(async () => { await db.close(); });

const queue = (runId: string, guestId: string | null, kind: "INITIAL" | "REMINDER" | "CLARIFY", seq: number, to = "ann@example.com") =>
  store.queueMessage({ runId, guestId, kind, seq, to, from: "me@x.test", subject: "[EV-01] s", body: "b", providerMessageId: `<${Math.random()}@x>`, at: T });

const ALL_MIGRATIONS = fs.readdirSync(path.join(process.cwd(), "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();

describe("migrations", () => {
  it("apply in order, record themselves, and are idempotent", async () => {
    const fresh = await createPgliteDb();
    const first = await applyMigrations(fresh);
    expect(first.applied).toEqual(ALL_MIGRATIONS);
    expect(ALL_MIGRATIONS).toEqual(expect.arrayContaining(["20261129000100_schema.sql", "20261129000200_service_support.sql", "20261130000100_checkin.sql", "20261201000100_event_details.sql"]));
    const second = await applyMigrations(fresh);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toHaveLength(ALL_MIGRATIONS.length);
    const rows = await fresh.query<{ name: string }>("select name from schema_migrations order by name");
    expect(rows).toHaveLength(ALL_MIGRATIONS.length);
    await fresh.close();
  });

  it("two migrators at once apply each file once", async () => {
    const fresh = await createPgliteDb();
    const [a, b] = await Promise.all([applyMigrations(fresh), applyMigrations(fresh)]);
    expect(a.applied.length + b.applied.length).toBe(ALL_MIGRATIONS.length);
    await fresh.close();
  });

  it("a schema pasted in by hand (no schema_migrations) is recognised, later migrations still apply", async () => {
    const fresh = await createPgliteDb();
    await fresh.exec(fs.readFileSync(path.join(process.cwd(), "supabase/migrations/20261129000100_schema.sql"), "utf8"));
    const r = await applyMigrations(fresh);
    expect(r.applied).toEqual(ALL_MIGRATIONS.slice(1));
    expect(r.skipped).toEqual(["20261129000100_schema.sql"]);
    await fresh.close();
  });

  it("a failing migration reports its name and leaves no half-applied state", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mig-"));
    fs.writeFileSync(path.join(dir, "001_ok.sql"), "create table t1 (id int);");
    fs.writeFileSync(path.join(dir, "002_bad.sql"), "create table t2 (id int); select nope from missing;");
    const fresh = await createPgliteDb();
    await expect(applyMigrations(fresh, dir)).rejects.toThrow(/002_bad\.sql/);
    const t2 = await fresh.query("select to_regclass('public.t2')::text as r");
    expect((t2[0] as { r: string | null }).r).toBeNull();
    const done = await fresh.query<{ name: string }>("select name from schema_migrations");
    expect(done.map((d) => d.name)).toEqual(["001_ok.sql"]);
    await fresh.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("a missing migrations folder is not an error", async () => {
    const fresh = await createPgliteDb();
    const r = await applyMigrations(fresh, "/nonexistent/migrations");
    expect(r).toMatchObject({ applied: [], dirFound: false });
    await fresh.close();
  });
});

describe("database selection", () => {
  const env = (o: Record<string, string>) => getEnv({ ...o });
  it("DATABASE_URL means Postgres; no URL means in-memory only outside production", () => {
    expect(dbMode(env({ DATABASE_URL: "postgres://u:p@h/db" }))).toBe("pg");
    expect(dbMode(env({}))).toBe("pglite");
    expect(dbMode(env({ NODE_ENV: "test" }))).toBe("pglite");
    expect(dbMode(env({ NODE_ENV: "production" }))).toBe("none");
    expect(dbMode(env({ VERCEL: "1" }))).toBe("none");
    expect(dbMode(env({ VERCEL: "1", NODE_ENV: "development" }))).toBe("none");
  });

  it("the explicit local opt-in works in production mode but never on Vercel", () => {
    expect(dbMode(env({ NODE_ENV: "production", ALLOW_EPHEMERAL_DB: "1" }))).toBe("pglite");
    expect(dbMode(env({ VERCEL: "1", ALLOW_EPHEMERAL_DB: "1" }))).toBe("none");
  });

  it("without a database in production getDb refuses (503-style) and health reports db:false", async () => {
    setDbForTests(null);
    const saved = { ...process.env };
    try {
      delete process.env.DATABASE_URL;
      process.env.VERCEL = "1";
      await expect(getDb()).rejects.toBeInstanceOf(DbUnavailableError);
      const svc = createService({
        getStore: defaultGetStore, engine: (await import("../../src/lib/engine/api")), reader: (await import("../../src/lib/ai/port")),
        transport: { configured: false, send: async () => ({ messageId: "x" }) }, inbox: { configured: false, fetchNew: async () => ({ mails: [], uidValidity: "1" }), markSeen: async () => undefined },
        now: () => T, env: () => getEnv(process.env),
      });
      const h = await svc.health();
      expect(h.db).toBe(false);
      expect(h.ok).toBe(false);
      const err = await getDb().catch((e: unknown) => e);
      expect((err as DbUnavailableError).status).toBe(503);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  it("outside production with no URL a single in-memory database is shared and migrated", async () => {
    setDbForTests(null);
    const saved = { ...process.env };
    try {
      delete process.env.DATABASE_URL;
      delete process.env.VERCEL;
      const a = await getDb();
      const b = await getDb();
      expect(a).toBe(b);
      expect(a.kind).toBe("pglite");
      const t = await a.query("select to_regclass('public.runs')::text as r");
      expect((t[0] as { r: string }).r).toBe("runs");
      await a.close();
    } finally {
      (globalThis as unknown as { __curtainCallDb?: { promise: unknown } }).__curtainCallDb!.promise = null;
      Object.assign(process.env, saved);
    }
  });

  it("the pooler connection string is prepared for TLS without verification and without sslmode override", () => {
    const a = prepareConnection("postgresql://postgres.abc:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require");
    expect(a.ssl).toEqual({ rejectUnauthorized: false });
    expect(a.connectionString).not.toContain("sslmode");
    expect(prepareConnection("postgres://u:p@localhost:5432/db").ssl).toBe(false);
    expect(prepareConnection("postgres://u:p@db.example.com/db?sslmode=disable").ssl).toBe(false);
  });
});

describe("store: runs and guests", () => {
  it("creates a run and its guests in one transaction (all or nothing)", async () => {
    const run = await store.createRun(newRun());
    expect(run.phase).toBe("OPEN");
    expect(run.shortCode).toMatch(/^[a-z0-9]{6}$/);
    expect(run.hostEmail).toBe("host@example.com");
    expect(run.reminderGapMs).toBe(15 * 60_000);
    expect(run.windowMs).toBe(45 * 60_000);
    expect(run.startedAt).toBe(T);
    expect((await store.getGuests(run.runId)).map((g) => [g.idx, g.guestId, g.email])).toEqual([[1, "G001", "ann@example.com"], [2, "G002", "bob@example.com"]]);

    const dup = newRun({ guests: [{ guestId: "G1", name: "a", email: "a@x.com", vip: false }, { guestId: "G1", name: "b", email: "b@x.com", vip: false }] });
    await expect(store.createRun(dup)).rejects.toThrow();
    const runs = await db.query<{ c: number }>("select count(*)::int as c from runs");
    expect(runs[0]!.c).toBe(1);
  });

  it("handles big rosters", async () => {
    const guests = Array.from({ length: 1200 }, (_, i) => ({ guestId: `G${i + 1}`, name: `n${i}`, email: `g${i}@x.test`, vip: i % 7 === 0 }));
    const run = await store.createRun(newRun({ guests }));
    expect((await store.getGuests(run.runId))).toHaveLength(1200);
    expect((await store.guestCounts([run.runId]))[run.runId]).toBe(1200);
  });

  it("uuid checks keep garbage away from the database", async () => {
    expect(isUuid("nope")).toBe(false);
    expect(await store.getRun("nope")).toBeNull();
    expect(await store.getMessage("x")).toBeNull();
  });

  it("run lease: exclusive, renewable by the owner, recoverable after expiry, releasable", async () => {
    const run = await store.createRun(newRun());
    expect(await store.claimRunLease(run.runId, "a", T, 1000)).toBe(true);
    expect(await store.claimRunLease(run.runId, "b", T + 500, 1000)).toBe(false);
    expect(await store.claimRunLease(run.runId, "a", T + 500, 1000)).toBe(true);
    expect(await store.claimRunLease(run.runId, "b", T + 1400, 1000)).toBe(false);
    expect(await store.claimRunLease(run.runId, "b", T + 1600, 1000)).toBe(true);
    await store.releaseRunLease(run.runId, "a"); // not the owner: no effect
    expect(await store.claimRunLease(run.runId, "a", T + 1700, 1000)).toBe(false);
    await store.releaseRunLease(run.runId, "b");
    expect(await store.claimRunLease(run.runId, "a", T + 1700, 1000)).toBe(true);
  });

  it("OPEN -> CLOSING happens once; CLOSED needs CLOSING; early close keeps closes_at after started_at", async () => {
    const run = await store.createRun(newRun());
    expect(await store.finishClosing(run.runId, T)).toBe(false);
    const final = { rows: [], capacity: 10, totalHeadcount: 0, seatsFree: 10, dietary: [], waitlist: [], projectedMin: 0, projectedMax: 0, silentVips: [], finalEmail: { subject: "s", body: "b" }, escalations: [], guestNotices: [] };
    const [a, b] = await Promise.all([store.beginClosing(run.runId, final, []), store.beginClosing(run.runId, final, [])]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect((await store.getRun(run.runId))!.outcome).toMatchObject({ totalHeadcount: 0 });
    expect(await store.finishClosing(run.runId, T + 1)).toBe(true);
    expect(await store.finishClosing(run.runId, T + 2)).toBe(false);
    const r2 = await store.createRun(newRun());
    expect(await store.moveCloseTime(r2.runId, T - 99999)).toBe(true);
    expect((await store.getRun(r2.runId))!.closesAt).toBe(T + 1);
  });
});

describe("store: messages (exactly-once and the database rules)", () => {
  it("queueMessage is idempotent on (run, guest, kind, seq)", async () => {
    const run = await store.createRun(newRun());
    const a = await queue(run.runId, "G001", "REMINDER", 1);
    const b = await queue(run.runId, "G001", "REMINDER", 1);
    const c = await queue(run.runId, "G001", "REMINDER", 2);
    expect(a.status).toBe("queued");
    expect(b).toEqual({ status: "skipped", reason: "duplicate" });
    expect(c.status).toBe("queued");
    const rows = await Promise.all(Array.from({ length: 5 }, () => queue(run.runId, "G002", "INITIAL", 0, "bob@example.com")));
    expect(rows.filter((r) => r.status === "queued")).toHaveLength(1);
  });

  it("the database refuses what the brief forbids: reminder 3, a second clarification, a send to a do-not-contact guest", async () => {
    const run = await store.createRun(newRun());
    await expect(queue(run.runId, "G001", "REMINDER", 3)).rejects.toSatisfy((e: unknown) => sqlState(e) === "23514");
    await expect(queue(run.runId, "G001", "CLARIFY", 2)).rejects.toSatisfy((e: unknown) => sqlState(e) === "23514");
    await store.setDoNotContact(run.runId, "G001", true);
    expect(await queue(run.runId, "G001", "REMINDER", 1)).toEqual({ status: "skipped", reason: "do_not_contact" });
    // even raw SQL, bypassing the store, cannot do it
    await expect(db.query("insert into messages (run_id, guest_id, direction, kind, seq, to_addr, status) values ($1,'G001','OUT','REMINDER',2,'ann@example.com','sent')", [run.runId]))
      .rejects.toSatisfy((e: unknown) => isRaisedException(e) && /do-not-contact/.test((e as Error).message));
    // a failed row is allowed (it is the record of a refusal, never an email)
    await expect(db.query("insert into messages (run_id, guest_id, direction, kind, seq, to_addr, status) values ($1,'G001','OUT','REMINDER',2,'ann@example.com','failed')", [run.runId])).resolves.toBeDefined();
    // and after the guest changes their mind the same send is possible again
    await store.setDoNotContact(run.runId, "G001", false);
    expect((await queue(run.runId, "G001", "REMINDER", 1)).status).toBe("queued");
  });

  it("the database refuses any recipient that is not the host or a guest of the run", async () => {
    const run = await store.createRun(newRun());
    expect(await queue(run.runId, "G001", "REMINDER", 1, "caterer@food.com")).toEqual({ status: "skipped", reason: "recipient_not_allowed" });
    await expect(db.query("insert into messages (run_id, guest_id, direction, kind, seq, to_addr, status) values ($1,null,'OUT','FINAL_HEADCOUNT',0,'caterer@food.com','queued')", [run.runId]))
      .rejects.toSatisfy(isRaisedException);
    expect((await store.queueMessage({ runId: run.runId, guestId: null, kind: "FINAL_HEADCOUNT", seq: 0, to: "HOST@example.com", from: "x", subject: "s", body: "b", providerMessageId: "<f@x>", at: T })).status).toBe("queued");
    // roster-problem mail belongs to no run and goes to the (unverified) host address on the file
    expect((await store.queueMessage({ runId: null, guestId: null, kind: "ROSTER_PROBLEM", seq: 0, to: "someone@acme.in", from: "x", subject: "s", body: "b", providerMessageId: "<r@x>", at: T })).status).toBe("queued");
  });

  it("claims are exclusive; failures back off and stop at the attempt limit; deferral does not count", async () => {
    const run = await store.createRun(newRun());
    const q = await queue(run.runId, "G001", "INITIAL", 0);
    if (q.status !== "queued") throw new Error("queue");
    const [c1, c2] = await Promise.all([store.claimMessage(q.id, T, 60_000), store.claimMessage(q.id, T, 60_000)]);
    expect([c1, c2].filter(Boolean)).toHaveLength(1);
    expect((await store.listPendingOut(run.runId, T)).length).toBe(0); // claimed
    await store.markFailed(q.id, "boom", { permanent: false, retryAtMs: T + 10_000 });
    expect((await store.listPendingOut(run.runId, T + 5_000)).length).toBe(0); // backing off
    expect((await store.listPendingOut(run.runId, T + 10_000)).length).toBe(1);
    await store.claimMessage(q.id, T + 10_000, 1000);
    await store.deferMessage(q.id, "cap");
    expect((await store.getMessage(q.id))!.attempts).toBe(1);
    expect((await store.getMessage(q.id))!.status).toBe("failed");
    for (let i = 0; i < MAX_SEND_ATTEMPTS + 2; i++) {
      const c = await store.claimMessage(q.id, T + 100_000 + i * 10_000, 1000);
      if (c) await store.markFailed(q.id, "boom", { permanent: false, retryAtMs: T });
    }
    expect((await store.getMessage(q.id))!.attempts).toBe(MAX_SEND_ATTEMPTS);
    expect(await store.claimMessage(q.id, T + 999_999, 1000)).toBeNull();
    expect((await store.listPendingOut(run.runId, T + 999_999)).length).toBe(0);
  });

  it("markSent records the provider id, sandbox status and time", async () => {
    const run = await store.createRun(newRun());
    const q = await queue(run.runId, "G001", "INITIAL", 0);
    if (q.status !== "queued") throw new Error("queue");
    await store.claimMessage(q.id, T, 1000);
    await store.markSent(q.id, "sent", "<real@gmail>", T + 5);
    const m = (await store.getMessage(q.id))!;
    expect(m).toMatchObject({ status: "sent", providerMessageId: "<real@gmail>", sentAt: T + 5, at: T + 5 });
    expect(await store.findOutboundByProviderIds(["<real@gmail>", "<nope>"])).toEqual([{ runId: run.runId, guestId: "G001" }]);
  });

  it("inbound mail is stored once per provider message id, per run, and orphans once globally", async () => {
    const run = await store.createRun(newRun());
    const base = { guestId: "G001", kind: "REPLY" as const, to: "t", from: "ann@example.com", subject: "s", body: "yes", status: "received" as const, inReplyTo: null, at: T, processed: false, late: false };
    const a = await store.storeInbound({ ...base, runId: run.runId, providerMessageId: "<m1>" });
    const b = await store.storeInbound({ ...base, runId: run.runId, providerMessageId: "<m1>" });
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(false);
    expect(b.message!.id).toBe(a.message!.id);
    const o1 = await store.storeInbound({ ...base, runId: null, guestId: null, providerMessageId: "<orphan>", processed: true });
    const o2 = await store.storeInbound({ ...base, runId: null, guestId: null, providerMessageId: "<orphan>", processed: true });
    expect([o1.inserted, o2.inserted]).toEqual([true, false]);
    expect(await store.listOrphanMessages()).toHaveLength(1);
    expect((await store.listUnprocessedInbound(run.runId, T)).map((m) => m.id)).toEqual([a.message!.id]);
    expect(await store.claimInbound(a.message!.id, T, 1000)).not.toBeNull();
    expect(await store.claimInbound(a.message!.id, T, 1000)).toBeNull();
  });
});

describe("store: history, audit, kv, counters", () => {
  it("saveReading is atomic and once: reading + processed + do-not-contact + audit, or nothing", async () => {
    const run = await store.createRun(newRun());
    const m = await store.storeInbound({ runId: run.runId, guestId: "G001", kind: "REPLY", to: "t", from: "f", subject: "s", body: "no", status: "received", providerMessageId: "<r1>", inReplyTo: null, at: T, processed: false, late: false });
    const reading = { intent: "DECLINING" as const, extraSeats: null, extraSeatsAmbiguous: false, dietary: [], confidence: 0.9, source: "gemini" as const, rationale: "says no", model: "m" };
    const audit = [{ runId: run.runId, guestId: "G001", actor: "gemini" as const, action: "REPLY_READ", reason: "says no" }];
    expect(await store.saveReading({ runId: run.runId, guestId: "G001", messageId: m.message!.id, atMs: T + 1, reading, doNotContact: true, audit })).toBe(true);
    expect(await store.saveReading({ runId: run.runId, guestId: "G001", messageId: m.message!.id, atMs: T + 1, reading, doNotContact: true, audit })).toBe(false);
    expect((await store.getGuests(run.runId))[0]!.doNotContact).toBe(true);
    const h = await store.loadHistory(run.runId);
    expect(h.readings).toHaveLength(1);
    expect(h.readings[0]!.reading).toMatchObject({ intent: "DECLINING", confidence: 0.9, source: "gemini", model: "m" });
    expect((await store.listAudit(run.runId))).toHaveLength(1);
    // a reading the database rejects leaves the message unprocessed
    const m2 = await store.storeInbound({ runId: run.runId, guestId: "G002", kind: "REPLY", to: "t", from: "f", subject: "s", body: "x", status: "received", providerMessageId: "<r2>", inReplyTo: null, at: T, processed: false, late: false });
    await expect(store.saveReading({ runId: run.runId, guestId: "G002", messageId: m2.message!.id, atMs: T, reading: { ...reading, confidence: 7 }, doNotContact: null, audit: [] })).rejects.toThrow();
    expect((await store.listUnprocessedInbound(run.runId, T)).map((x) => x.id)).toContain(m2.message!.id);
  });

  it("history tables are append-only, even for raw SQL", async () => {
    const run = await store.createRun(newRun());
    await store.audit({ runId: run.runId, actor: "system", action: "X", reason: "r" });
    await expect(db.query("update audit set action = 'Y'")).rejects.toSatisfy(isRaisedException);
    await expect(db.query("delete from audit")).rejects.toSatisfy(isRaisedException);
    await store.addOverride(run.runId, "G001", 2, "phoned", T, []);
    await expect(db.query("delete from host_overrides")).rejects.toSatisfy(isRaisedException);
    await expect(store.addOverride(run.runId, "G001", 2, "x", T, [])).rejects.toThrow(); // the table itself needs a reason of 3+ characters
  });

  it("host overrides are refused once the run is no longer open", async () => {
    const run = await store.createRun(newRun());
    await store.cancelRun(run.runId, T);
    expect(await store.addOverride(run.runId, "G001", 2, "late", T, [])).toBe(false);
  });

  it("kv get/set, and a named lock with expiry", async () => {
    expect(await store.kvGet("imap_cursor")).toBeNull();
    await store.kvSet("imap_cursor", { uidValidity: "1", lastUid: 7 });
    await store.kvSet("imap_cursor", { uidValidity: "1", lastUid: 9 });
    expect(await store.kvGet("imap_cursor")).toEqual({ uidValidity: "1", lastUid: 9 });
    expect(await store.kvClaimLease("lock", "a", T, 1000)).toBe(true);
    expect(await store.kvClaimLease("lock", "b", T + 500, 1000)).toBe(false);
    expect(await store.kvClaimLease("lock", "b", T + 1500, 1000)).toBe(true);
    await store.kvReleaseLease("lock", "b");
    expect(await store.kvClaimLease("lock", "a", T + 1501, 1000)).toBe(true);
  });

  it("rate limit windows count per key and reset with the window", async () => {
    expect(await store.hitRateLimit("upload:ip1", 60_000, T)).toBe(1);
    expect(await store.hitRateLimit("upload:ip1", 60_000, T + 1000)).toBe(2);
    expect(await store.hitRateLimit("upload:ip2", 60_000, T)).toBe(1);
    expect(await store.hitRateLimit("upload:ip1", 60_000, T + 61_000)).toBe(1);
    await store.pruneRateLimits(T + 10 * 86_400_000);
    const left = await db.query<{ c: number }>("select count(*)::int as c from rate_limits");
    expect(left[0]!.c).toBe(0);
  });

  it("the live counter is atomic and never exceeds the cap", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => store.reserveLiveSend(T, 4)));
    expect(results.filter(Boolean)).toHaveLength(4);
    expect(await store.liveSendsToday(T)).toBe(4);
    await store.releaseLiveSend(T);
    expect(await store.reserveLiveSend(T, 4)).toBe(true);
    expect(await store.reserveLiveSend(T, 4)).toBe(false);
    expect(await store.reserveLiveSend(T + 86_400_000, 4)).toBe(true);
    expect(await store.reserveLiveSend(T, 0)).toBe(false);
  });

  it("ai calls are logged", async () => {
    const run = await store.createRun(newRun());
    await store.logAiCall({ runId: run.runId, guestId: "G001", model: "gemini-x", ok: false, promptTokens: 12, outputTokens: 3, latencyMs: 450, error: "timeout", atMs: T });
    const rows = await db.query<{ model: string; ok: boolean; error: string }>("select model, ok, error from ai_calls");
    expect(rows).toEqual([{ model: "gemini-x", ok: false, error: "timeout" }]);
  });

  it("error helpers recognise driver errors", async () => {
    const run = await store.createRun(newRun());
    await expect(store.createRun(newRun({ shortCode: run.shortCode, guests: [] })).then(() => "ok")).resolves.toBe("ok"); // a clash retries with a new code
    const err = await db.query("insert into kv (key, value) values ('a','1'), ('a','2')").catch((e: unknown) => e);
    expect(isUniqueViolation(err)).toBe(true);
    const u = await db.query("insert into runs (short_code, event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes, closes_at) select short_code, 'e','n',1,'h@x.com',1,1, now() + interval '1 hour' from runs limit 1").catch((e: unknown) => e);
    expect(isUniqueViolation(u)).toBe(true);
  });
});

describe("store: batch queue", () => {
  it("queues many at once, skips duplicates, and falls back row by row when the database refuses one", async () => {
    const guests = Array.from({ length: 40 }, (_, i) => ({ guestId: `G${i + 1}`, name: `n${i}`, email: `g${i + 1}@x.test`, vip: false }));
    const run = await store.createRun(newRun({ guests }));
    const mk = (g: string, kind: "INITIAL" | "REMINDER", seq: number) => ({
      runId: run.runId, guestId: g, kind, seq, to: `g${g.slice(1)}@x.test`, from: "me@x.test", subject: "s", body: "b", html: null, providerMessageId: `<${g}.${kind}.${seq}@x>`, at: T,
    });
    const first = await store.queueMessages(guests.map((g) => mk(g.guestId, "INITIAL", 0)));
    expect(first.every((r) => r.status === "queued")).toBe(true);
    const again = await store.queueMessages([...guests.slice(0, 5).map((g) => mk(g.guestId, "INITIAL", 0)), mk("G6", "REMINDER", 1)]);
    expect(again.map((r) => r.status)).toEqual(["skipped", "skipped", "skipped", "skipped", "skipped", "queued"]);
    await store.setDoNotContact(run.runId, "G7", true);
    const mixed = await store.queueMessages([mk("G8", "REMINDER", 1), mk("G7", "REMINDER", 1), mk("G9", "REMINDER", 1)]);
    expect(mixed).toEqual([expect.objectContaining({ status: "queued" }), { status: "skipped", reason: "do_not_contact" }, expect.objectContaining({ status: "queued" })]);
    const n = await db.query<{ c: number }>("select count(*)::int as c from messages");
    expect(n[0]!.c).toBe(40 + 1 + 2);
    expect(await store.queueMessages([])).toEqual([]);
  });
});
