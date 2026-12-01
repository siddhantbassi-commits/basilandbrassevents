/**
 * Records the captioned demo video (about one minute) of the LIVE site as a real browser session.
 *   BASE_URL=https://basilandbrassevents.vercel.app npx tsx scripts/record-demo.ts
 * Everything on screen is the real app: a real roster upload, real replies read by the real reader, the real stage,
 * the real final email. Add --full for the longer tour of every feature. All mail is SANDBOX (nothing is sent to anyone). Captions and a visible cursor are overlaid
 * for the recording only. Output: docs/demo/basilandbrassevents-demo.webm
 */
import { chromium, type Page, type Locator, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { buildRosterXlsx } from "../tests/helpers/xlsx";

const FULL = process.argv.includes("--full"); // the fuller feature tour (about 85 s) instead of the tight one-minute cut
const BASE = (process.env.BASE_URL ?? "https://basilandbrassevents.vercel.app").replace(/\/+$/, "");
const OUT_DIR = path.join(process.cwd(), "docs", "demo");
const W = 1600;
const H = 900;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const mark = (label: string) => console.log(`${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s  ${label}`);
const stamp = Date.now().toString(36).slice(-4).toUpperCase();

// ---------------------------------------------------------------- overlay (captions, cursor, ripples): recording only

const OVERLAY = `
(() => {
  if (window.__ccOverlay) return;
  window.__ccOverlay = true;
  Object.defineProperty(navigator, "webdriver", { get: () => false }); // let the site's own curtain intro play
  const css = document.createElement("style");
  css.textContent = \`
    #__cap{position:fixed;left:50%;bottom:34px;transform:translate(-50%,16px);z-index:2147483647;max-width:min(1440px,94vw);
      padding:14px 26px;border-radius:16px;background:rgba(36,8,16,.93);border:1.5px solid #c9a24b;color:#f6efe0;
      font:600 25px/1.3 Georgia,'Times New Roman',serif;letter-spacing:.01em;text-align:center;opacity:0;pointer-events:none;
      box-shadow:0 14px 40px rgba(0,0,0,.5);transition:opacity .35s ease,transform .35s ease}
    #__cap small{display:block;margin-top:4px;font:500 16px/1.3 Arial,Helvetica,sans-serif;color:#e6c978;letter-spacing:.06em;text-transform:uppercase}
    #__cap.on{opacity:1;transform:translate(-50%,0)}
    #__cap.top{bottom:auto;top:16px;transform:translate(-50%,-16px)}
    #__cap.top.on{transform:translate(-50%,0)}
    #__cur{position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483646;pointer-events:none;transform:translate(-4px,-3px);
      filter:drop-shadow(0 3px 5px rgba(0,0,0,.55));transition:opacity .3s}
    .__rip{position:fixed;z-index:2147483645;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;
      border:3px solid #e6c978;animation:__rip .6s ease-out forwards}
    @keyframes __rip{to{transform:scale(4.2);opacity:0}}\`;
  const mount = () => {
    document.head.appendChild(css);
    const cap = document.createElement("div"); cap.id = "__cap"; document.body.appendChild(cap);
    const cur = document.createElement("div"); cur.id = "__cur";
    cur.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28"><path d="M3 2l17 8.5-7 2L10.5 20z" fill="#fff" stroke="#241008" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.appendChild(cur);
    try { const x = Number(sessionStorage.getItem("__cx")), y = Number(sessionStorage.getItem("__cy")); if (x || y) cur.style.transform = "translate(" + (x - 4) + "px," + (y - 3) + "px)"; } catch {}
    window.addEventListener("mousemove", (e) => {
      cur.style.transform = "translate(" + (e.clientX - 4) + "px," + (e.clientY - 3) + "px)";
      try { sessionStorage.setItem("__cx", String(e.clientX)); sessionStorage.setItem("__cy", String(e.clientY)); } catch {}
    }, true);
    window.addEventListener("mousedown", (e) => {
      const r = document.createElement("div"); r.className = "__rip"; r.style.left = e.clientX + "px"; r.style.top = e.clientY + "px";
      document.body.appendChild(r); setTimeout(() => r.remove(), 700);
    }, true);
    window.__cap = (t, sub, top) => { cap.innerHTML = t + (sub ? "<small>" + sub + "</small>" : ""); cap.classList.toggle("top", !!top); cap.classList.add("on"); };
    window.__capOff = () => cap.classList.remove("on");
  };
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
})();`;

/** Network calls from this machine to the live site are retried (a stalled connection must never spoil a recording). */
async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; await sleep(1500 * (i + 1)); }
  }
  throw last;
}

