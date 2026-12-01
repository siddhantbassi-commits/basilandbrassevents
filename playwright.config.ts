import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests use the Chrome already installed on the machine (channel "chrome"), so nothing is downloaded.
 *   E2E_BASE_URL=https://basilandbrassevents.vercel.app npx playwright test     (against a live site)
 *   npx next build && npx playwright test                                       (serves the production build locally on an in-memory database, sandbox mail)
 */
const external = process.env.E2E_BASE_URL;
const port = Number(process.env.E2E_PORT ?? 3400);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: external ?? `http://localhost:${port}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome", viewport: { width: 1360, height: 860 } } },
    { name: "phone", use: { ...devices["Pixel 7"], channel: "chrome" } },
  ],
  webServer: external
    ? undefined
    : {
        command: `npx next start -p ${port}`,
        url: `http://localhost:${port}/api/health`,
        reuseExistingServer: true,
        timeout: 120_000,
        env: { DATABASE_URL: "", ALLOW_EPHEMERAL_DB: "1", MAIL_MODE: "sandbox", APP_URL: `http://localhost:${port}`, RSVP_SECRET: "e2e-rsvp-secret" },
      },
});
