/** The read-only client view in a real browser: a signed-out link, redacted, live, quiet, and nothing but fullscreen and theme to press. */
import { test, expect } from "@playwright/test";
import { noHorizontalScroll, watchErrors, writeRoster } from "./helpers";
import fs from "node:fs";

const stamp = Date.now().toString(36).slice(-4).toUpperCase();

test.describe("client view", () => {
  test("host makes a link; the client sees a redacted live room that updates", async ({ page, browser, request }) => {
    const errors = watchErrors(page);
    const file = await writeRoster("share.xlsx", {
      guests: [
        { guest_id: "G001", name: "Neha Joshi", email: "neha.private@example.com", vip: "Yes" },
        { guest_id: "G002", name: "Rohan Mehta", email: "rohan.private@example.com", vip: "No" },
        { guest_id: "G003", name: "Aarti Shah", email: "aarti.private@example.com", vip: "No" },
      ],
      event: { event_id: `EV-S${stamp}`, event_name: `Client Evening ${stamp}`, venue_capacity: 12, host_email: "boss.private@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 },
    });
    const up = await request.post("/api/events?mail_mode=sandbox", { data: fs.readFileSync(file), headers: { "content-type": "application/octet-stream" } });
    const { runId } = (await up.json()) as { runId: string };
    await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G001", body: "Yes, bringing my wife. We are vegetarian." } });

    // host side: the real control
    await page.goto(`/events/${runId}#guests`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await page.getByRole("button", { name: /show controls/i }).click();
    await page.getByRole("button", { name: /create client link/i }).click();
    const field = page.getByLabel("Client link");
    await expect(field).toBeVisible();
    const url = await field.inputValue();
    expect(url).toMatch(/\/view\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    await expect(page.getByText(/first names and seat status only/i)).toBeVisible();
    await expect(page.getByRole("link", { name: /open client view/i })).toHaveAttribute("href", url);

    // client side: signed out, fresh context
    const ctx = await browser.newContext({ viewport: page.viewportSize() ?? undefined });
    const client = await ctx.newPage();
    const clientErrors = watchErrors(client);
    const apiBodies: string[] = [];
    client.on("response", async (r) => { if (r.url().includes("/api/view/")) apiBodies.push(await r.text().catch(() => "")); });
    await client.goto(new URL(url).pathname, { waitUntil: "domcontentloaded" });
    await expect(client.getByRole("heading", { name: `Client Evening ${stamp}` })).toBeVisible();
    await expect(client.getByTestId("sv-headcount")).toContainText("2");
    await expect(client.getByTestId("sv-countdown")).toBeVisible();
    await expect(client.getByText(/last updated/i)).toBeVisible();
    // no host navigation, no host controls
    await expect(client.getByRole("navigation")).toHaveCount(0);
    await expect(client.getByRole("link")).toHaveCount(0);
    await expect(client.getByRole("button", { name: /fullscreen/i })).toBeVisible();
    await expect(client.getByRole("button", { name: /lights/i })).toBeVisible();
    await noHorizontalScroll(client);
    expect(await client.locator('meta[name="robots"]').getAttribute("content")).toMatch(/noindex/);
    expect(await client.locator('meta[name="referrer"]').getAttribute("content")).toBe("no-referrer");

    // privacy: nothing with an address, in the page or in what the API sent
    const html = await client.content();
    expect(html).not.toMatch(/private@|@example\.com|boss\.private/);
    expect(await client.locator("body").innerText()).not.toContain("@");
    await client.getByText(/guest list/i).click();
    await expect(client.getByRole("cell", { name: /^Attending/ }).first()).toBeVisible();
    expect(await client.locator("body").innerText()).toContain("Neha J.");

    // live: a new reply arrives and the headcount moves without a reload
    await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G002", body: "Yes, just me." } });
    await expect(client.getByTestId("sv-headcount")).toContainText("3", { timeout: 20_000 });
    for (const b of apiBodies) expect(b).not.toContain("@");

    // theme toggle is real
    const before = await client.evaluate(() => document.documentElement.getAttribute("data-theme"));
    await client.getByRole("button", { name: /lights/i }).click();
    expect(await client.evaluate(() => document.documentElement.getAttribute("data-theme"))).not.toBe(before);

    // the host closes the window: the client sees the final headcount calmly
    expect((await request.post(`/api/events/${runId}/close`)).ok()).toBeTruthy();
    await expect(client.getByText(/the final headcount is/i)).toBeVisible({ timeout: 20_000 });
    expect(clientErrors, clientErrors.join("\n")).toEqual([]);
    await ctx.close();
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("a forged, truncated or RSVP-style link says so and reveals nothing", async ({ page, request }) => {
    await page.goto("/view/not-a-real-token", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { name: /link is not valid/i })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    const res = await request.get("/api/view/AAAA.BBBB");
    expect(res.status()).toBe(404);
  });

  test("a cancelled event says so", async ({ page, request }) => {
    const file = await writeRoster("share-cancel.xlsx", { event: { event_id: `EV-X${stamp}`, event_name: "Cancelled Evening", venue_capacity: 10, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 } });
    const up = await request.post("/api/events?mail_mode=sandbox", { data: fs.readFileSync(file), headers: { "content-type": "application/octet-stream" } });
    const { runId } = (await up.json()) as { runId: string };
    const { url } = (await (await request.post(`/api/events/${runId}/share`)).json()) as { url: string };
    await request.post(`/api/events/${runId}/cancel`);
    await page.goto(new URL(url).pathname, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { name: /was cancelled/i })).toBeVisible();
  });

  test("offline: the last picture stays and the page says so", async ({ page, request, context }) => {
    const file = await writeRoster("share-offline.xlsx", { event: { event_id: `EV-O${stamp}`, event_name: "Offline Evening", venue_capacity: 10, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 } });
    const up = await request.post("/api/events?mail_mode=sandbox", { data: fs.readFileSync(file), headers: { "content-type": "application/octet-stream" } });
    const { runId } = (await up.json()) as { runId: string };
    const { url } = (await (await request.post(`/api/events/${runId}/share`)).json()) as { url: string };
    await page.goto(new URL(url).pathname, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { name: "Offline Evening" })).toBeVisible();
    await context.route("**/api/view/**", (r) => r.abort());
    await expect(page.getByText(/appear to be offline/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Offline Evening" })).toBeVisible();
  });

  test("the fullscreen button really enters and leaves fullscreen", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "desktop browser");
    const file = await writeRoster("share-fs.xlsx", { event: { event_id: `EV-F${stamp}`, event_name: "Fullscreen Evening", venue_capacity: 10, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 } });
    const up = await request.post("/api/events?mail_mode=sandbox", { data: fs.readFileSync(file), headers: { "content-type": "application/octet-stream" } });
    const { runId } = (await up.json()) as { runId: string };
    const { url } = (await (await request.post(`/api/events/${runId}/share`)).json()) as { url: string };
    await page.goto(new URL(url).pathname, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    const btn = page.getByRole("button", { name: /^fullscreen$/i });
    await expect(btn).toBeEnabled();
    await btn.click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await page.getByRole("button", { name: /exit fullscreen/i }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  });
});
