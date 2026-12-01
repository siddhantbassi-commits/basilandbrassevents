/**
 * GRADER SIMULATOR: behaves like the automated marker that tests the deployed app.
 *
 *   npx tsx scripts/grader-sim.ts                       everything against BASE_URL (default http://localhost:3000)
 *   npx tsx scripts/grader-sim.ts --only health         health | valid | exceptions (comma separated allowed)
 *   npx tsx scripts/grader-sim.ts --concurrency 8       scenarios and cases in flight at once (default 4)
 *   npx tsx scripts/grader-sim.ts --filter V05          only ids containing this text
 *   npx tsx scripts/grader-sim.ts --speed 120           clock_speed for sandbox runs (default 10: six real seconds = one virtual minute; the AI reader needs two to three seconds per reply, so a faster clock makes the reading itself take a visible share of a virtual minute)
 *   npx tsx scripts/grader-sim.ts --verbose             print every check
 *   --no-spoof-ip / --spoof-ip                          random x-forwarded-for per request (default on for localhost, so the per-address upload limit cannot throttle the run)
 *
 * Env: BASE_URL, and optionally CRON_SECRET (only used to check the worker endpoint accepts it; never read from a file).
 * Exit code is non-zero when anything fails. Failures are never hidden: if the service is not finished the table says so.
 */
import { CaseResult, Checks, errorText } from "./lib/check";
import { EXCEPTION_CASES, ExcCtx, runCase } from "./lib/exceptions";
import { Api, arr, obj, str } from "./lib/http";
import { Abort, Ctx, Run } from "./lib/run";
import { SCENARIOS } from "./lib/scenarios";
import { buildSimple } from "./lib/xlsx-builder";

interface Options {
  base: string;
  only: Set<string>;
  concurrency: number;
  filter: string;
  speed: number;
  verbose: boolean;
  spoof: boolean | undefined;
}

function parseArgs(argv: string[]): Options {
  const o: Options = { base: process.env.BASE_URL ?? "http://localhost:3000", only: new Set(["health", "valid", "exceptions"]), concurrency: 4, filter: "", speed: 10, verbose: false, spoof: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    const next = () => argv[++i] ?? "";
    if (a === "--only") {
      o.only = new Set(next().split(",").map((s) => s.trim()).filter(Boolean));
      for (const k of o.only) if (!["health", "valid", "exceptions"].includes(k)) fatal(`--only accepts health, valid or exceptions (got "${k}")`);
    } else if (a.startsWith("--only=")) {
      o.only = new Set(a.slice(7).split(",").map((s) => s.trim()).filter(Boolean));
    } else if (a === "--concurrency" || a === "-c") o.concurrency = Math.max(1, Math.min(32, Number(next()) || 4));
    else if (a.startsWith("--concurrency=")) o.concurrency = Math.max(1, Math.min(32, Number(a.slice(14)) || 4));
    else if (a === "--filter") o.filter = next();
    else if (a === "--speed") o.speed = Math.max(1, Number(next()) || 10);
    else if (a === "--verbose" || a === "-v") o.verbose = true;
    else if (a === "--spoof-ip") o.spoof = true;
    else if (a === "--no-spoof-ip") o.spoof = false;
    else if (a === "--help" || a === "-h") {
      console.log("Usage: npx tsx scripts/grader-sim.ts [--only health|valid|exceptions] [--concurrency N] [--filter text] [--speed N] [--verbose]");
      process.exit(0);
    } else fatal(`unknown argument ${a}`);
  }
  return o;
}

function fatal(msg: string): never {
  console.error(`grader-sim: ${msg}`);
  process.exit(2);
}

async function pool<T>(items: T[], n: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      await work(items[i] as T);
    }
  });
  await Promise.all(workers);
}

const COLOR = process.stdout.isTTY === true;
const paint = (code: number, s: string) => (COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);
const green = (s: string) => paint(32, s);
const red = (s: string) => paint(31, s);
const dim = (s: string) => paint(2, s);

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new Abort(`timed out after ${Math.round(ms / 1000)} s (${what})`)), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

const results: CaseResult[] = [];

