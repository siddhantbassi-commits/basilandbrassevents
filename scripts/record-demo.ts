/**
 * Records the captioned demo video of the LIVE site as a real browser session (one recording, cut into two videos afterwards).
 *   BASE_URL=https://basilandbrassevents.vercel.app npx tsx scripts/record-demo.ts
 *   npx tsx scripts/frames-to-mp4.ts docs/demo/_rec.json docs/demo/basilandbrassevents-demo-full.mp4 --mbps 5
 * Everything on screen is the real app: a real roster upload, real replies read by the real reader, the real stage,
 * the real final email. All mail is SANDBOX (nothing is sent to anyone; every guest is an example.com address). Captions, a
 * cursor and a soft highlight are overlaid for the recording only.
 *
 * Picture quality: the page is rendered natively at 1920x1080 (with a 133 percent page zoom so the text is comfortably large) and
 * every browser screencast frame (about 55 per second, JPEG) is saved with its timestamp. scripts/frames-to-mp4.ts encodes them,
 * one for one, into a 1080p H.264 MP4 (no upscaling, so text stays sharp). Scenes are marked ("scene:<name>") so each cut can drop whole scenes, and waits (the Ask answer, the close) are
 * recorded as cut ranges so the final video has no dead time.
 * Output: docs/demo/_rec.json + docs/demo/_rec-frames/ (both git-ignored).
 */
