/**
 * Event details and the calendar invite in a real browser: the host uploads the template with event details, the guest's
 * RSVP page shows when and where with a working "Add to calendar" download, and the Mail Room shows the CONFIRMED email
 * with its attachment line after the window closes. Also: an event without details looks exactly as before.
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { watchErrors, writeRoster } from "./helpers";

const stamp = Date.now().toString(36).slice(-4).toUpperCase();
let counter = 0;

async function upload(request: APIRequestContext, file: string): Promise<string> {
  const up = await request.post("/api/events?mail_mode=sandbox", { data: fs.readFileSync(file), headers: { "content-type": "application/octet-stream" } });
  expect(up.status()).toBe(201);
  return ((await up.json()) as { runId: string }).runId;
}

async function linkFor(request: APIRequestContext, runId: string, guestId: string): Promise<string> {
  const { messages } = (await (await request.get(`/api/events/${runId}/messages?direction=OUT&guest_id=${guestId}`)).json()) as { messages: { kind: string; guestId: string; body: string }[] };
  const url = messages.find((m) => m.kind === "INITIAL" && m.guestId === guestId)?.body.match(/https?:\/\/\S+\/rsvp\/\S+/)?.[0];
  expect(url, "the INITIAL email carries the link").toBeTruthy();
  return new URL(url as string).pathname;
}

const roster = (name: string, extra: { header: string; values: unknown[] }[]) => {
  counter += 1;
  return writeRoster(`${name}-${counter}.xlsx`, {
    guests: [
      { guest_id: "G001", name: "Neha Joshi", email: "neha@example.com", vip: "Yes" },
      { guest_id: "G002", name: "Rohan Mehta", email: "rohan@example.com", vip: "No" },
    ],
    event: { event_id: `EV-D${stamp}${counter}`, event_name: "Rooftop Supper", venue_capacity: 12, host_email: "host@example.com", reminder_gap_minutes: 30, rsvp_window_minutes: 120 },
    extraColumns: { Event: extra },
  });
};
const DETAILS = [
  { header: "event_date_time", values: ["2026-12-12 19:30"] }, { header: "venue_name", values: ["Taj Hall"] },
  { header: "venue_address", values: ["12 MG Road, Pune"] }, { header: "dress_code", values: ["Smart casual"] },
];

test.describe("event details and calendar invite", () => {
  test("the host sees the details found in the ready panel; a bad optional field is only a warning", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto("/green-room", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByTestId("detail-columns")).toContainText("event_date_time");
    await expect(page.getByRole("link", { name: /Template with event details|filled in/i }).first()).toBeVisible();

    const good = fs.readFileSync(path.join(process.cwd(), "public/BasilBrass_Input_Template_with_details.xlsx"));
    await page.locator("#roster-file").setInputFiles({ name: "with-details.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: good });
    const ready = page.getByTestId("roster-ready");
    await expect(ready).toBeVisible();
    await expect(page.getByTestId("roster-details")).toContainText("Event details found: Saturday 12 December 2026, 7:30 pm IST at The Grand Ballroom");

    const bad = await roster("bad-optional", [{ header: "event_date_time", values: ["whenever you like"] }, { header: "venue_name", values: ["Taj Hall"] }]);
    await page.locator("#roster-file").setInputFiles(bad);
    await expect(page.getByTestId("roster-ready")).toBeVisible();
    await expect(page.getByTestId("roster-ready")).toContainText("whenever you like");
    await expect(page.getByRole("button", { name: /Send invitations/ })).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test("a guest sees when and where, downloads the calendar file; a decliner does not; the Mail Room shows the attachment line", async ({ page, request }) => {
    const errors = watchErrors(page);
    const runId = await upload(request, await roster("details", DETAILS));
    const g1 = await linkFor(request, runId, "G001");
    const g2 = await linkFor(request, runId, "G002");

    // the stored INITIAL email carries the block
    const out = (await (await request.get(`/api/events/${runId}/messages?direction=OUT&guest_id=G001`)).json()) as { messages: { kind: string; body: string }[] };
    expect(out.messages.find((m) => m.kind === "INITIAL")?.body).toContain("Where: Taj Hall, 12 MG Road, Pune");

    await page.goto(g1, { waitUntil: "domcontentloaded" });

    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    const block = page.getByTestId("rsvp-details");
    await expect(block).toContainText("Saturday 12 December 2026, 7:30 pm IST");
    await expect(block).toContainText("Taj Hall, 12 MG Road, Pune");
    await expect(block).toContainText("Smart casual");
    const download = page.waitForEvent("download");
    await page.getByTestId("add-to-calendar").click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("invite.ics");
    const ics = fs.readFileSync((await file.path()) as string, "utf8");
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("DTSTART;TZID=Asia/Kolkata:20261212T193000");
    expect(ics).toContain("LOCATION:Taj Hall\\, 12 MG Road\\, Pune");

    const cal = await request.get(`${g1}/calendar`.replace("/rsvp/", "/api/rsvp/"));
    expect(cal.status()).toBe(200);
    expect(cal.headers()["content-type"]).toMatch(/^text\/calendar/);
    expect(cal.headers()["content-disposition"]).toContain("attachment");
    expect((await request.get("/api/rsvp/not-a-token.AAAAAAAAAAAAAAAAAAAAAA/calendar")).status()).toBe(404);

    // a guest who answers no, then reloads: no details
    await request.post(g2.replace("/rsvp/", "/api/rsvp/"), { data: { coming: "no", extraSeats: 0, dietary: [] } });
    await page.goto(g2, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { name: "Rooftop Supper", level: 1 })).toBeVisible();
    await expect(page.getByTestId("rsvp-details")).toHaveCount(0);

    // the host closes: the CONFIRMED email in the Mail Room has the attachment line
    await request.post(g1.replace("/rsvp/", "/api/rsvp/"), { data: { coming: "yes", extraSeats: 0, dietary: [] } });
    expect((await request.post(`/api/events/${runId}/close`)).ok()).toBe(true);
    await expect.poll(async () => {
      const m = (await (await request.get(`/api/events/${runId}/messages?direction=OUT&guest_id=G001`)).json()) as { messages: { kind: string; body: string }[] };
      return m.messages.find((x) => x.kind === "CONFIRMED")?.body ?? "";
    }).toContain("[attachment: invite.ics]");
    await page.goto("/mail", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("an event without details: no block, no calendar button, and the calendar route is a 404", async ({ page, request }) => {
    const runId = await upload(request, await roster("plain", []));
    const g1 = await linkFor(request, runId, "G001");
    await page.goto(g1, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("html[data-hydrated]", { timeout: 20_000 }).catch(() => undefined);
    await expect(page.getByRole("heading", { name: "Rooftop Supper", level: 1 })).toBeVisible();
    await expect(page.getByTestId("rsvp-details")).toHaveCount(0);
    await expect(page.getByTestId("add-to-calendar")).toHaveCount(0);
    expect((await request.get(g1.replace("/rsvp/", "/api/rsvp/") + "/calendar")).status()).toBe(404);
    const view = (await (await request.get(`/api/events/${runId}`)).json()) as { run: Record<string, unknown> };
    expect("details" in view.run).toBe(false);
  });
});
