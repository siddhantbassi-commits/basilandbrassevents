import { spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SIM = path.resolve(__dirname, "../../scripts/grader-sim.ts");
const TSX = path.resolve(__dirname, "../../node_modules/.bin/tsx");

function runSim(base: string, args: string[]): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(TSX, [SIM, ...args], { env: { ...process.env, BASE_URL: base, CRON_SECRET: "" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out += d.toString()));
    child.on("close", (code) => resolve({ code, out }));
  });
}

let broken: http.Server;
let brokenUrl = "";
let teapot: http.Server;
let teapotUrl = "";

function listen(handler: http.RequestListener): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }));
  });
}

beforeAll(async () => {
  // A server that is "not implemented yet": every request is a 500 with an HTML error page.
  const a = await listen((_req, res) => {
    res.statusCode = 500;
    res.setHeader("content-type", "text/html");
    res.end("<h1>Internal Server Error</h1>");
  });
  broken = a.server;
  brokenUrl = a.url;
  // A server that gives 200 {ok:true} to everything: roster rejections must be seen as failures too.
  const b = await listen((_req, res) => {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
  teapot = b.server;
  teapotUrl = b.url;
});

afterAll(() => {
  broken.close();
  teapot.close();
});

describe("grader-sim end to end against stub servers", () => {
  it("fails loudly (exit 1, FAIL rows) against a broken service instead of hiding it", async () => {
    const r = await runSim(brokenUrl, ["--only", "exceptions", "--filter", "E0", "--concurrency", "4"]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL\s+exceptions\s+E01/);
    expect(r.out).toContain("FAILED");
    expect(r.out).toMatch(/\d+ failed/);
    expect(r.out).not.toMatch(/ALL PASS/);
  }, 60_000);

  it("health checks fail against a broken service", async () => {
    const r = await runSim(brokenUrl, ["--only", "health"]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL\s+health\s+H02/);
  }, 60_000);

  it("a server that says ok to everything cannot pass the exception cases", async () => {
    const r = await runSim(teapotUrl, ["--only", "exceptions", "--filter", "E2", "--concurrency", "4"]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/FAIL\s+exceptions\s+E21/);
  }, 60_000);

  it("an unreachable server is reported once and exits non-zero without hanging", async () => {
    const r = await runSim("http://127.0.0.1:9", ["--only", "health"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("did not answer");
  }, 60_000);

  it("rejects unknown flags and --only values with exit code 2", async () => {
    expect((await runSim("http://127.0.0.1:9", ["--only", "nonsense"])).code).toBe(2);
    expect((await runSim("http://127.0.0.1:9", ["--bogus"])).code).toBe(2);
  }, 30_000);

  it("--help prints usage and exits 0", async () => {
    const r = await runSim("http://127.0.0.1:9", ["--help"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("--only");
  }, 30_000);
});
