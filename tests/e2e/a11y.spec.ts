/**
 * Accessibility scan (axe-core, WCAG 2.1 A and AA) of every page, in both themes, on desktop. Fails on serious or critical
 * violations; moderate and minor ones are printed so they can be looked at.
 */
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ROUTES } from "./helpers";
import { buildRosterXlsx, makeGuests } from "../helpers/xlsx";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function scan(page: import("@playwright/test").Page, label: string) {
  await page.waitForTimeout(900); // let entry animations settle so contrast is measured on final colours
  const res = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const bad = res.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const minor = res.violations.filter((v) => !(v.impact === "serious" || v.impact === "critical"));
  if (minor.length) console.log(`[a11y ${label}] minor:`, minor.map((v) => `${v.id}(${v.nodes.length})`).join(", "));
  const text = bad.map((v) => `${v.id} [${v.impact}] x${v.nodes.length}: ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join("\n    ")}`).join("\n");
  expect(bad, `${label}\n${text}`).toEqual([]);
}

test.describe("accessibility (axe)", () => {
  test.beforeEach(async ({}, testInfo) => { test.skip(testInfo.project.name !== "desktop", "desktop only"); });
  test.setTimeout(180_000);

  for (const theme of ["dark", "light"] as const) {
    for (const route of ROUTES) {
      test(`${route} (${theme} lights) has no serious accessibility violations`, async ({ page }) => {
        await page.addInitScript((t) => { try { localStorage.setItem("cc-theme", t); localStorage.setItem("theme", t); } catch { /* ignore */ } }, theme);
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        await scan(page, `${route} ${theme}`);
      });
    }
  }

  test("an event page (all tabs) has no serious accessibility violations", async ({ page, request }) => {
    const bytes = await buildRosterXlsx({
      guests: makeGuests(14, { vipEvery: 4 }).map((g, i) => ({ ...g, email: `a11y${i}@example.com` })),
      event: { event_id: `EV-X${Date.now().toString(36).slice(-4).toUpperCase()}`, event_name: "Accessibility Evening", venue_capacity: 16, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 },
    });
    const res = await request.post("/api/events?mail_mode=sandbox", { data: Buffer.from(bytes), headers: { "content-type": "application/octet-stream" } });
    expect(res.status()).toBe(201);
    const { runId } = await res.json();
    await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G001", body: "Yes, bringing my wife. She has a nut allergy." } });
    await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G002", body: "Sorry, can't make it" } });
    await page.goto(`/events/${runId}`, { waitUntil: "domcontentloaded" });
    await scan(page, "event page");
    for (const tab of await page.getByRole("tab").all()) {
      const name = (await tab.textContent())?.trim() ?? "tab";
      await tab.click();
      await scan(page, `event tab ${name}`);
    }
  });

  for (const theme of ["dark", "light"] as const) {
    test(`the needs-you inbox (with items) and the client view (${theme} lights) have no serious accessibility violations`, async ({ page, request }) => {
      const bytes = await buildRosterXlsx({
        guests: makeGuests(8, { vipEvery: 3 }).map((g, i) => ({ ...g, email: `a11yv${i}@example.com` })),
        event: { event_id: `EV-Y${Date.now().toString(36).slice(-4).toUpperCase()}`, event_name: "Client View Evening", venue_capacity: 6, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 30 },
      });
      const res = await request.post("/api/events?mail_mode=sandbox", { data: Buffer.from(bytes), headers: { "content-type": "application/octet-stream" } });
      const { runId } = await res.json();
      await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G002", body: "Yes, bringing two friends. One is vegan." } });
      await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G003", body: "Yes, just me." } });
      const share = (await (await request.post(`/api/events/${runId}/share`)).json()) as { url: string };
      await page.addInitScript((t) => { try { localStorage.setItem("cc-theme", t); } catch { /* ignore */ } }, theme);
      await page.goto("/needs-you", { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: /need you/i }).first().waitFor();
      await scan(page, `needs-you with items ${theme}`);
      await page.goto(new URL(share.url).pathname, { waitUntil: "domcontentloaded" });
      await page.getByTestId("sv-headcount").waitFor();
      await scan(page, `client view ${theme}`);
      await page.getByText(/guest list/i).click();
      await scan(page, `client view list ${theme}`);
    });
  }
});
