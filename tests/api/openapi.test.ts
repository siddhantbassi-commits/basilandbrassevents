import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildOpenApiDocument } from "@/lib/api/openapi";

type Doc = {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, { operationId?: string; responses?: Record<string, unknown>; parameters?: { name: string; in: string }[] }>>;
  components: { schemas: Record<string, unknown> };
};

const doc = buildOpenApiDocument("http://localhost:3000") as unknown as Doc;
const API_DIR = path.resolve(__dirname, "../../src/app/api");

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return routeFiles(p);
    return e.name === "route.ts" || e.name === "route.js" ? [p] : [];
  });
}

/** src/app/api/events/[id]/final/route.ts -> /api/events/{id}/final */
function openApiPath(file: string): string {
  const rel = path.relative(path.resolve(__dirname, "../../src/app"), path.dirname(file)).split(path.sep).join("/");
  return "/" + rel.replace(/\[([^\]]+)\]/g, "{$1}");
}

/** Methods a route really handles: `export const GET = route(...)` / routeWithId(...). 405 stubs and OPTIONS do not count. */
function handledMethods(file: string): string[] {
  const src = fs.readFileSync(file, "utf8");
  return [...src.matchAll(/export (?:const|async function|function) (GET|POST|PUT|PATCH|DELETE)\b\s*(?:=\s*(route|routeWithId)\(|\()/g)]
    .filter((m) => m[2] !== undefined || /export (?:async )?function/.test(m[0]))
    .map((m) => (m[1] ?? "").toLowerCase());
}

describe("openapi document", () => {
  it("is OpenAPI 3.1 and JSON serialisable", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info.title).toBeTruthy();
    expect(() => JSON.stringify(doc)).not.toThrow();
  });

  const files = routeFiles(API_DIR);

  it("finds the route files", () => {
    expect(files.length).toBeGreaterThanOrEqual(14);
  });

  it.each(files.map((f) => [openApiPath(f), f]))("documents %s with every handled method", (p, file) => {
    const entry = doc.paths[p as string];
    expect(entry, `${p} (from ${path.relative(process.cwd(), file as string)}) has no entry in src/lib/api/openapi.ts`).toBeDefined();
    for (const m of handledMethods(file as string)) {
      expect(entry?.[m], `${m.toUpperCase()} ${p} is handled by the route but missing from openapi.ts`).toBeDefined();
    }
  });

  it("documents nothing that has no route file", () => {
    const real = new Set(files.map(openApiPath));
    for (const p of Object.keys(doc.paths)) expect(real.has(p), `${p} is in openapi.ts but has no route file`).toBe(true);
    // and every documented method exists in the route
    for (const file of files) {
      const methods = new Set(handledMethods(file));
      for (const m of Object.keys(doc.paths[openApiPath(file)] ?? {})) expect(methods.has(m), `${m.toUpperCase()} ${openApiPath(file)} documented but not handled`).toBe(true);
    }
  });

  it("every path parameter in the URL is declared, every operation has an id and responses", () => {
    const ids = new Set<string>();
    for (const [p, ops] of Object.entries(doc.paths)) {
      const names = [...p.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);
      for (const [method, op] of Object.entries(ops)) {
        expect(op.operationId, `${method} ${p}`).toBeTruthy();
        expect(ids.has(op.operationId ?? ""), `duplicate operationId ${op.operationId}`).toBe(false);
        ids.add(op.operationId ?? "");
        expect(Object.keys(op.responses ?? {}).length, `${method} ${p}`).toBeGreaterThan(0);
        for (const n of names) expect(op.parameters?.some((x) => x.in === "path" && x.name === n), `${method} ${p} lacks path parameter ${n}`).toBe(true);
      }
    }
  });

  it("every $ref resolves", () => {
    const text = JSON.stringify(doc);
    for (const m of text.matchAll(/#\/components\/schemas\/([A-Za-z0-9_]+)/g)) {
      expect(doc.components.schemas[m[1] ?? ""], `unresolved $ref ${m[1]}`).toBeDefined();
    }
  });

  it("intake endpoints document 201 and the error statuses", () => {
    for (const p of ["/api/events", "/api/upload", "/api/rosters"]) {
      const r = doc.paths[p]?.post?.responses ?? {};
      for (const s of ["201", "400", "413", "415", "422", "429", "500"]) expect(r[s], `${p} ${s}`).toBeDefined();
    }
    expect(doc.paths["/api/worker/tick"]?.post?.responses?.["401"]).toBeDefined();
  });

  it("the route detection itself works (guards against a silently empty check)", () => {
    const events = files.find((f) => openApiPath(f) === "/api/events");
    expect(handledMethods(events ?? "")).toEqual(expect.arrayContaining(["get", "post"]));
    expect(handledMethods(events ?? "")).not.toContain("delete");
  });
});
