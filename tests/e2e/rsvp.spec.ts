/**
 * The guest RSVP link in a real browser: a guest opens the personal link from their email on a phone, answers in a
 * few taps, sees the confirmation, changes their mind, and the host's event page follows. Also every non-happy state.
 * Needs the server to have RSVP_SECRET and APP_URL (playwright.config.ts sets both for the server it starts).
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";
import { noHorizontalScroll, watchErrors, writeRoster } from "./helpers";

const stamp = Date.now().toString(36).slice(-4).toUpperCase();
let counter = 0;

interface Made { runId: string; link: (guestId: string) => Promise<string> }

/** A sandbox run of 4 guests (G001 is a VIP). Links are read from the stored INITIAL emails, as a guest would find them. */
async function makeRun(request: APIRequestContext): Promise<Made> {
  counter += 1;
  const file = await writeRoster(`rsvp-${counter}.xlsx`, {
    guests: [
      { guest_id: "G001", name: "Neha Joshi", email: "neha@example.com", vip: "Yes" },
      { guest_id: "G002", name: "Rohan Mehta", email: "rohan@example.com", vip: "No" },
      { guest_id: "G003", name: "Aarti Shah", email: "aarti@example.com", vip: "No" },
      { guest_id: "G004", name: "Dev Malhotra", email: "dev@example.com", vip: "No" },
    ],
    event: { event_id: `EV-R${stamp}${counter}`, event_name: "Rooftop Supper", venue_capacity: 12, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 },
  });
  const up = await request.post("/api/events?mail_mode=sandbox", { data: fs.readFileSync(file), headers: { "content-type": "application/octet-stream" } });
  expect(up.status()).toBe(201);
  const { runId } = (await up.json()) as { runId: string };
  const link = async (guestId: string): Promise<string> => {
    const res = await request.get(`/api/events/${runId}/messages?direction=OUT&guest_id=${guestId}`);
    const { messages } = (await res.json()) as { messages: { kind: string; guestId: string; body: string }[] };
    const m = messages.find((x) => x.kind === "INITIAL" && x.guestId === guestId);
    const url = m?.body.match(/https?:\/\/\S+\/rsvp\/\S+/)?.[0];
    expect(url, "the INITIAL email carries the link").toBeTruthy();
    return new URL(url as string).pathname;
  };
  return { runId, link };
}

async function rowOf(request: APIRequestContext, runId: string, guestId: string) {
  const v = (await (await request.get(`/api/events/${runId}`)).json()) as { outcome: { rows: { guestId: string; status: string; seats: number; dietary: { label: string; count: number }[] }[] } };
  return v.outcome.rows.find((r) => r.guestId === guestId)!;
}

