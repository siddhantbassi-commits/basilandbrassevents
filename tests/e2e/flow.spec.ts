import { test, expect } from "@playwright/test";
import { watchErrors, writeRoster } from "./helpers";

const stamp = Date.now().toString(36).slice(-4).toUpperCase();

test("upload a valid roster from the home page, land on the event page, watch it update", async ({ page, request }) => {
  const errors = watchErrors(page);
  const eventId = `EV-W${stamp}`;
  const file = await writeRoster("valid.xlsx", {
    guests: [
      { guest_id: "G001", name: "Neha Joshi", email: "neha@example.com", vip: "Yes" },
      { guest_id: "G002", name: "Rohan Mehta", email: "rohan@example.com", vip: "No" },
      { guest_id: "G003", name: "Aarti Shah", email: "aarti@example.com", vip: "No" },
    ],
    event: { event_id: eventId, event_name: "Browser Test Dinner", venue_capacity: 8, host_email: "host@example.com", reminder_gap_minutes: 15, rsvp_window_minutes: 45 },
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.setInputFiles('input[type="file"]', file);
  await expect(page.getByText(eventId).first()).toBeVisible();
  await expect(page.getByText(/3 guests/i).first()).toBeVisible();
  // sandbox so nothing is ever sent from a test
  const adv = page.getByText(/advanced|mail mode/i).first();
  if (await adv.isVisible().catch(() => false)) await adv.click();
  const sandbox = page.getByLabel(/sandbox/i).first();
  if (await sandbox.isVisible().catch(() => false)) await sandbox.check().catch(() => undefined);
  await page.getByRole("button", { name: /send invitations/i }).click();
  await page.waitForURL(/\/events\//, { timeout: 30_000 });
  await expect(page.getByText("Browser Test Dinner").first()).toBeVisible();
  const runId = page.url().split("/events/")[1]!.split(/[?#]/)[0]!;

  // a guest replies through the API; the page picks it up on its own
  const r = await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G002", body: "Yes, I will come with my wife. We are both vegetarian." } });
  expect(r.ok()).toBeTruthy();
  // the page picks the reply up on its own (no reload): the guest picker shows the new status
  await expect(page.locator('option[value="G002"]').first()).toHaveText(/attending/i, { timeout: 25_000 });
  await expect(page.getByTestId("room-svg").first()).toBeVisible();
  const view = await (await request.get(`/api/events/${runId}`)).json();
  const g2 = view.outcome.rows.find((x: { guestId: string }) => x.guestId === "G002");
  expect(g2.seats).toBe(2);
  expect(JSON.stringify(g2.dietary)).toMatch(/vegetarian/);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("an invalid roster shows every problem and creates nothing", async ({ page }) => {
  const file = await writeRoster("invalid.xlsx", { guestsSheet: null, event: { host_email: "" } });
  await page.goto("/green-room", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.setInputFiles('input[type="file"]', file);
  await expect(page.getByText(/Guests/).first()).toBeVisible();
  await expect(page.getByText(/host/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /send invitations/i })).toHaveCount(0);
});

test("a non-spreadsheet file is refused with a clear message", async ({ page }) => {
  await page.goto("/green-room", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
  await page.setInputFiles('input[type="file"]', { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByText(/xlsx|excel|spreadsheet/i).first()).toBeVisible();
});

test("a file set the instant the page loads (before the page is interactive) is still checked", async ({ page }) => {
  const eventId = `EV-H${stamp}`;
  const file = await writeRoster("early.xlsx", {
    guests: [{ guest_id: "G001", name: "Early Bird", email: "early@example.com", vip: "No" }],
    event: { event_id: eventId, event_name: "Early Evening", venue_capacity: 5, host_email: "host@example.com", reminder_gap_minutes: 15, rsvp_window_minutes: 45 },
  });
  await page.goto("/green-room", { waitUntil: "commit" });
  await page.locator('input[type="file"]').first().waitFor({ state: "attached" });
  await page.setInputFiles('input[type="file"]', file); // no waiting for the page to wake up
  await expect(page.getByText(eventId).first()).toBeVisible({ timeout: 30_000 });
});