import { chromium, type Page, type Locator, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { buildRosterXlsx } from "../tests/helpers/xlsx";
import { Screencast } from "./lib/screencast";

const BASE = (process.env.BASE_URL ?? "https://basilandbrassevents.vercel.app").replace(/\/+$/, "");
const EVENT_ID = process.env.DEMO_EVENT_ID ?? "EV-01";
const OUT_DIR = path.join(process.cwd(), "docs", "demo");
const W = 1920;
const H = 1080;
/** The page is shown at 133 percent (CSS zoom), so text is as large as on a 1440-wide screen but every pixel of the 1920x1080 frame is real. */
const ZOOM = 4 / 3;
const px = (n: number) => Math.round(n * ZOOM); // an offset measured in the zoomed layout, in real pixels
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const log = (label: string) => console.log(`${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s  ${label}`);

let sc: Screencast;
const marks: { t: number; label: string }[] = [];
const cuts: [number, number][] = [];
const speeds: [number, number, number][] = [];
const mark = (label: string) => { marks.push({ t: sc ? sc.now() : 0, label }); log(label); };
const scene = (name: string) => mark(`scene:${name}`);
/** Runs a slow step (a network wait) and records its span as a jump cut, so the finished video has no dead time. */
async function skipped<T>(fn: () => Promise<T>, keep = 0.5): Promise<T> {
  const a = sc.now();
  const r = await fn();
  const b = sc.now();
  if (b - a > keep + 0.6) cuts.push([a + keep, b - 0.1]);
  return r;
}

// ---------------------------------------------------------------- overlay (captions, cursor, ripples, highlight): recording only

const OVERLAY = `
(() => {
  const ZOOM = ${ZOOM};
  if (window.__ccOverlay) return;
  window.__ccOverlay = true;
  Object.defineProperty(navigator, "webdriver", { get: () => false }); // let the site's own curtain intro play
  const css = document.createElement("style");
  css.textContent = \`
    html{zoom:${ZOOM}}
    #__cap{display:block!important;position:fixed;left:50%;bottom:30px;transform:translate(-50%,14px);z-index:2147483647;max-width:min(1240px,92vw);
      padding:13px 28px 14px;border-radius:16px;background:rgba(30,7,14,.94);border:1.5px solid #c9a24b;color:#f6efe0;
      font:600 25px/1.28 Georgia,'Times New Roman',serif;letter-spacing:.01em;text-align:center;opacity:0;pointer-events:none;
      box-shadow:0 14px 40px rgba(0,0,0,.5);transition:opacity .4s ease,transform .4s ease}
    #__cap small{display:block;margin-top:5px;font:500 14px/1.3 Arial,Helvetica,sans-serif;color:#e6c978;letter-spacing:.09em;text-transform:uppercase}
    #__cap.on{opacity:1;transform:translate(-50%,0)}
    #__cap.top{bottom:auto;top:78px;transform:translate(-50%,-14px)}
    #__cap.top.on{transform:translate(-50%,0)}
    #__cur{display:block!important;position:fixed;left:0;top:0;width:34px;height:34px;z-index:2147483646;pointer-events:none;transform:translate(-5px,-4px);
      filter:drop-shadow(0 3px 5px rgba(0,0,0,.55));opacity:0;zoom:${1 / ZOOM}}
    #__cur.on{opacity:1}
    .cc-curtain__skip{display:none!important}
    .__rip{display:block!important;position:fixed;z-index:2147483645;pointer-events:none;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;
      border:3px solid #e6c978;animation:__rip .6s ease-out forwards;zoom:${1 / ZOOM}}
    @keyframes __rip{to{transform:scale(4.2);opacity:0}}
    .__hl{display:block!important;position:fixed;z-index:2147483644;pointer-events:none;border-radius:18px;border:4px solid #e6c978;
      box-shadow:0 0 0 6px rgba(230,201,120,.18),0 0 34px rgba(230,201,120,.45);opacity:0;animation:__hl var(--d,2.4s) ease-in-out forwards;zoom:${1 / ZOOM}}
    @keyframes __hl{0%{opacity:0;transform:scale(1.03)}14%{opacity:1;transform:scale(1)}80%{opacity:1}100%{opacity:0}}\`;
  try { document.documentElement.style.zoom = String(ZOOM); } catch {}
  const st = { cap: null, off: true, top: false };
  const ensure = () => {
    if (!document.body) return;
    if (!document.getElementById("__ccstyle")) { css.id = "__ccstyle"; document.head.appendChild(css); }
    let cap = document.getElementById("__cap");
    if (!cap) {
      cap = document.createElement("div"); cap.id = "__cap"; document.body.appendChild(cap);
      if (st.cap !== null) { cap.innerHTML = st.cap; cap.classList.toggle("top", st.top); if (!st.off) cap.classList.add("on"); }
    }
    if (!document.getElementById("__cur")) {
      const cur = document.createElement("div"); cur.id = "__cur";
      cur.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34"><path d="M3 2l17 8.5-7 2L10.5 20z" fill="#fff" stroke="#241008" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      document.body.appendChild(cur);
      try { const x = Number(sessionStorage.getItem("__cx")), y = Number(sessionStorage.getItem("__cy")); if (x || y) { cur.style.transform = "translate(" + (x - 5) + "px," + (y - 4) + "px)"; cur.classList.add("on"); } } catch {}
    }
  };
  window.addEventListener("mousemove", (e) => {
    ensure();
    const cur = document.getElementById("__cur");
    if (cur) { cur.style.transform = "translate(" + (e.clientX - 5) + "px," + (e.clientY - 4) + "px)"; cur.classList.add("on"); }
    try { sessionStorage.setItem("__cx", String(e.clientX)); sessionStorage.setItem("__cy", String(e.clientY)); } catch {}
  }, true);
  window.addEventListener("mousedown", (e) => {
    const r = document.createElement("div"); r.className = "__rip"; r.style.left = e.clientX + "px"; r.style.top = e.clientY + "px";
    document.body.appendChild(r); setTimeout(() => r.remove(), 700);
  }, true);
  window.__cap = (t, sub, top) => {
    ensure(); const cap = document.getElementById("__cap");
    st.cap = t + (sub ? "<small>" + sub + "</small>" : ""); st.top = !!top; st.off = false;
    cap.innerHTML = st.cap; cap.classList.toggle("top", !!top); cap.classList.add("on");
  };
  window.__capOff = () => { st.off = true; const cap = document.getElementById("__cap"); if (cap) cap.classList.remove("on"); };
  window.__hl = (x, y, w, h, secs) => {
    ensure();
    const d = document.createElement("div"); d.className = "__hl";
    d.style.cssText += "left:" + (x - 8) + "px;top:" + (y - 8) + "px;width:" + (w + 16) + "px;height:" + (h + 16) + "px;--d:" + secs + "s";
    document.body.appendChild(d); setTimeout(() => d.remove(), secs * 1000 + 100);
  };
  setInterval(ensure, 250);
  if (document.body) ensure(); else document.addEventListener("DOMContentLoaded", ensure);
})();`;

/** Plays a transition (a tab switch, a scroll to a tab bar) faster in the finished video; the span is recorded as a speed-up. */
async function fast<T>(factor: number, fn: () => Promise<T>): Promise<T> {
  const a = sc.now();
  const r = await fn();
  speeds.push([a, sc.now(), factor]);
  return r;
}

/** Network calls from this machine to the live site are retried (a stalled connection must never spoil a recording). */
async function withRetry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e) { last = e; await sleep(1500 * (i + 1)); }
  }
  throw last;
}

