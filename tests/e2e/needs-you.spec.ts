/** The Needs you inbox in a real browser: a silent VIP and an unclear reply show up, ranked, filterable, and deep-linked. */
import { test, expect } from "@playwright/test";
import { noHorizontalScroll, watchErrors, writeRoster } from "./helpers";
import fs from "node:fs";


test.describe("needs you", () => {
  test("lists what needs a person, filters, deep-links and refreshes", async ({ page, request }) => {
    const errors = watchErrors(page);
    const stamp = `${Date.now().toString(36).slice(-3)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
    const file = await writeRoster("needs-you.xlsx", {
      guests: [
        { guest_id: "G001", name: "Neha Joshi", email: "neha@example.com", vip: "Yes" },
        { guest_id: "G002", name: "Rohan Mehta", email: "rohan@example.com", vip: "No" },
        { guest_id: "G003", name: "Dev Malhotra", email: "dev@example.com", vip: "Yes" },
      ],
      event: { event_id: `EV-N${stamp}`, event_name: `Needs You ${stamp}`, venue_capacity: 20, host_email: "host@example.com", reminder_gap_minutes: 10, rsvp_window_minutes: 40 },
    });
    const up = await request.post("/api/events?mail_mode=sandbox", { data: fs.readFileSync(file), headers: { "content-type": "application/octet-stream" } });
    expect(up.status()).toBe(201);
    const { runId } = (await up.json()) as { runId: string };
    await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G001", body: "Yes, just me." } });
    await request.post(`/api/events/${runId}/replies`, { data: { guest_id: "G002", body: "Maybe, not sure yet" } });

    // the API ranks the silent VIP first
    const api = (await (await request.get("/api/attention")).json()) as { items: { id: string; severity: string; kind: string; runId: string }[]; counts: { urgent: number } };
    const mine = api.items.filter((i) => i.runId === runId);
    expect(mine[0]?.kind).toBe("SILENT_VIP");
    expect(mine[0]?.severity).toBe("urgent");

    await page.goto("/needs-you", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /need you, \d+ (is|are) urgent/i })).toBeVisible();
    const ours = page.getByRole("article").filter({ hasText: `EV-N${stamp}` });
    const vip = ours.filter({ hasText: "VIP Dev Malhotra has not replied" });
    await expect(vip).toBeVisible();
    await expect(vip.getByText("Urgent")).toBeVisible(); // a word, not only a colour
    await expect(ours.filter({ hasText: "Rohan Mehta" })).toBeVisible();
    await noHorizontalScroll(page);

    // severity filter
    await page.getByRole("button", { name: /^Urgent \(/ }).click();
    await expect(ours.filter({ hasText: "Rohan Mehta" })).toHaveCount(0);
    await expect(vip).toBeVisible();
    await page.getByRole("button", { name: /^All \(/ }).click();
    // event filter
    await page.getByLabel("Event", { exact: true }).selectOption({ label: `Needs You ${stamp}` });
    await expect(vip).toBeVisible();
    await page.getByLabel("Event", { exact: true }).selectOption("ALL");

    // refresh is real
    await page.getByRole("button", { name: /refresh/i }).click();
    await expect(page.getByTestId("ny-updated")).toBeVisible();

    // the deep link opens the event on the right tab
    await vip.getByRole("link", { name: /Open/ }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${runId}#guests`));
    await expect(page.getByRole("tab", { name: "Guests" })).toHaveAttribute("aria-selected", "true");
    expect(errors, errors.join("\n")).toEqual([]);
  });

  test("the nav has a Needs you entry", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "desktop nav");
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Needs you" })).toBeVisible();
  });
});
