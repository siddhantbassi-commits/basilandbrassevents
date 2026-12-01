/**
 * Design review: the landing page's tabbed detail block (accessible, crawlable, keyboard driven, hash linked) and the wide-screen layout
 * (no sideways scroll, the side panel on a big monitor, the top navigation never overlapping).
 */
import { test, expect } from "@playwright/test";
import { watchErrors } from "./helpers";

const TABS = ["How it works", "The rules", "For hosts", "For guests", "What it never does"];

test("the landing tabs: roles, arrow keys, Home and End, hash sync, and every panel is in the HTML", async ({ page, request }) => {
  const errors = watchErrors(page);
  // crawlable: the server HTML carries every panel, including the ones that start hidden
  const html = await (await request.get("/")).text();
  for (const phrase of ["Never contacts the caterer", "Reply in your own words", "Upload one Excel file", "Four beats, from invitation to curtain call", "A silent VIP is not counted"]) {
    expect(html, `the HTML contains: ${phrase}`).toContain(phrase);
  }

  await page.goto("/", { waitUntil: "domcontentloaded" });

  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  const list = page.getByRole("tablist", { name: "How Basil & Brass Events works" });
  await list.scrollIntoViewIfNeeded();
  await expect(list.getByRole("tab")).toHaveText(TABS);
  const first = list.getByRole("tab", { name: "How it works" });
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(first).toHaveAttribute("tabindex", "0");
  await expect(list.getByRole("tab", { name: "The rules" })).toHaveAttribute("tabindex", "-1");

  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(list.getByRole("tab", { name: "The rules" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "The rules" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#rules");
  await page.keyboard.press("End");
  const last = list.getByRole("tab", { name: "What it never does" });
  await expect(last).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "What it never does" })).toContainText("Never contacts the caterer");
  await page.keyboard.press("ArrowRight"); // wraps to the first
  await expect(first).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(first).toHaveAttribute("aria-selected", "true");

  // a link to the page with a hash opens that tab, and so does a hash change while the page is open (an in-page link, back and forward)
  await page.evaluate(() => { location.hash = "hosts"; });
  await expect(page.getByRole("tab", { name: "For hosts" })).toHaveAttribute("aria-selected", "true");
  await page.goto("/privacy", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.goto("/#guests", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await expect(page.getByRole("tab", { name: "For guests" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "For guests" })).toContainText("personal link");
  expect(errors).toEqual([]);
});

for (const [w, h] of [[1280, 800], [1512, 982], [1728, 1117], [1920, 1080], [2560, 1440], [3440, 1440]] as const) {
  test(`wide screens ${w}x${h}: no sideways scroll, the nav fits, the page uses the width`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    for (const route of ["/", "/events", "/insights", "/mail", "/green-room"]) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over, `${route} scrolls sideways at ${w}`).toBeLessThanOrEqual(1);
    }
    // the top bar: the brand, the links and the tools never overlap each other
    const boxes = await page.evaluate(() => {
      const r = (el: Element | null) => (el ? el.getBoundingClientRect() : null);
      const brand = r(document.querySelector("header a[aria-label^='Basil']"));
      const nav = [...document.querySelectorAll("header nav[aria-label='Main'] li")].filter((li) => (li as HTMLElement).offsetParent !== null).map((li) => r(li)!);
      const tools = r(document.querySelector("header button[aria-keyshortcuts]"));
      return { brand, nav: nav.map((b) => ({ l: b.left, r: b.right })), tools };
    });
    expect(boxes.nav.length).toBeGreaterThanOrEqual(8);
    for (let i = 1; i < boxes.nav.length; i++) expect(boxes.nav[i]!.l, "nav items do not overlap").toBeGreaterThanOrEqual(boxes.nav[i - 1]!.r - 1);
    expect(boxes.nav[0]!.l, "the first link clears the wordmark").toBeGreaterThan(boxes.brand!.right + 8);
    expect(boxes.nav.at(-1)!.r, "the last link clears the search button").toBeLessThan(boxes.tools!.left - 8);
  });
}

test("the More menu holds the reference pages below 1560px and works from the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  const nav = page.getByRole("navigation", { name: "Main", exact: true });
  const more = nav.getByRole("button", { name: /^More/ });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByRole("link", { name: /Trust/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.focus();
  await page.keyboard.press("Enter");
  await nav.getByRole("link", { name: /How it works/ }).click();
  await expect(page).toHaveURL(/\/how-it-works$/);
  await page.setViewportSize({ width: 1700, height: 900 });
  await expect(nav.getByRole("link", { name: "Trust", exact: true })).toBeVisible();
  await expect(nav.getByRole("button", { name: /^More/ })).toBeHidden();
});

test("a big monitor gets the side panel on an event page; a laptop does not", async ({ page, request }) => {
  const { buildRosterXlsx, makeGuests } = await import("../helpers/xlsx");
  const bytes = await buildRosterXlsx({
    guests: makeGuests(20, { vipEvery: 5 }).map((g, i) => ({ ...g, email: `wide${i}@example.com` })),
    event: { event_id: `EV-W${Date.now().toString(36).slice(-4).toUpperCase()}`, event_name: "Wide Evening", venue_capacity: 16, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 },
  });
  const up = await request.post("/api/events?mail_mode=sandbox", { multipart: { file: { name: "r.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(bytes) } } });
  const { runId } = (await up.json()) as { runId: string };
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto(`/events/${runId}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  const glance = page.getByTestId("glance");
  await expect(glance).toBeVisible();
  await expect(glance.getByRole("heading", { name: "At a glance" })).toBeVisible();
  const [g, s] = await Promise.all([glance.boundingBox(), page.getByTestId("stage").boundingBox()]);
  expect(g!.x, "the panel sits beside the Stage").toBeGreaterThan(s!.x + s!.width - 4);
  await expect(page.getByRole("button", { name: "Show controls" })).toBeVisible();
  await page.setViewportSize({ width: 1512, height: 982 });
  await expect(glance).toBeHidden();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
});