async function go(page: Page, url: string) {
  await withRetry(() => page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 }), 4);
}

async function cap(page: Page, text: string, sub?: string, top = false) {
  mark(`caption: ${text}`);
  await page.evaluate(([t, s, tp]) => (window as unknown as { __cap?: (t: string, s?: string, top?: boolean) => void }).__cap?.(t, s, tp), [text, sub, top] as [string, string | undefined, boolean]).catch(() => undefined);
}
async function capOff(page: Page) {
  await page.evaluate(() => (window as unknown as { __capOff?: () => void }).__capOff?.()).catch(() => undefined);
}

async function glide(page: Page, target: Locator, { click = false, steps = 28, pause = 250 }: { click?: boolean; steps?: number; pause?: number } = {}) {
  await target.scrollIntoViewIfNeeded().catch(() => undefined);
  const box = await target.boundingBox();
  if (!box) return;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
  await sleep(pause);
  if (click) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function smoothScroll(page: Page, to: number, ms = 1400) {
  // the browser's own smooth scrolling (a hand-written animation would trip the bundler's name helper inside page.evaluate)
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: "smooth" }), to);
  await sleep(ms);
}

// ---------------------------------------------------------------- the story: roster and replies

const GUESTS = [
  { guest_id: "G001", name: "Neha Joshi", vip: "Yes" },
  { guest_id: "G002", name: "Vikram Rao", vip: "Yes" }, // never replies: escalated, not counted
  { guest_id: "G003", name: "Rohan Mehta", vip: "No" },
  { guest_id: "G004", name: "Aarti Shah", vip: "No" },
  { guest_id: "G005", name: "Kabir Anand", vip: "No" },
  { guest_id: "G006", name: "Meera Iyer", vip: "No" },
  { guest_id: "G007", name: "Sameer Kulkarni", vip: "No" },
  { guest_id: "G008", name: "Divya Nair", vip: "No" },
  { guest_id: "G009", name: "Arjun Patil", vip: "No" },
  { guest_id: "G010", name: "Tara Deshmukh", vip: "No" },
  { guest_id: "G011", name: "Imran Sheikh", vip: "No" },
  { guest_id: "G012", name: "Pooja Bhatt", vip: "No" },
].map((g) => ({ ...g, email: `${g.name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com` }));

