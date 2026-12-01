/**
 * Motion and diagrams: they must work, never block, and always leave the content reachable.
 */
import { test, expect } from "@playwright/test";
import { noHorizontalScroll, watchErrors } from "./helpers";

test("the invitation journey mounts when scrolled to, plays, steps and has a text version", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.locator("#journey-h").scrollIntoViewIfNeeded();
  const fig = page.locator(".dg").first();
  await expect(fig).toBeVisible({ timeout: 15_000 });
  await expect(fig.getByRole("img").first()).toHaveAttribute("aria-label", /roster of five guests/);
  await fig.getByRole("button", { name: /^Step/ }).click();
  await expect(fig.locator(".dg__now-t")).not.toHaveText("");
  await fig.getByText("The story in words").click();
  await expect(fig.getByText("Every guest gets one invitation.")).toBeVisible();
  await noHorizontalScroll(page);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("the seating rule re-runs the real rule when the room changes", async ({ page }) => {
  await page.goto("/how-it-works#seats", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.locator("#rules-in-motion").scrollIntoViewIfNeeded(); // the diagram mounts only when it is about to be seen
  await page.getByRole("tabpanel").first().scrollIntoViewIfNeeded();
  const slider = page.getByRole("slider", { name: /Seats in the room/ });
  await expect(slider).toBeVisible({ timeout: 15_000 });
  const svg = page.locator('.dg-seat svg[role="img"]').first();
  await expect(svg).toHaveAttribute("aria-label", /With 10 seats, 10 are used/);
  await slider.fill("6");
  await expect(page.locator('.dg-seat svg[role="img"]').first()).toHaveAttribute("aria-label", /With 6 seats, 6 are used/);
});

test("tabs on How it works are accessible, hash-linked and keyboard driven", async ({ page }) => {
  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  const seats = page.getByRole("tab", { name: "The rule of seats" });
  await expect(seats).toHaveAttribute("aria-selected", "true");
  await seats.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "The RSVP window" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#window");
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "The same thing, as steps" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel").filter({ hasText: "A roster is uploaded" })).toBeVisible();
});

test("the component map plays in order and can be stepped and reset", async ({ page }) => {
  await page.goto("/how-it-works", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.getByRole("button", { name: "Step to the next stage" }).click();
  await expect(page.getByRole("status").filter({ hasText: "1 of 6" })).toBeVisible();
  await page.getByRole("button", { name: "Step to the next stage" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 of 6" })).toBeVisible();
  await page.getByRole("button", { name: "Reset the walk-through" }).click();
  await expect(page.getByText("Press Play to watch one reply travel")).toBeVisible();
});

test("a navigation never waits on an exit animation: the next page is usable at once", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.getByRole("link", { name: "Season", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "The Season" })).toBeVisible({ timeout: 5000 });
});

test("with reduced motion nothing is hidden waiting for a reveal", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/trust", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  const hidden = await page.evaluate(() => [...document.querySelectorAll("[data-reveal], [data-stagger] > *")].filter((el) => Number(getComputedStyle(el).opacity) < 0.99).length);
  expect(hidden).toBe(0);
  await ctx.close();
});

test("the palette and help sheet open and close with Escape", async ({ page }) => {
  await page.goto("/privacy", { waitUntil: "load" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(1200); // let the page hydrate so the global key handler is attached
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toHaveCount(0);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
});
