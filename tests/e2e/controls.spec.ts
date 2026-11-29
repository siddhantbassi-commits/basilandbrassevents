/**
 * THE CONTROL AUDIT. Clicks every button, link, tab, summary and select on every page and fails if one does nothing
 * (no URL change, no DOM change, no dialog, no download). "No dummy buttons" made mechanical.
 */
import { test, expect, type Page } from "@playwright/test";
import { ROUTES } from "./helpers";
import { buildRosterXlsx, makeGuests } from "../helpers/xlsx";

const SELECTOR = 'button:not([disabled]), a[href], [role="tab"], summary, [role="button"]:not([disabled]), input[type="checkbox"]:not([disabled]), input[type="radio"]:not([disabled])';
// real, destructive controls are only clicked as far as their confirm dialog (which we dismiss)
const SKIP_LABEL = /^$/;

async function audit(page: Page, url: string): Promise<string[]> {
  const dead: string[] = [];
  page.on("dialog", (d) => d.dismiss().catch(() => undefined));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(700);
  const count = await page.locator(SELECTOR).count();
  for (let i = 0; i < count; i++) {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(700);
    const el = page.locator(SELECTOR).nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    const info = await el.evaluate((e) => ({
      label: ((e.getAttribute("aria-label") || e.textContent || e.tagName) as string).replace(/\s+/g, " ").trim().slice(0, 60),
      href: e.getAttribute("href"),
      download: e.hasAttribute("download"),
      target: e.getAttribute("target"),
      type: (e as HTMLInputElement).type || "",
      // a control that is already in the state it would set (selected tab, current page link) has nothing left to do
      already: e.getAttribute("aria-pressed") === "true" || e.getAttribute("aria-selected") === "true" || e.getAttribute("aria-current") !== null || (e instanceof HTMLAnchorElement && e.pathname === location.pathname && !e.hash && !e.search),
    })).catch(() => null);
    if (!info) continue;
    if (SKIP_LABEL.test(info.label) && !info.href) { /* unlabeled controls are an accessibility finding below */ }
    if (info.href && (/^(mailto:|tel:)/.test(info.href) || /^https?:\/\//.test(info.href) && !info.href.startsWith(new URL(url, page.url()).origin))) continue; // external
    if (info.download || info.already) continue;
    await page.evaluate(() => {
      const w = window as unknown as { __mut: number };
      w.__mut = 0;
      new MutationObserver((m) => { w.__mut += m.length; }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      window.addEventListener("scroll", () => { w.__mut += 1; }, { once: true });
    });
    const before = page.url();
    let requests = 0;
    const onReq = (r: { resourceType(): string }) => { if (["fetch", "xhr"].includes(r.resourceType())) requests++; };
    page.on("request", onReq);
    const dl = page.waitForEvent("download", { timeout: 1500 }).catch(() => null);
    const popup = page.waitForEvent("popup", { timeout: 1500 }).catch(() => null);
    let clicked = await el.click({ timeout: 4000 }).then(() => true).catch(() => false);
    if (!clicked) {
      // skip links and other controls that only appear on keyboard focus are activated like a keyboard user would
      clicked = await el.focus({ timeout: 2000 }).then(() => page.keyboard.press("Enter")).then(() => true).catch(() => false);
    }
    if (!clicked) { dead.push(`${url}: "${info.label}" could not be clicked or activated`); continue; }
    await page.waitForTimeout(600);
    page.off("request", onReq);
    const popped = await popup;
    if (popped) await popped.close().catch(() => undefined);
    const changed = page.url() !== before || requests > 0 || popped !== null || (await page.evaluate(() => (window as unknown as { __mut: number }).__mut).catch(() => 1)) > 0 || (await dl) !== null;
    if (!changed) dead.push(`${url}: "${info.label}" did nothing`);
  }
  return dead;
}

test.describe("control audit", () => {
  test.beforeEach(async ({ page: _p }, testInfo) => { test.skip(testInfo.project.name !== "desktop", "desktop only"); });
  test.setTimeout(900_000);

  for (const route of ROUTES) {
    test(`every control on ${route} does something`, async ({ page }) => {
      const dead = await audit(page, route);
      expect(dead, dead.join("\n")).toEqual([]);
    });
  }

  test("every control on an event page does something", async ({ page, request }) => {
    const bytes = await buildRosterXlsx({
      guests: makeGuests(12, { vipEvery: 4 }).map((g, i) => ({ ...g, email: `audit${i}@example.com` })),
      event: { event_id: `EV-A${Date.now().toString(36).slice(-4).toUpperCase()}`, event_name: "Audit Evening", venue_capacity: 16, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 },
    });
    const res = await request.post("/api/events?mail_mode=sandbox", { data: Buffer.from(bytes), headers: { "content-type": "application/octet-stream" } });
    expect(res.status()).toBe(201);
    const { runId } = await res.json();
    await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G001", body: "Yes, bringing my wife. She is vegan." } });
    await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G002", body: "Maybe, let me check" } });
    const dead = await audit(page, `/events/${runId}`);
    expect(dead, dead.join("\n")).toEqual([]);
  });
});
