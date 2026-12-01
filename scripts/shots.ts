/**
 * Design-review screenshots (dev only). Takes a full-page capture, cut into viewport-high slices, of each page at each size and theme.
 *   npx tsx scripts/shots.ts --base http://localhost:4000 --sizes 1728x1117,390x844 --themes dark,light --pages home,events,open60 --out /tmp/shots
 * Page keys: home green-room events open60 open6 closed60 closed6 mail needs-you insights ask how-it-works trust api-docs help privacy demo view rsvp
 * Run ids come from scripts/.design-runs.json (written by scripts/design-seed.ts). Slices: --slices 3 keeps only the first N per page.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1]! : d; };
const BASE = arg("base", "http://localhost:4000").replace(/\/+$/, "");
const SIZES = arg("sizes", "1728x1117").split(",").map((s) => s.split("x").map(Number) as [number, number]);
const THEMES = arg("themes", "dark").split(",");
const OUT = arg("out", "/tmp/shots");
const KEEP = Number(arg("slices", "99"));
const runs = JSON.parse(fs.readFileSync("scripts/.design-runs.json", "utf8")) as Record<string, string>;

const PAGES: Record<string, string> = {
  home: "/", "green-room": "/green-room", events: "/events", mail: "/mail", "needs-you": "/needs-you", insights: "/insights", ask: "/ask",
  "how-it-works": "/how-it-works", trust: "/trust", "api-docs": "/api-docs", help: "/help", privacy: "/privacy", demo: "/demo",
  open60: `/events/${runs.open60}`, open6: `/events/${runs.open6}`, closed60: `/events/${runs.closed60}`, closed6: `/events/${runs.closed6}`,
};

async function settle(page: Page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  const h = await page.evaluate(() => document.documentElement.scrollHeight);
  const vh = page.viewportSize()!.height;
  for (let y = 0; y < h; y += Math.round(vh * 0.6)) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await page.waitForTimeout(140); }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1300);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome" });
  const keys = arg("pages", Object.keys(PAGES).join(",")).split(",");
  for (const [w, h] of SIZES) for (const theme of THEMES) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: w < 500, hasTouch: w < 500 });
    await ctx.addInitScript((t) => { try { localStorage.setItem("cc-theme", t); } catch {} }, theme);
    for (const k of keys) {
      let url = PAGES[k];
      let hash = "";
      if (k === "view" || k === "rsvp") continue;
      if (k.includes("#")) { const [kk, hh] = k.split("#"); url = PAGES[kk!]; hash = "#" + hh; }
      if (!url) { console.warn("unknown page", k); continue; }
      const page = await ctx.newPage();
      await page.goto(BASE + url + hash, { waitUntil: "domcontentloaded" });
      await settle(page);
      const total = await page.evaluate(() => document.documentElement.scrollHeight);
      const n = Math.min(KEEP, Math.ceil(total / h));
      for (let i = 0; i < n; i++) {
        const file = path.join(OUT, `${k.replace("#", "-")}_${w}x${h}_${theme}_${String(i + 1).padStart(2, "0")}.png`);
        await page.evaluate((y) => window.scrollTo(0, y), i * h);
        await page.waitForTimeout(700);
        await page.screenshot({ path: file });
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      console.log(`${k} ${w}x${h} ${theme}: height ${total}, slices ${n}${over > 1 ? `, SIDEWAYS SCROLL ${over}px` : ""}`);
      await page.close();
    }
    await ctx.close();
  }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