test.describe("guest RSVP link", () => {
  test("a guest answers on their phone, sees the confirmation, changes it, and the host's page follows", async ({ page, request }) => {
    const errors = watchErrors(page);
    const { runId, link } = await makeRun(request);
    await page.goto(await link("G001"), { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);

    // a guest's page: the brand, the event, a warm greeting by first name, the close time, no host navigation
    await expect(page.getByRole("heading", { name: "Rooftop Supper", level: 1 })).toBeVisible();
    await expect(page.getByText(/Hello Neha/)).toBeVisible();
    await expect(page.getByText(/IST on \d+ \w{3}/).first()).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /green room|insights|trust/i })).toHaveCount(0);
    await expect(page.getByText("Prefer email? Just reply to the message you received.")).toBeVisible();
    expect(await page.locator('meta[name="robots"]').getAttribute("content")).toMatch(/noindex/);
    await noHorizontalScroll(page);

    // answer: yes, one extra, vegetarian
    await page.getByLabel(/Yes, I will be there/).check();
    await expect(page.getByText("Each extra person takes a seat")).toBeVisible();
    await page.getByRole("button", { name: "More guests" }).click();
    await expect(page.locator("output")).toHaveText("1");
    await page.getByLabel(/^Vegetarian/).check();
    await page.getByLabel(/Anything else the kitchen/).fill("No onions please");
    await noHorizontalScroll(page);
    await page.getByRole("button", { name: "Send my answer" }).click();

    await expect(page.getByText(/We have you down as coming with 1 guest\. You can change this until .* IST/)).toBeVisible();
    await expect(page.getByText(/Vegetarian, No onions please/)).toBeVisible();
    // the same rules as an email: the seat count moved on the host's page and API
    const row = await rowOf(request, runId, "G001");
    expect(row).toMatchObject({ status: "ATTENDING", seats: 2 });
    expect(row.dietary.map((d) => d.label)).toEqual(expect.arrayContaining(["vegetarian", "other"]));
    const msgs = (await (await request.get(`/api/events/${runId}/messages?direction=IN`)).json()) as { messages: { body: string }[] };
    expect(msgs.messages.map((m) => m.body)).toContain('Web form: coming, 1 extra, vegetarian x1, other "No onions please" x1');

    await page.goto(`/events/${runId}`, { waitUntil: "domcontentloaded" });

    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByText(/Headcount so far 2/)).toBeVisible();

    // change my answer: really reopens, pre-filled
    await page.goBack();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("We already have an answer from you.")).toBeVisible();
    await expect(page.getByLabel(/Yes, I will be there/)).toBeChecked();
    await expect(page.locator("output")).toHaveText("1");
    await expect(page.getByLabel(/^Vegetarian/)).toBeChecked();
    await page.getByLabel(/No, I cannot make it/).check();
    await page.getByRole("button", { name: "Send my answer" }).click();
    await expect(page.getByText(/We have you down as not coming/)).toBeVisible();
    await page.getByRole("button", { name: "Change my answer" }).click();
    await expect(page.getByLabel(/No, I cannot make it/)).toBeChecked();
    expect(await rowOf(request, runId, "G001")).toMatchObject({ status: "DECLINED", seats: 0 });
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("asking not to be contacted is confirmed, and counts as an opt-out", async ({ page, request }) => {
    const { runId, link } = await makeRun(request);
    await page.goto(await link("G002"), { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await page.getByLabel(/Please do not contact me again/).check();
    await expect(page.getByText(/we will not count you in/i)).toBeVisible();
    await page.getByRole("button", { name: "Send my answer" }).click();
    await expect(page.getByRole("heading", { name: "Understood" })).toBeVisible();
    await expect(page.getByText(/will not email you about this event again/)).toBeVisible();
    expect(await rowOf(request, runId, "G002")).toMatchObject({ status: "DECLINED", seats: 0 });
  });

  test("choosing nothing asks for an answer instead of sending", async ({ page, request }) => {
    const { link } = await makeRun(request);
    await page.goto(await link("G003"), { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await page.getByRole("button", { name: "Send my answer" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /choose one of the three/ })).toBeVisible();
  });

  test("offline and a server error keep the answer on screen and say what happened; retrying works", async ({ page, request, context }) => {
    const { runId, link } = await makeRun(request);
    await page.goto(await link("G003"), { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await page.getByLabel(/Yes, I will be there/).check();
    await context.setOffline(true);
    await page.getByRole("button", { name: "Send my answer" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /not been sent/ })).toBeVisible();
    await context.setOffline(false);

    await page.route("**/api/rsvp/**", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ ok: false, message: "Something went wrong on our side" }) }) : r.continue()), { times: 1 });
    await page.getByRole("button", { name: "Send my answer" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /was not saved/ })).toBeVisible();
    await expect(page.getByLabel(/Yes, I will be there/)).toBeChecked();

    await page.route("**/api/rsvp/**", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 429, contentType: "application/json", headers: { "retry-after": "30" }, body: JSON.stringify({ ok: false, message: "Too many answers from this connection. Please wait a little and try again.", state: "open" }) }) : r.continue()), { times: 1 });
    await page.getByRole("button", { name: "Send my answer" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /Too many answers/ })).toBeVisible();

    await page.getByRole("button", { name: "Send my answer" }).click();
    await expect(page.getByText(/We have you down as coming, on your own/)).toBeVisible();
    expect(await rowOf(request, runId, "G003")).toMatchObject({ status: "ATTENDING", seats: 1 });
  });

  test("after the window closes the page says so, a late submit changes nothing", async ({ page, request }) => {
    const { runId, link } = await makeRun(request);
    const path = await link("G004");
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await page.getByLabel(/Yes, I will be there/).check();
    expect((await request.post(`/api/events/${runId}/close`)).ok()).toBeTruthy();
    await page.getByRole("button", { name: "Send my answer" }).click(); // the page was open when the window closed
    await expect(page.getByRole("heading", { name: "The RSVP window has closed" })).toBeVisible();
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { name: "The RSVP window has closed" })).toBeVisible();
    await expect(page.getByLabel(/Yes, I will be there/)).toHaveCount(0);
    expect(await rowOf(request, runId, "G004")).toMatchObject({ status: "NO_REPLY", seats: 0 });
  });

  test("a cancelled event and a bad link give a friendly page, and the API refuses a forged token", async ({ page, request }) => {
    const { runId, link } = await makeRun(request);
    const path = await link("G001");
    expect((await request.post(`/api/events/${runId}/cancel`)).ok()).toBeTruthy();
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { name: "This event has been cancelled" })).toBeVisible();

    await page.goto("/rsvp/not.a.real.token", { waitUntil: "domcontentloaded" });

    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { name: "This link is not working" })).toBeVisible();
    await expect(page.getByText(/just reply to the message you received/i).first()).toBeVisible();

    const forged = path.replace(/.$/, (c) => (c === "A" ? "B" : "A"));
    expect((await request.get(`/api${forged}`)).status()).toBe(404);
    expect((await request.post(`/api${forged}`, { data: { coming: "yes", extraSeats: 0, dietary: [] } })).status()).toBe(404);
  });

  test("the stepper and the form fit and work by keyboard at 360px", async ({ page, request }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const { link } = await makeRun(request);
    await page.goto(await link("G002"), { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await page.getByLabel(/Yes, I will be there/).focus();
    await page.keyboard.press("Space");
    await expect(page.getByLabel(/Yes, I will be there/)).toBeChecked();
    await page.getByRole("button", { name: "More guests" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(page.locator("output")).toHaveText("2");
    await page.getByLabel(/^Vegan/).check();
    await expect(page.getByLabel(/How many of your party/)).toBeVisible();
    await noHorizontalScroll(page);
    for (const sel of ['button[aria-label="More guests"]', 'button[aria-label="Fewer guests"]', "button[type=submit]"]) {
      const box = await page.locator(sel).boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
  });
});