function record(group: CaseResult["group"], id: string, title: string, checks: Checks, ms: number, extraFailure?: string): CaseResult {
  const failures = checks.failures.map((f) => `${f.name}: ${f.detail}`);
  if (extraFailure) failures.unshift(extraFailure);
  const r: CaseResult = { group, id, title, passed: failures.length === 0 && (checks.items.length > 0 || extraFailure === undefined), ms, checks: checks.items.length, failures, notes: checks.notes };
  if (failures.length === 0 && checks.items.length === 0) r.passed = false;
  results.push(r);
  console.log(`${r.passed ? green("PASS") : red("FAIL")} ${group.padEnd(10)} ${id.padEnd(4)} ${(ms / 1000).toFixed(1).padStart(5)}s  ${title}`);
  if (!r.passed) for (const f of failures.slice(0, 4)) console.log(`       ${red("-")} ${f.slice(0, 260)}`);
  return r;
}

// ------------------------------------------------------------------ health

async function healthGroup(api: Api, opts: Options, label: "health" | "health-after"): Promise<void> {
  const wanted = (id: string) => opts.filter === "" || id.includes(opts.filter) || label.includes(opts.filter);
  const cases: { id: string; title: string; run: (c: Checks) => Promise<void> }[] = [
    {
      id: "H01",
      title: "GET / answers 200 quickly",
      async run(c) {
        const r = await api.get("/");
        c.ok("GET / is 200", r.status === 200, `status ${r.status}: ${r.text.slice(0, 120)}`);
        c.ok("GET / answers in under 5 s", r.ms < 5000, `${r.ms} ms`);
        c.ok("GET / is HTML", (r.headers.get("content-type") ?? "").includes("html"), `content-type ${r.headers.get("content-type") ?? "(none)"}`);
        c.note(`${r.ms} ms`);
      },
    },
    {
      id: "H02",
      title: "GET /api/health is 200, fast, ok:true, reports db/ai/mail",
      async run(c) {
        const r = await api.get("/api/health");
        const j = obj(r.json);
        c.ok("health is 200", r.status === 200, `status ${r.status}: ${r.text.slice(0, 160)}`);
        c.ok("health answers in under 3 s", r.ms < 3000, `${r.ms} ms`);
        c.ok("health is JSON with ok:true", j.ok === true, `body: ${r.text.slice(0, 200)}`);
        c.ok("health reports db, ai and mail", typeof j.db === "boolean" && typeof j.ai === "boolean" && typeof obj(j.mail).smtp === "boolean", `body: ${r.text.slice(0, 200)}`);
        c.ok("health says no-store", (r.headers.get("cache-control") ?? "").includes("no-store"), `cache-control ${r.headers.get("cache-control") ?? "(none)"}`);
        c.note(`${r.ms} ms; db=${String(j.db)} ai=${String(j.ai)} mail=${JSON.stringify(j.mail)} commit=${str(j.commit)}`);
      },
    },
    {
      id: "H03",
      title: "GET /api/openapi.json is a 3.1 document covering the endpoints",
      async run(c) {
        const r = await api.get("/api/openapi.json");
        const j = obj(r.json);
        c.ok("openapi is 200 JSON", r.status === 200 && Object.keys(j).length > 0, `status ${r.status}`);
        c.ok("openapi version 3.1", str(j.openapi).startsWith("3.1"), `openapi: ${str(j.openapi)}`);
        const paths = Object.keys(obj(j.paths));
        for (const p of ["/api/events", "/api/events/{id}", "/api/events/{id}/final", "/api/events/{id}/messages", "/api/events/{id}/replies", "/api/events/{id}/close", "/api/events/{id}/cancel", "/api/events/{id}/override", "/api/validate", "/api/worker/tick", "/api/health", "/api/openapi.json"]) {
          c.ok(`documents ${p}`, paths.includes(p), `paths: ${paths.join(", ").slice(0, 200)}`);
        }
      },
    },
    {
      id: "H04",
      title: "CORS and cache headers",
      async run(c) {
        const pre = await api.send("OPTIONS", "/api/events", { headers: { origin: "https://marker.example", "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
        c.ok("OPTIONS answers 2xx", pre.status >= 200 && pre.status < 300, `status ${pre.status}`);
        c.ok("OPTIONS allows any origin", pre.headers.get("access-control-allow-origin") === "*", `ACAO ${pre.headers.get("access-control-allow-origin") ?? "(none)"}`);
        c.ok("OPTIONS allows POST", /POST/i.test(pre.headers.get("access-control-allow-methods") ?? ""), `methods ${pre.headers.get("access-control-allow-methods") ?? "(none)"}`);
        const g = await api.get("/api/events?limit=5&tick=0", { headers: { origin: "https://marker.example" } });
        c.ok("GET list is 200 with open CORS and no-store", g.status === 200 && g.headers.get("access-control-allow-origin") === "*" && (g.headers.get("cache-control") ?? "").includes("no-store"), `status ${g.status}, ACAO ${g.headers.get("access-control-allow-origin") ?? "(none)"}, cc ${g.headers.get("cache-control") ?? "(none)"}`);
        c.ok("GET list has {ok:true, events:[...]}", obj(g.json).ok === true && Array.isArray(obj(g.json).events), `body: ${g.text.slice(0, 200)}`);
      },
    },
    {
      id: "H05",
      title: "worker tick is protected; accepts the secret when CRON_SECRET is provided",
      async run(c) {
        const bad = await api.send("POST", "/api/worker/tick");
        c.ok("tick without a secret is 401", bad.status === 401, `status ${bad.status}`);
        const secret = process.env.CRON_SECRET;
        if (secret) {
          const good = await api.send("POST", "/api/worker/tick", { headers: { "x-cron-secret": secret } });
          c.ok("tick with the secret is 200 and ok:true", good.status === 200 && obj(good.json).ok === true, `status ${good.status}: ${good.text.slice(0, 200)}`);
          const bearer = await api.send("POST", "/api/worker/tick", { headers: { authorization: `Bearer ${secret}` } });
          c.ok("tick with Authorization: Bearer is 200", bearer.status === 200, `status ${bearer.status}`);
        } else c.note("CRON_SECRET not set in this shell: positive tick check skipped");
      },
    },
  ];
  for (const hc of cases) {
    if (!wanted(hc.id)) continue;
    const started = Date.now();
    const checks = new Checks();
    let abort: string | undefined;
    try {
      await withTimeout(hc.run(checks), 60_000, hc.id);
    } catch (e) {
      abort = `aborted: ${errorText(e)}`;
    }
    record("health", label === "health" ? hc.id : `${hc.id}b`, label === "health" ? hc.title : `${hc.title} (after the other tests)`, checks, Date.now() - started, abort);
    if (label === "health-after" && hc.id === "H02") break; // the post-run recheck only needs the first two
  }
}

// ------------------------------------------------------------------ valid scenarios

async function validGroup(api: Api, opts: Options): Promise<void> {
  const list = SCENARIOS.filter((s) => opts.filter === "" || s.id.includes(opts.filter) || s.title.includes(opts.filter));
  await pool(list, opts.concurrency, async (s) => {
    const started = Date.now();
    const checks = new Checks();
    const ctx: Ctx = { api, checks, speed: opts.speed, verbose: opts.verbose };
    let abort: string | undefined;
    try {
      await withTimeout(s.run(ctx), 240_000, s.id);
    } catch (e) {
      abort = `aborted: ${errorText(e)}`;
    }
    record("valid", s.id, s.title, checks, Date.now() - started, abort);
    if (opts.verbose) for (const i of checks.items) console.log(`         ${i.ok ? green("ok  ") : red("FAIL")} ${i.name}${i.ok ? "" : ` (${i.detail})`}`);
  });
}

// ------------------------------------------------------------------ exceptions

async function exceptionsGroup(api: Api, opts: Options): Promise<void> {
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const cases = EXCEPTION_CASES.filter((c) => opts.filter === "" || c.id.includes(opts.filter) || c.title.includes(opts.filter));
  const eids = new Map<string, boolean>(); // eventId -> created a run on purpose
  const createdRuns: string[] = [];
  let shared: Promise<{ runId: string; guests: string[] }> | null = null;

  const sharedRun = (): Promise<{ runId: string; guests: string[] }> => {
    shared ??= (async () => {
      const spec = { tag: "excshared", eventId: `EXC-SHARED-${stamp}`, capacity: 10, gapMinutes: 30, windowMinutes: 60, guests: [{ id: "G001" }, { id: "G002" }, { id: "G003" }] };
      const bytes = await buildSimple(spec);
      const res = await api.uploadMultipart(`/api/events?mail_mode=sandbox&clock_speed=${opts.speed}`, bytes);
      const runId = str(obj(res.json).runId);
      if (res.status !== 201 || !runId) throw new Abort(`could not create the shared run for reply/override cases (${res.status}: ${res.text.slice(0, 150)})`);
      createdRuns.push(runId);
      return { runId, guests: ["G001", "G002", "G003"] };
    })();
    return shared;
  };

  await pool(cases, opts.concurrency, async (c) => {
    const started = Date.now();
    const checks = new Checks();
    const eid = `EXC-${c.id}-${stamp}`;
    const x: ExcCtx = { api, eid, sharedRun, speed: opts.speed };
    eids.set(eid, c.expect.creates === true);
    let abort: string | undefined;
    try {
      const { createdRunId } = await withTimeout(runCase(api, c, x, checks), 120_000, c.id);
      if (createdRunId) createdRuns.push(createdRunId);
    } catch (e) {
      abort = `aborted: ${errorText(e)}`;
    }
    record("exceptions", c.id, c.title, checks, Date.now() - started, abort);
  });

  // Tidy: cancel the runs the valid-edge cases and the shared helper created.
  await pool(createdRuns, opts.concurrency, async (runId) => {
    await api.send("POST", `/api/events/${runId}/cancel`);
  });

  // No guest can have been emailed unless a run exists: no rejected upload may have created one.
  if (cases.some((c) => c.expect.status !== 201 && c.id.startsWith("E"))) {
    const started = Date.now();
    const checks = new Checks();
    const list = await api.get("/api/events?limit=200&tick=0");
    const events = arr(obj(list.json).events);
    checks.ok("listing runs works", list.status === 200 && Array.isArray(obj(list.json).events), `status ${list.status}: ${list.text.slice(0, 150)}`);
    const rejected = new Set([...eids.entries()].filter(([, created]) => !created).map(([id]) => id));
    const leaked = events.map((e) => str(obj(e).eventId)).filter((id) => rejected.has(id));
    checks.ok("no run (so no guest email) exists for any rejected, invalid or validate-only upload", leaked.length === 0, `runs exist for: ${[...new Set(leaked)].slice(0, 8).join(", ")}`);
    record("exceptions", "E99", "rejected uploads created no run and emailed no guest", checks, Date.now() - started);
  }
}

// ------------------------------------------------------------------ table

function printTable(): void {
  const rows = results;
  const w = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "~" : s.padEnd(n));
  console.log("\n" + "=".repeat(100));
  console.log(`${w("RESULT", 7)}${w("GROUP", 12)}${w("ID", 6)}${w("TIME", 8)}${w("CHECKS", 8)}TITLE`);
  console.log("-".repeat(100));
  for (const r of rows) console.log(`${(r.passed ? green : red)(w(r.passed ? "PASS" : "FAIL", 7))}${w(r.group, 12)}${w(r.id, 6)}${w((r.ms / 1000).toFixed(1) + "s", 8)}${w(String(r.checks), 8)}${r.title.slice(0, 70)}`);
  console.log("=".repeat(100));
  const failed = rows.filter((r) => !r.passed);
  if (failed.length > 0) {
    console.log(red("\nFAILURES"));
    for (const r of failed) {
      console.log(`\n${r.group} ${r.id}: ${r.title}`);
      for (const f of r.failures) console.log(`  - ${f.slice(0, 500)}`);
    }
  }
  const notes = rows.filter((r) => r.notes.length > 0);
  if (notes.length > 0) {
    console.log(dim("\nNotes"));
    for (const r of notes) console.log(dim(`  ${r.id}: ${r.notes.join("; ")}`));
  }
}

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2));
  const api = new Api(opts.base, opts.verbose, opts.spoof);
  const started = Date.now();
  console.log(`grader-sim against ${opts.base}  (groups: ${[...opts.only].join(", ")}; concurrency ${opts.concurrency}; clock_speed ${opts.speed})`);

  // Reachability first: if nothing answers, say so once instead of failing every case with a network error.
  const probe = await api.get("/api/health");
  if (probe.status === 0) console.log(red(`warning: ${opts.base} did not answer (${probe.text}). Every case will fail.`));

  if (opts.only.has("health")) await healthGroup(api, opts, "health");
  if (opts.only.has("valid")) await validGroup(api, opts);
  if (opts.only.has("exceptions")) await exceptionsGroup(api, opts);
  if (opts.only.has("valid") || opts.only.has("exceptions")) await healthGroup(api, opts, "health-after");

  printTable();
  const failed = results.filter((r) => !r.passed).length;
  const checks = results.reduce((n, r) => n + r.checks, 0);
  console.log(`\n${results.length - failed} passed, ${failed} failed, ${results.length} cases, ${checks} checks, ${api.requests} requests${api.retried429 > 0 ? `, ${api.retried429} rate-limit (429) waits` : ""}${api.netRetries > 0 ? `, ${api.netRetries} dropped-connection retries` : ""}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  console.log(failed === 0 ? green("ALL PASS") : red("FAILED"));
  return failed === 0 && results.length > 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`grader-sim crashed: ${errorText(e)}`);
    process.exit(2);
  },
);
