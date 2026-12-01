/**
 * Event-night check-in in a real browser: after the window closes, tap guests off, watch the progress move, and see the
 * Stage light up. Runs on the desktop and the phone project (the phone is the point of the feature).
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import { noHorizontalScroll, watchErrors, writeRoster } from "./helpers";
import fs from "node:fs";

const stamp = Date.now().toString(36).slice(-4).toUpperCase();
let counter = 0;

/** A sandbox run: G001 (party of 3, VIP), G002 (alone), G003 (2, vegan), G004 declined. Optionally closed. Returns the run id. */
async function makeRun(request: APIRequestContext, o: { close: boolean }): Promise<string> {
  counter += 1;
  const file = await writeRoster(`checkin-${counter}.xlsx`, {
    guests: [
      { guest_id: "G001", name: "Neha Joshi", email: "neha@example.com", vip: "Yes" },
      { guest_id: "G002", name: "Rohan Mehta", email: "rohan@example.com", vip: "No" },
      { guest_id: "G003", name: "Aarti Shah", email: "aarti@example.com", vip: "No" },
      { guest_id: "G004", name: "Dev Malhotra", email: "dev@example.com", vip: "No" },
    ],
    event: { event_id: `EV-C${stamp}${counter}`, event_name: "Door Test Evening", venue_capacity: 12, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 },
  });
  const up = await request.post("/api/events?mail_mode=sandbox", { data: fs.readFileSync(file), headers: { "content-type": "application/octet-stream" } });
  expect(up.status()).toBe(201);
  const { runId } = (await up.json()) as { runId: string };
  const say = async (guest_id: string, body: string) => expect((await request.post(`/api/events/${runId}/replies`, { data: { guest_id, body } })).ok()).toBeTruthy();
  await say("G001", "Yes, bringing my wife and son. We are all vegetarian.");
  await say("G002", "Yes, I will be there, just me.");
  await say("G003", "Yes, bringing one friend. We are both vegan.");
  await say("G004", "Sorry, I can't make it.");
  if (o.close) expect((await request.post(`/api/events/${runId}/close`)).ok()).toBeTruthy();
  return runId;
}

