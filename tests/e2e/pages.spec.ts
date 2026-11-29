import { test, expect } from "@playwright/test";
import { ROUTES, watchErrors, noHorizontalScroll } from "./helpers";

for (const route of ROUTES) {
  test(`opens ${route} signed out, no errors, no sideways scroll`, async ({ page }) => {
    const errors = watchErrors(page);
    const res = await page.goto(route, { waitUntil: "domcontentloaded" });
    expect(res?.status(), `${route} status`).toBeLessThan(400);
    await expect(page.locator("main")).toBeVisible();
    await page.waitForTimeout(700);
    await noHorizontalScroll(page);
    expect(await page.locator("h1").count(), "has an h1").toBeGreaterThan(0);
    // the Trust page deliberately sends a bad file to prove the server refuses it, which the browser logs as a failed request
    const real = route === "/trust" ? errors.filter((e) => !/status of (400|413|415|422)/.test(e)) : errors;
    expect(real, real.join("\n")).toEqual([]);
  });
}

test("the curtain never blocks the page for an automated browser", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const input = page.locator('input[type="file"]').first();
  await expect(input).toBeAttached();
  await input.scrollIntoViewIfNeeded();
  // the first click target on the page must not be covered by an overlay
  const blocked = await page.evaluate(() => {
    const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    return el?.closest("[data-curtain], .curtain, [class*='curtain']") !== null && el?.closest("[data-curtain], .curtain, [class*='curtain']") !== undefined;
  });
  expect(blocked, "curtain covers the page").toBe(false);
});

test("a missing page shows the themed 404 with a way home", async ({ page }) => {
  const res = await page.goto("/no-such-page-xyz");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("link", { name: /home|front of house|back/i }).first()).toBeVisible();
});

test("health endpoint is public and healthy", async ({ request }) => {
  const r = await request.get("/api/health");
  expect(r.status()).toBe(200);
  const j = await r.json();
  expect(j.ok).toBe(true);
});