async function go(page: Page, url: string) {
  const a = sc.now();
  await withRetry(() => page.goto(url, { waitUntil: "domcontentloaded", timeout: 25_000 }), 4);
  const b = sc.now();
  if (b - a > 0.9) cuts.push([a + 0.2, b - 0.1]); // a page load is a hard cut in the finished video, not a wait
}

async function cap(page: Page, text: string, sub?: string, top = false) {
  log(`caption: ${text}`);
  marks.push({ t: sc.now(), label: `caption:${text}` });
  await page.evaluate(([t, s, tp]) => (window as unknown as { __cap?: (t: string, s?: string, top?: boolean) => void }).__cap?.(t, s, tp), [text, sub, top] as [string, string | undefined, boolean]).catch(() => undefined);
}
async function capOff(page: Page) {
  await page.evaluate(() => (window as unknown as { __capOff?: () => void }).__capOff?.()).catch(() => undefined);
}

let cx = W / 2;
let cy = H / 2;
/** Moves the real mouse along an eased path over `ms`, so the cursor in the recording glides like a hand. */
async function moveTo(page: Page, x: number, y: number, ms = 700) {
  const x0 = cx, y0 = cy;
  const n = Math.max(10, Math.round(ms / 16));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    await page.mouse.move(x0 + (x - x0) * e, y0 + (y - y0) * e);
    await sleep(ms / n);
  }
  cx = x; cy = y;
}

/** Smoothly scrolls the window to the given y (the browser's own smooth scrolling), then waits for it to settle. */
async function smoothScroll(page: Page, to: number, ms = 1100) {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: "smooth" }), Math.max(0, Math.round(to)));
  await sleep(ms);
}

/** If the element is not comfortably on screen, scrolls it into the upper-middle of the window smoothly. */
async function reveal(page: Page, target: Locator, at = 0.4) {
  const box = await target.boundingBox();
  if (!box) return;
  if (box.y < px(90) || box.y + Math.min(box.height, px(120)) > H - px(110)) {
    const y = await page.evaluate(() => window.scrollY);
    await smoothScroll(page, y + box.y - H * at, 1000);
  }
}

async function glide(page: Page, target: Locator, { click = false, ms = 520, pause = 150, scroll = true }: { click?: boolean; ms?: number; pause?: number; scroll?: boolean } = {}) {
  if (scroll) await reveal(page, target);
  const box = await target.boundingBox();
  if (!box) return;
  const x = box.x + Math.min(box.width / 2, px(120)), y = box.y + box.height / 2;
  await moveTo(page, x, y, ms);
  await sleep(pause);
  if (click) await page.mouse.click(x, y);
}

/** Always scrolls (smoothly) so that the element's top edge sits `y` pixels from the top of the window. */
async function scrollEl(page: Page, target: Locator, y = px(100), ms = 900) {
  const box = await target.boundingBox();
  if (!box) return;
  await smoothScroll(page, (await page.evaluate(() => window.scrollY)) + box.y - y, ms);
}

