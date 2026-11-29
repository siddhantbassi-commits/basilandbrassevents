import { expect, type Page, type ConsoleMessage } from "@playwright/test";
import path from "node:path";
import fs from "node:fs";

export const ROUTES = ["/", "/green-room", "/events", "/mail", "/insights", "/ask", "/how-it-works", "/trust", "/api-docs", "/help", "/privacy", "/demo"];

/** Collects console errors and page errors; known harmless noise is ignored. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m: ConsoleMessage) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/favicon|Failed to load resource: the server responded with a status of (401|404)/.test(t)) return;
    errors.push(`console: ${t}`);
  });
  page.on("requestfailed", (r) => {
    const u = r.url();
    if (/fonts\.g(static|oogleapis)/.test(u) || r.failure()?.errorText === "net::ERR_ABORTED") return;
    errors.push(`requestfailed: ${u} ${r.failure()?.errorText}`);
  });
  return errors;
}

/** Builds a roster in a temp file using the project's own test helper. */
export async function writeRoster(name: string, opts: Parameters<typeof import("../helpers/xlsx").buildRosterXlsx>[0]): Promise<string> {
  const { buildRosterXlsx } = await import("../helpers/xlsx");
  const bytes = await buildRosterXlsx(opts);
  const dir = path.join(process.cwd(), "test-results", "rosters");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return file;
}

export async function noHorizontalScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over, "page scrolls sideways").toBeLessThanOrEqual(1);
}