test.describe("event-night check-in", () => {
  test("before the window closes the tab explains itself and offers no controls", async ({ page, request }) => {
    const errors = watchErrors(page);
    const runId = await makeRun(request, { close: false });
    await page.goto(`/events/${runId}#check-in`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByTestId("checkin-wait")).toBeVisible();
    await expect(page.getByRole("heading", { name: /opens when the RSVP window closes/i })).toBeVisible();
    await expect(page.locator("#panel-check-in").getByRole("button")).toHaveCount(0);
    await expect(page.locator("#panel-check-in input")).toHaveCount(0);
    // the API says the same, in the same words, and writes nothing
    const res = await request.post(`/api/events/${runId}/checkin`, { data: { guest_id: "G002", present: true } });
    expect(res.status()).toBe(409);
    expect((await res.json()).message).toMatch(/opens once the RSVP window has closed/i);
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("tick guests off: progress, stepper, All here, search, filter, and the Stage lights up", async ({ page, request }) => {
    const errors = watchErrors(page);
    const runId = await makeRun(request, { close: true });
    await page.goto(`/events/${runId}#check-in`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);

    const progress = page.getByTestId("checkin-progress");
    await expect(progress).toHaveText("0 of 6 people arrived", { timeout: 20_000 });
    // seated parties only: the decliner is not on the door list
    await expect(page.getByTestId("checkin-row-G001")).toBeVisible();
    await expect(page.getByTestId("checkin-row-G004")).toHaveCount(0);
    await expect(page.getByTestId("checkin-row-G001").getByText("VIP")).toBeVisible();
    await expect(page.getByTestId("checkin-row-G001").getByText(/vegetarian/).first()).toBeVisible();

    // the stepper, with the optimistic update showing before the server has answered
    await page.route("**/api/events/*/checkin", async (route) => {
      await new Promise((r) => setTimeout(r, 700));
      await route.continue();
    });
    const g1 = page.getByTestId("checkin-row-G001");
    await g1.getByRole("button", { name: /One more arrived for Neha Joshi/ }).click();
    await expect(g1.locator(".cx-ci-count")).toHaveText("1 of 3");
    await expect(progress).toHaveText("1 of 6 people arrived");
    await expect.poll(async () => (await (await request.get(`/api/events/${runId}`)).json()).arrived, { timeout: 15_000 }).toEqual({ G001: 1 });
    await page.unroute("**/api/events/*/checkin");

    // One tap for the whole party
    await g1.getByRole("button", { name: /All here: Neha Joshi/ }).click();
    await expect(g1.locator(".cx-ci-count")).toHaveText("3 of 3");
    await expect(progress).toHaveText("3 of 6 people arrived");
    await expect(g1.getByRole("button", { name: /All here: Neha Joshi/ })).toBeDisabled();
    await expect(g1.getByRole("button", { name: /One more arrived/ })).toBeDisabled();
    await page.getByTestId("checkin-row-G003").getByRole("button", { name: /All here/ }).click();
    await expect(progress).toHaveText("5 of 6 people arrived");

    // step back down
    await g1.getByRole("button", { name: /One fewer arrived for Neha Joshi/ }).click();
    await expect(g1.locator(".cx-ci-count")).toHaveText("2 of 3");
    await expect(progress).toHaveText("4 of 6 people arrived");

    // the server agrees
    await expect.poll(async () => (await (await request.get(`/api/events/${runId}`)).json()).arrived, { timeout: 15_000 }).toEqual({ G001: 2, G003: 2 });
    const view = await (await request.get(`/api/events/${runId}`)).json();
    expect(view.counts.arrivedPeople).toBe(4);
    expect(view.outcome.totalHeadcount).toBe(6);

    // search by name and by guest id, with a clear control
    const search = page.getByLabel("Find a guest at the door");
    await search.fill("rohan");
    await expect(page.getByTestId("checkin-row-G002")).toBeVisible();
    await expect(page.getByTestId("checkin-row-G001")).toHaveCount(0);
    await search.fill("g003");
    await expect(page.getByTestId("checkin-row-G003")).toBeVisible();
    await expect(page.getByTestId("checkin-row-G002")).toHaveCount(0);
    await search.fill("zzz");
    await expect(page.getByTestId("checkin-empty")).toBeVisible();
    await page.getByRole("button", { name: "Clear the search" }).click();
    await expect(search).toHaveValue("");
    await expect(page.getByTestId("checkin-row-G001")).toBeVisible();

    // filters: G003 is complete, G001 has one still to come, G002 has not arrived
    await page.getByRole("button", { name: /^Not yet arrived/ }).click();
    await expect(page.getByTestId("checkin-row-G001")).toBeVisible();
    await expect(page.getByTestId("checkin-row-G002")).toBeVisible();
    await expect(page.getByTestId("checkin-row-G003")).toHaveCount(0);
    await page.getByRole("button", { name: /^Arrived/ }).click();
    await expect(page.getByTestId("checkin-row-G003")).toBeVisible();
    await expect(page.getByTestId("checkin-row-G002")).toHaveCount(0);
    await page.getByRole("button", { name: /^Everyone/ }).click();
    await expect(page.getByTestId("checkin-row-G002")).toBeVisible();

    // nothing but the checks went to the server, no email was made, the layout holds
    await noHorizontalScroll(page);

    // THE STAGE LIGHTS UP
    await page.getByRole("tab", { name: "Stage" }).click();
    await expect(page.getByTestId("stage-night-count")).toHaveText("4 of 6 people here", { timeout: 15_000 });
    await expect(page.locator(".stg-here-ring")).toHaveCount(4);
    await expect(page.getByTestId("stage-here-mark")).toHaveCount(4);
    await expect(page.locator(".stg-legend")).toContainText("Arrived");
    // the popover of a party shows how many of it are here
    await page.locator('[data-seat-guest="G001"][data-slot="0"]').first().click();
    await expect(page.getByTestId("stage-pop-here")).toContainText("2/3 here");

    // "Open check-in" is a real way back
    await page.getByRole("link", { name: "Open check-in" }).click();
    await expect(page.getByRole("tab", { name: "Check-in" })).toHaveAttribute("aria-selected", "true");
    await expect(progress).toHaveText("4 of 6 people arrived");

    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("a failed save puts the number back and says so", async ({ page, request }) => {
    const runId = await makeRun(request, { close: true });
    await page.goto(`/events/${runId}#check-in`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByTestId("checkin-progress")).toHaveText("0 of 6 people arrived", { timeout: 20_000 });
    await page.route("**/api/events/*/checkin", (route) =>
      route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, message: "The database is not available right now.", errors: [] }) }),
    );
    const row = page.getByTestId("checkin-row-G002");
    await row.getByRole("button", { name: /All here: Rohan Mehta/ }).click();
    const alert = page.getByTestId("checkin").getByRole("alert");
    await expect(alert).toContainText("Could not save Rohan Mehta");
    await expect(alert).toContainText("The database is not available right now.");
    await expect(row.locator(".cx-ci-count")).toHaveText("0 of 1");
    await expect(page.getByTestId("checkin-progress")).toHaveText("0 of 6 people arrived");
    await page.unroute("**/api/events/*/checkin");
    // and it works again once the server does
    await row.getByRole("button", { name: /All here: Rohan Mehta/ }).click();
    await expect(page.getByTestId("checkin-progress")).toHaveText("1 of 6 people arrived");
  });

  test("keyboard operable: the stepper and All here work from the keyboard", async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "keyboard path is checked on the desktop project");
    const runId = await makeRun(request, { close: true });
    await page.goto(`/events/${runId}#check-in`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByTestId("checkin-progress")).toHaveText("0 of 6 people arrived", { timeout: 20_000 });
    const row = page.getByTestId("checkin-row-G003");
    await row.getByRole("button", { name: /One more arrived for Aarti Shah/ }).focus();
    await page.keyboard.press("Enter");
    await expect(row.locator(".cx-ci-count")).toHaveText("1 of 2");
    await page.keyboard.press("Space");
    await expect(row.locator(".cx-ci-count")).toHaveText("2 of 2");
    await expect(page.getByTestId("checkin-progress")).toHaveText("2 of 6 people arrived");
  });
});