/** A soft gold ring around an element, to say "look here". */
async function highlight(page: Page, target: Locator, secs = 2.4) {
  const box = await target.boundingBox();
  if (!box) return;
  await page.evaluate(([x, y, w, h, s]) => (window as unknown as { __hl?: (...a: number[]) => void }).__hl?.(x!, y!, w!, h!, s!), [box.x, box.y, box.width, box.height, secs]).catch(() => undefined);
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


const CARD_STYLE = `margin:0;height:${Math.round(H / ZOOM)}px;display:grid;place-items:center;background:radial-gradient(ellipse at 50% 35%,#7a1a33,#3a0a17 60%,#120709);color:#f6efe0;font-family:Georgia,serif;text-align:center`;

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const tmp = path.join(OUT_DIR, "_rec-files");
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });

  // the good roster: the template's shape plus the optional "when and where" columns of the Event sheet
  const rosterFile = path.join(tmp, "roster.xlsx");
  fs.writeFileSync(rosterFile, await buildRosterXlsx({
    guests: GUESTS,
    event: { event_id: EVENT_ID, event_name: "Annual Client Dinner", venue_capacity: 10, host_email: "host@example.com", reminder_gap_minutes: 15, rsvp_window_minutes: 45 },
    extraColumns: {
      Event: [
        { header: "event_date_time", values: ["2026-12-12 19:30"] },
        { header: "venue_name", values: ["The Gilded Hall"] },
        { header: "venue_address", values: ["12 MG Road, Pune"] },
        { header: "dress_code", values: ["Black tie"] },
        { header: "notes", values: ["Valet parking at the north gate."] },
      ],
    },
  }));
  // a deliberately broken roster: no host email, and one guest with no email
  const badFile = path.join(tmp, "bad-roster.xlsx");
  fs.writeFileSync(badFile, await buildRosterXlsx({
    guests: GUESTS,
    event: { event_id: "EV-BAD", event_name: "Annual Client Dinner", venue_capacity: 10, host_email: "host@example.com", reminder_gap_minutes: 15, rsvp_window_minutes: 45 },
    blank: [{ sheet: "Event", row: 2, column: "host_email" }, { sheet: "Guests", row: 4, column: "email" }],
  }));

  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--hide-scrollbars"] });
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, colorScheme: "dark", bypassCSP: true });
  await context.addInitScript(OVERLAY);
  context.setDefaultTimeout(20_000);
  const page = await context.newPage();
  const api: APIRequestContext = context.request;
  page.on("dialog", (d) => d.accept().catch(() => undefined));

  // frames start on a dark blank (the curtain's own colour) so there is never a white or half-sized flash before the first shot
  await page.setContent(`<!doctype html><body style="margin:0;background:#120709">`);
  sc = new Screencast(path.join(OUT_DIR, "_rec-frames"), { width: W, height: H, quality: 92 });
  await sc.start(context, page);
  await sleep(300);

  // ---- 1. hook: the site opens signed out, the curtain draws back
  await go(page, BASE + "/");
  // the first shot starts only once the curtain (or, if it is skipped, the hero) has really been painted: no blank lead-in
  await page.waitForFunction(() => { const p = document.querySelector(".cc-curtain__panel"); const h = document.querySelector("h1"); return (p && getComputedStyle(p).display !== "none") || (h && h.getBoundingClientRect().height > 0); }, undefined, { timeout: 8000 }).catch(() => undefined);
  await sleep(150);
  scene("hook");
  await sleep(350);
  await cap(page, "Welcome to Basil & Brass Events", "Live at " + BASE.replace("https://", ""));
  await sleep(2600);
  await cap(page, "Know the headcount before the caterer asks");
  await sleep(1800);
  await capOff(page);

  // ---- 2. a bad file is caught before anything is sent
  scene("badfile");
  const input = page.locator('input[type="file"]').first();
  const scrollToUpload = async () => smoothScroll(page, (await page.evaluate(() => document.querySelector("#upload")!.getBoundingClientRect().top + window.scrollY)) - px(96), 1400);
  await cap(page, "A broken file is caught first", "Every problem is listed at once. Nothing is sent to any guest.");
  await scrollToUpload();
  await sleep(300);
  await input.setInputFiles(badFile);
  const problems = page.getByTestId("roster-problems");
  await problems.waitFor({ timeout: 25_000 });
  await sleep(400);
  await smoothScroll(page, (await page.evaluate(() => document.querySelector('[data-testid="roster-problems"]')!.getBoundingClientRect().top + window.scrollY)) - px(100), 1000);
  await highlight(page, problems, 2);
  await sleep(2100);

  // ---- 3. the real roster, with event details
  scene("upload");
  await cap(page, "Now the real roster", "One Excel file: guests plus event details");
  await input.setInputFiles(rosterFile);
  let ready = false;
  for (let attempt = 0; attempt < 4 && !ready; attempt++) {
    const ok = page.getByTestId("roster-ready");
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
  await sleep(400);
  // bring the ready panel (the checked roster and its event details) into the upper part of the screen
  await smoothScroll(page, (await page.evaluate(() => document.querySelector('[data-testid="roster-ready"]')!.getBoundingClientRect().top + window.scrollY)) - px(110), 1100);
  await highlight(page, page.getByTestId("roster-details"), 2.2);
  await sleep(2300);
  await page.locator("details > summary").filter({ hasText: /advanced/i }).first().click().catch(() => undefined);
  await page.locator('input[type="radio"][value="sandbox"]').first().check({ force: true }).catch(() => undefined);
  await cap(page, "Every guest is emailed once", "Sandbox mail for this demo: nothing leaves the system");
  const send = page.getByRole("button", { name: /send invitations/i });
  await glide(page, send, { click: true, ms: 600 });
  await page.waitForURL(/\/events\//, { timeout: 30_000 });
  const runId = page.url().split("/events/")[1]!.split(/[?#]/)[0]!;
  mark("event page open");

  // ---- 4. the stage: scroll down to it, then a chair for every seat as replies arrive in the guests' own words
  scene("stage");
  await sleep(500);
  await cap(page, "A chair for every seat in the room", undefined, true);
  await sleep(800);
  const tabsTop = async () => (await page.evaluate(() => { const el = document.querySelector('[role="tablist"]'); return el ? el.getBoundingClientRect().top + window.scrollY : 0; })) - px(84);
  await smoothScroll(page, await tabsTop(), 1500); // bring the stage and guest table into view
  await cap(page, "Guests reply in their own words", "Gemini reads. Code decides.", true);
  await Promise.all(REPLIES.map((r, i) => (async () => { await sleep(i * 350); await withRetry(() => api.post(`${BASE}/api/events/${runId}/replies`, { data: { guest_id: r.id, body: r.text }, timeout: 45_000 })).catch(() => undefined); })()));
  await sleep(2700);
  // the reader takes a few seconds per reply: jump past the wait until the waitlist has formed
  await skipped(async () => { await page.getByText(/Arjun Patil/).first().waitFor({ timeout: 30_000 }).catch(() => undefined); await sleep(900); }, 0.3);
  await cap(page, "Plus-ones take seats. Diets are counted per person.", undefined, true);
  await sleep(2100);
  await cap(page, "Over capacity: VIPs first, whole parties only", "The rest wait in the wings", true);
  await sleep(2200);
  await capOff(page);

  // ---- 5. the guest's own page (the personal link in every invitation)
  scene("rsvp");
  const msgs = (await (await withRetry(() => api.get(`${BASE}/api/events/${runId}/messages?direction=OUT`, { timeout: 45_000 }))).json()) as { messages: { guestId: string | null; kind: string; body: string }[] };
  const link = msgs.messages.find((m) => m.guestId === "G011" && m.kind === "INITIAL")?.body.match(/https?:\/\/\S+\/rsvp\/[A-Za-z0-9_.-]+/)?.[0];
  if (link) {
    await go(page, link);
    await sleep(300);
    await cap(page, "Guests can also reply on a personal web page", "A link in every invitation, with Add to calendar");
    const cal = page.getByRole("link", { name: /add to calendar/i }).or(page.getByRole("button", { name: /add to calendar/i })).first();
    if (await cal.isVisible().catch(() => false)) await highlight(page, cal, 2.2);
    await sleep(2100);
    await glide(page, page.getByText(/yes, i will be there|yes/i).first(), { click: true, ms: 350, pause: 60 });
    await sleep(200);
    await glide(page, page.getByRole("button", { name: /send|submit|confirm/i }).first(), { click: true, ms: 350, pause: 60 });
    await sleep(700);
  }

  // ---- 6. the window closes: the silent VIP, then the one Final headcount email
  scene("close");
  await go(page, `${BASE}/events/${runId}`);
  await sleep(500);
  await cap(page, "The silent VIP is flagged, never counted", "A separate ESCALATION email reaches the host");
  await sleep(2200);
  await withRetry(() => api.post(`${BASE}/api/events/${runId}/close`, { timeout: 45_000 })).catch(() => undefined);
  await sleep(900);
  await cap(page, "The window closes: one Final headcount email", "Guest lines, Total headcount, dietary counts");
  const body = page.locator('[aria-label="Final headcount email body"]').first();
  await body.waitFor({ timeout: 20_000 }).catch(() => undefined);
  const bodyTop = await page.evaluate(() => { const el = document.querySelector('[aria-label="Final headcount email body"]'); return el ? el.getBoundingClientRect().top + window.scrollY : 0; });
  if (bodyTop) await smoothScroll(page, bodyTop - px(130), 1300);
  await highlight(page, body, 2.4);
  await sleep(1900);
  await body.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: "smooth" })).catch(() => undefined); // down to the dietary counts
  await sleep(2300);

  // ---- 7. the tour
  const tab = (re: RegExp) => page.getByRole("tab", { name: re }).first();
  /** Clicks a tab like a person would, then scrolls so the tab bar sits near the top and the panel fills the screen. */
  const openTab = (re: RegExp) => fast(1.8, async () => {
    const y0 = await page.evaluate(() => window.scrollY);
    const t = await tabsTop();
    if (Math.abs(y0 - t) > 40) await smoothScroll(page, t, 700);
    await glide(page, tab(re), { click: true, ms: 500, scroll: false });
    await sleep(300);
    await smoothScroll(page, await tabsTop(), 600);
  });
  const step = async (name: string, fn: () => Promise<void>) => {
    scene(name);
    try { await fn(); } catch (e) { console.log(`step skipped (${name}):`, String(e).slice(0, 120)); }
  };

  await step("mailroom", async () => {
    await cap(page, "The Mail Room keeps every email", "The ESCALATION email, exactly as sent");
    await openTab(/mail room/i);
    await sleep(300);
    const item = (re: RegExp) => page.locator("details.cx-mailitem").filter({ hasText: re }).first();
    const esc = item(/ESCALATION/);
    await glide(page, esc.locator("summary"), { click: true, ms: 500 });
    await sleep(300);
    await scrollEl(page, esc, px(110), 700);
    await sleep(1150);
    await esc.locator("summary").click(); // fold it away again
    await sleep(250);
    const conf = item(/Your place is confirmed/);
    await cap(page, "Guest emails come with a styled preview", "Confirmations, waitlist notices, reminders");
    await glide(page, conf.locator("summary"), { click: true, ms: 450 });
    await sleep(300);
    await scrollEl(page, conf, px(100), 800);
    await highlight(page, conf.locator(".cx-mailframe"), 1.9);
    await sleep(1950);
  });
  await step("caterer", async () => {
    await cap(page, "The caterer brief flags allergies", "Prepared for you to send. The caterer is never contacted.");
    await openTab(/caterer brief/i);
    await sleep(400);
    const alert = page.getByText(/allergies: tell the kitchen/i).first();
    await glide(page, alert, { ms: 550 }).catch(() => undefined);
    await scrollEl(page, alert, px(380), 800); // the headcount to order for stays in view above the allergy alert
    await highlight(page, alert, 2);
    await sleep(2200);
  });
  await step("checkin", async () => {
    await cap(page, "On the night: tap guests in", "It only counts arrivals. The headcount never changes.", true);
    await openTab(/check-in/i);
    await sleep(400);
    await glide(page, page.getByRole("button", { name: /all here/i }).first(), { click: true, ms: 450, pause: 100 });
    await sleep(1900);
  });
  await step("client", async () => {
    const share = (await (await withRetry(() => api.post(`${BASE}/api/events/${runId}/share`, { timeout: 45_000 })).catch(() => null))?.json().catch(() => null)) as { url?: string } | null;
    if (!share?.url) return;
    await go(page, share.url);
    await sleep(500);
    await cap(page, "Share a read-only view with your client", "First names only. No emails. No sign-in.");
    await sleep(2800);
  });
  await step("needs", async () => {
    await go(page, BASE + "/needs-you");
    await sleep(400);
    await cap(page, "Needs you: one inbox for what needs a person");
    await sleep(2200);
  });
  await step("insights", async () => {
    await go(page, BASE + "/insights");
    await sleep(500);
    await cap(page, "Insights across the season", "Response funnel, reminders, dietary mix");
    await sleep(2500);
  });
  await step("map", async () => {
    await go(page, BASE + "/how-it-works");
    await sleep(500);
    await cap(page, "A living map of every step", "Gemini reads. Code decides.");
    await sleep(400);
    await glide(page, page.getByRole("button", { name: /^\s*play/i }).first(), { click: true, ms: 450 });
    await sleep(2400);
  });
  await step("ask", async () => {
    await go(page, BASE + "/ask");
    await sleep(500);
    await cap(page, "Ask in plain English", "Read-only, answered from live data");
    await sleep(500);
    await glide(page, page.locator("textarea").first(), { click: true, ms: 650 });
    await page.keyboard.type("Who has not replied to EV-01?", { delay: 40 });
    await sleep(300);
    await glide(page, page.getByRole("button", { name: /^\s*ask\s*$/i }).first(), { click: true, ms: 450 });
    await skipped(async () => {
      await sleep(900);
      await page.waitForFunction(() => !document.body.innerText.includes("Looking"), undefined, { timeout: 25_000 }).catch(() => undefined);
      await sleep(400);
    }, 0.4);
    const asked = await page.getByText(/you asked/i).first().boundingBox();
    if (asked) await smoothScroll(page, (await page.evaluate(() => window.scrollY)) + asked.y - px(105), 1100);
    await cap(page, "The answer comes with its evidence", "Read-only: Ask can never change anything");
    await sleep(3000);
  });
  await step("trust", async () => {
    await go(page, BASE + "/trust");
    await sleep(500);
    await cap(page, "Trust: guarantees, checked live", "Never over capacity. At most two reminders.");
    await sleep(2400);
  });

  // ---- 8. end card
  scene("end");
  await capOff(page);
  await page.setContent(`<!doctype html><style>html #__cur{display:none!important}</style><body style="${CARD_STYLE}">
    <div><div style="width:84px;height:104px;margin:0 auto 24px;border:4px solid #c9a24b;border-radius:44px 44px 6px 6px;background:#5b1124"></div>
    <div style="font-size:60px;letter-spacing:.01em">Basil &amp; Brass Events</div>
    <div style="margin-top:14px;font:500 30px Georgia;color:#e6c978">Gemini reads. Code decides.</div>
    <div style="margin:34px auto 0;width:520px;height:1px;background:#c9a24b;opacity:.6"></div>
    <div style="margin-top:30px;font:600 30px Arial;letter-spacing:.03em">${BASE.replace("https://", "")}</div>
    <div style="margin-top:12px;font:500 22px Arial;opacity:.88">github.com/siddhantbassi-commits/basilandbrassevents</div></div></body>`);
  await sleep(3500);
  mark("done");

  await sc.stop();
  await context.close();
  await browser.close();
  sc.writeManifest(path.join(OUT_DIR, "_rec.json"), { marks, cuts, speeds, size: [W, H], runId });
  console.log(`Saved docs/demo/_rec.json (${sc.frames.length} frames, ${sc.frames.at(-1)!.t.toFixed(1)} s)`);
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().catch((e) => { console.error("record-demo failed:", e); process.exit(1); });
