import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import type { Fixtures } from "./e2e/test";

// Locally, the same .env.local the app uses gives VITE_WORKOS_CLIENT_ID.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

// Tests run against a deployed URL: in CI the branch's own Vercel preview,
// backed by its own seeded Convex preview deployment; locally
// http://localhost:5173 unless PLAYWRIGHT_BASE_URL says otherwise.
//
// Every project uses a phone, since ForteFamily is designed for the phone first
// (ADR-0004): Chromium at 375 by 812, but for those named phone-.
//
// guest: signed out, plus a sign-in that matches no Member. The merge gate.
// parent, child: signed in by e2e/test.ts, once for each worker. They change
//   preview data, so they never run on production.
// family: the Parent and the Child at once, for what one does and the other
//   sees, also while one of them has no line. Previews only, like parent and child.
// phone-small, phone-large, phone-webkit: a few tests that have to hold on every
//   phone. WebKit is the engine of every browser on an iPhone. Previews only.
// sign-in-page: signs in through AuthKit's own pages. In CI only
//   scripts/e2e/sign-in-page.mjs runs it, which keeps the password out of the log.
// production-smoke: read-only and sign-in free, for production.
//
// e2e/test.ts adds the Vercel bypass header for deployments behind Vercel's
// login.

const phone = { ...devices["Desktop Chrome"], viewport: { width: 375, height: 812 }, hasTouch: true };

export default defineConfig<Fixtures>({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5173",
    // No traces in CI: they record request bodies (the test accounts' refresh
    // tokens) and headers (the Vercel bypass secret), and a public repo's
    // artifacts are downloadable by anyone.
    trace: process.env.CI ? "off" : "on-first-retry",
    // Less than a whole test has. A click that something lies over says what it is
    // at this limit, and nothing at that of the test.
    actionTimeout: 10_000,
  },
  projects: [
    { name: "guest", testMatch: /\/(signed-out|not-a-member)\.spec\.ts$/, use: phone },
    { name: "parent", testMatch: /\/parent\.spec\.ts$/, use: { ...phone, signedInAs: "parent" } },
    { name: "child", testMatch: /\/child\.spec\.ts$/, use: { ...phone, signedInAs: "child" } },
    { name: "family", testMatch: /\/(family|lost-line)\.spec\.ts$/, use: phone },
    { name: "phone-small", testMatch: /\/phones\.spec\.ts$/, use: { ...phone, viewport: { width: 320, height: 568 } } },
    { name: "phone-large", testMatch: /\/phones\.spec\.ts$/, use: { ...phone, viewport: { width: 430, height: 932 } } },
    { name: "phone-webkit", testMatch: /\/phones\.spec\.ts$/, use: devices["iPhone 15"] },
    { name: "sign-in-page", testMatch: /\/sign-in-page\.spec\.ts$/, use: phone },
    { name: "production-smoke", testMatch: /\/production-smoke\.spec\.ts$/, use: phone },
  ],
});