const REPLIES: { id: string; text: string }[] = [
  { id: "G001", text: "Yes, count me in! I will bring my wife, she is vegetarian." },
  { id: "G003", text: "Will bring my husband and one friend. We are two vegans." },
  { id: "G004", text: "haan aa raha hoon, bivi bhi aayegi, veg khana please" },
  { id: "G005", text: "Maybe, let me check my calendar" },
  { id: "G006", text: "Sorry, I can't make it this time." },
  { id: "G007", text: "Yes, plus one. I have a nut allergy." },
  { id: "G008", text: "Please stop emailing me." },
  { id: "G009", text: "Sure! Bringing my family of 4." },
  { id: "G010", text: "I'll be there, just me." },
];

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmp = path.join(OUT_DIR, "_rec");
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });

  const rosterBytes = await buildRosterXlsx({
    guests: GUESTS,
    event: {
      event_id: `EV-${stamp}`, event_name: "Annual Client Dinner", venue_capacity: 10, host_email: "host@example.com",
      reminder_gap_minutes: 15, rsvp_window_minutes: 45,
    },
    // the optional "when and where" columns of the Event sheet
    extraColumns: {
      Event: [
        { header: "event_date_time", values: ["2026-12-12 19:30"] },
        { header: "venue_name", values: ["The Gilded Hall"] },
        { header: "venue_address", values: ["12 MG Road, Pune"] },
        { header: "dress_code", values: ["Black tie"] },
        { header: "notes", values: ["Valet parking at the north gate."] },
      ],
    },
  });
  const rosterFile = path.join(tmp, "roster.xlsx");
  fs.writeFileSync(rosterFile, rosterBytes);

  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--force-device-scale-factor=1", "--hide-scrollbars"] });
  const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: tmp, size: { width: W, height: H } }, colorScheme: "dark" });
  await context.addInitScript(OVERLAY);
  context.setDefaultTimeout(20_000);
  const page = await context.newPage();
  const api: APIRequestContext = context.request;
  page.on("dialog", (d) => d.accept().catch(() => undefined));

  // ---- 0. title card (about 3 s)
  await page.setContent(`<!doctype html><body style="margin:0;height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 35%,#7a1a33,#3a0a17 60%,#120709);color:#f6efe0;font-family:Georgia,serif;text-align:center">
    <div><div style="width:84px;height:104px;margin:0 auto 22px;border:4px solid #c9a24b;border-radius:44px 44px 6px 6px;background:#5b1124"></div>
    <div style="font-size:64px;letter-spacing:.02em">Basil &amp; Brass Events</div>
    <div style="margin-top:12px;font:600 18px Arial;letter-spacing:.28em;text-transform:uppercase;color:#e6c978">RSVP &amp; headcount desk</div>
    <div style="margin-top:28px;font:500 26px Georgia;color:#f6efe0;opacity:.9">A live demo in one minute</div></div></body>`);
  await sleep(2400);

  // ---- 1. the site opens signed out; the curtain draws back
  await go(page, BASE + "/");
  await sleep(300);
  await cap(page, "Welcome to Basil & Brass Events", BASE.replace("https://", ""));
  await sleep(2700);
  await cap(page, "Know the headcount before the caterer asks");
  await sleep(1900);
  await capOff(page);

  // ---- 2. upload
  const input = page.locator('input[type="file"]').first();
  await glide(page, page.locator("#upload, #roster-file, [data-roster]").first(), { steps: 20, pause: 100 }).catch(() => undefined);
  await cap(page, "Upload one Excel guest list", "Checked in one pass, nothing sent until it is clean");
  await input.setInputFiles(rosterFile);
  // a dropped connection shows the app's own "Try again" button: press it and wait again (up to 4 times)
  let ready = false;
  for (let attempt = 0; attempt < 4 && !ready; attempt++) {
    const ok = page.getByText(`EV-${stamp}`).first();
    const bad = page.getByText(/could not reach the server/i).first();
    await Promise.race([ok.waitFor({ timeout: 25_000 }).catch(() => undefined), bad.waitFor({ timeout: 25_000 }).catch(() => undefined)]);
    if (await ok.isVisible().catch(() => false)) ready = true;
    else {
      const again = page.getByRole("button", { name: /try again/i }).first();
      if (await again.isVisible().catch(() => false)) await again.click().catch(() => undefined);
      else await input.setInputFiles(rosterFile);
      await sleep(800);
    }
  }
  if (!ready) {
    await page.screenshot({ path: path.join(OUT_DIR, "_fail.png") });
    throw new Error("The roster check never completed");
  }
  await sleep(2100);
  await page.locator("details > summary").filter({ hasText: /advanced/i }).first().click().catch(() => undefined);
  await page.locator('input[type="radio"][value="sandbox"]').first().check({ force: true }).catch(() => undefined);
  await cap(page, "Every guest gets one invitation, then at most two reminders");
  const send = page.getByRole("button", { name: /send invitations/i });
  await glide(page, send, { click: true });
  await page.waitForURL(/\/events\//, { timeout: 30_000 });
  mark("event page open");
  const runId = page.url().split("/events/")[1]!.split(/[?#]/)[0]!;

  // ---- 3. the stage: a chair for every seat, replies arrive in guests' own words
  await sleep(500);
  await cap(page, "A chair for every seat in the room", undefined, true);
  await sleep(1600);
  await cap(page, "Guests reply in their own words", "Gemini reads. Code decides.", true);
  const posts = REPLIES.map((r, i) => (async () => { await sleep(i * 350); await withRetry(() => api.post(`${BASE}/api/events/${runId}/replies`, { data: { guest_id: r.id, body: r.text }, timeout: 45_000 })).catch(() => undefined); })());
  await Promise.all(posts);
  await sleep(3600);
  await cap(page, "Plus-ones take seats. Dietary needs are counted per person.", undefined, true);
  await sleep(2500);
  await cap(page, "Over capacity: VIPs first, then reply order. The rest wait in the wings.", undefined, true);
  await sleep(2800);

  // ---- 4. the guest's own web form (the personal link in every invitation)
  const msgs = (await (await withRetry(() => api.get(`${BASE}/api/events/${runId}/messages?direction=OUT`, { timeout: 45_000 }))).json()) as { messages: { guestId: string | null; kind: string; body: string }[] };
  const mine = msgs.messages.find((m) => m.guestId === "G011" && m.kind === "INITIAL");
  const link = mine?.body.match(/https?:\/\/\S+\/rsvp\/[A-Za-z0-9_.-]+/)?.[0];
  if (link) {
    await go(page, link);
    await sleep(400);
    await cap(page, "Or answer on a one-minute web form", "A personal link in every invitation");
    await sleep(1300);
    const cal = page.getByRole("link", { name: /add to calendar/i }).or(page.getByRole("button", { name: /add to calendar/i })).first();
    if (FULL && (await cal.isVisible().catch(() => false))) {
      await cap(page, "Event details and a calendar invite for every guest");
      await glide(page, cal, { steps: 22 });
      await sleep(1500);
    }
    const yes = page.getByText(/yes, i will be there|yes/i).first();
    await glide(page, yes, { click: true });
    await sleep(500);
    const plus = page.getByRole("button", { name: /\+|add|more/i }).first();
    if (await plus.isVisible().catch(() => false)) await glide(page, plus, { click: true, steps: 18 });
    await sleep(500);
    const submit = page.getByRole("button", { name: /send|submit|confirm/i }).first();
    await glide(page, submit, { click: true });
    await sleep(1500);
    await go(page, `${BASE}/events/${runId}`);
    await sleep(600);
  }

  // ---- 5. the window closes: the curtain call and the one final email
  await cap(page, "The silent VIP is not counted, and the host hears at once", undefined, true);
  await sleep(1900);
  await withRetry(() => api.post(`${BASE}/api/events/${runId}/close`, { timeout: 45_000 })).catch(() => undefined);
  await cap(page, "The window closes: one Final headcount, in the exact format", undefined, true);
  await sleep(3600);
  const finalBlock = page.getByText(/Total headcount/i).first();
  await glide(page, finalBlock, { steps: 22 }).catch(() => undefined);
  await sleep(2000);

  // ---- 6. the tour: caterer brief, mail room, check-in, client view, inbox (and, in the full cut, insights, the map, Ask and Trust)
  const tab = (re: RegExp) => page.getByRole("tab", { name: re }).first();
  /** Clicks a tab like a person would, then scrolls so the tab bar sits near the top and the panel fills the screen. */
  const openTab = async (re: RegExp) => {
    await glide(page, tab(re), { click: true });
    await sleep(500);
    const y = await page.evaluate(() => { const el = document.querySelector('[role="tablist"]'); return el ? el.getBoundingClientRect().top + window.scrollY - 96 : 0; });
    await smoothScroll(page, Math.max(0, y), 900);
  };
  const step = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { console.log(`step skipped (${name}):`, String(e).slice(0, 100)); }
  };
  if (FULL) {
    await step("caterer brief", async () => {
      await openTab(/caterer brief/i);
      await cap(page, "The caterer brief flags allergies for the kitchen", "Prepared for you to send. The platform never contacts the caterer.", true);
      await sleep(900);
      const alert = page.getByText(/allergies: tell the kitchen/i).first();
      await alert.scrollIntoViewIfNeeded().catch(() => undefined);
      await glide(page, alert, { steps: 24 }).catch(() => undefined);
      await sleep(2300);
    });
  }
  await step("mail room", async () => {
    await openTab(/mail room/i);
    await cap(page, "Every email, exactly as sent, with a styled preview", undefined, true);
    await sleep(600);
    const first = page.locator("details.cx-mailitem > summary").first();
    await glide(page, first, { click: true, steps: 20 });
    await sleep(500);
    const frame = page.locator(".cx-mailframe").first();
    await frame.scrollIntoViewIfNeeded().catch(() => undefined);
    await sleep(FULL ? 2200 : 1500);
  });
  await step("check-in", async () => {
    await openTab(/check-in/i);
    await cap(page, "On the night: tap guests in and the stage lights up", undefined, true);
    await sleep(600);
    const all = page.getByRole("button", { name: /all here/i }).first();
    if (await all.isVisible().catch(() => false)) await glide(page, all, { click: true, steps: 20 });
    await sleep(1700);
  });
  await step("client view", async () => {
    const share = await (await withRetry(() => api.post(`${BASE}/api/events/${runId}/share`, { timeout: 45_000 })).catch(() => null))?.json().catch(() => null) as { url?: string } | null;
    if (share?.url) {
      await go(page, share.url);
      await cap(page, "Share a read-only view with your client", "First names only. No emails.");
      await sleep(FULL ? 2600 : 2300);
    }
  });
  await step("needs you", async () => {
    await go(page, BASE + "/needs-you");
    await cap(page, "One inbox for everything that needs a person");
    await sleep(FULL ? 2300 : 1900);
  });
  if (FULL) {
    await step("insights", async () => {
      await go(page, BASE + "/insights");
      await cap(page, "Season insights: response funnel, reminders and dietary mix");
      await sleep(2600);
    });
    await step("map", async () => {
      await go(page, BASE + "/how-it-works");
      await cap(page, "A living map of every step", "Gemini reads. Code decides.");
      await sleep(900);
      await glide(page, page.getByRole("button", { name: /play the walk-through/i }).first(), { click: true, steps: 20 });
      await sleep(3600);
    });
    await step("ask", async () => {
      await go(page, BASE + "/ask");
      await cap(page, "Ask in plain English, answered from live data");
      await sleep(600);
      const box = page.locator("textarea").first();
      await glide(page, box, { click: true, steps: 18 });
      await page.keyboard.type("Who has not replied yet?", { delay: 55 });
      await sleep(300);
      await glide(page, page.getByRole("button", { name: /^ask|ask$/i }).first(), { click: true, steps: 14 });
      await sleep(900);
      await page.waitForFunction(() => !document.body.innerText.includes("Looking"), undefined, { timeout: 18_000 }).catch(() => undefined);
      await page.locator("main").evaluate((m) => m.scrollBy({ top: 260, behavior: "smooth" })).catch(() => undefined);
      await sleep(2200);
    });
    await step("trust", async () => {
      await go(page, BASE + "/trust");
      await cap(page, "Guarantees, checked live: never over capacity, at most two reminders");
      await sleep(2400);
    });
  }

  // ---- 7. end card
  await capOff(page);
  await page.setContent(`<!doctype html><body style="margin:0;height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 35%,#7a1a33,#3a0a17 60%,#120709);color:#f6efe0;font-family:Georgia,serif;text-align:center">
    <div><div style="font-size:60px">Gemini reads. Code decides.</div>
    <div style="margin-top:22px;font:500 28px Georgia;color:#e6c978">Never over-order again</div>
    <div style="margin-top:34px;font:600 24px Arial;letter-spacing:.04em">${BASE.replace("https://", "")}</div>
    <div style="margin-top:8px;font:500 20px Arial;opacity:.85">github.com/siddhantbassi-commits/basilandbrassevents</div></div></body>`);
  await sleep(3200);

  const video = page.video();
  await context.close();
  await browser.close();
  const src = await video?.path();
  if (src) {
    const dest = path.join(OUT_DIR, FULL ? "basilandbrassevents-demo-full.webm" : "basilandbrassevents-demo.webm");
    fs.copyFileSync(src, dest);
    console.log("Saved", dest, `${(fs.statSync(dest).size / 1048576).toFixed(1)} MB`);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().catch((e) => { console.error("record-demo failed:", e); process.exit(1); });
