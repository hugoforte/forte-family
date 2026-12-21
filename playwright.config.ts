import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Locally, the same .env.local the app uses gives VITE_WORKOS_CLIENT_ID.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

// Tests run against a deployed URL: in CI the branch's own Vercel preview,
// backed by its own seeded Convex preview deployment; locally
// http://localhost:5173 unless PLAYWRIGHT_BASE_URL says otherwise.
//
// Every project uses a phone-sized Chromium, since ForteFamily is designed for
// the phone first (ADR-0004).
//
// guest: signed out, plus a sign-in that matches no Member. The merge gate.
// parent, child: signed in once by their setup project, then reusing the
//   saved session. They change preview data, so they never run on production.
// family: the Parent and the Child at once, for what one does and the other
//   sees. Previews only, like parent and child.
// production-smoke: read-only and sign-in free, for production.
//
// e2e/test.ts adds the Vercel bypass header for deployments behind Vercel's
// login.

const phone = { ...devices["Desktop Chrome"], viewport: { width: 375, height: 812 }, hasTouch: true };

export default defineConfig({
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
  },
  projects: [
    { name: "guest", testMatch: /\/(signed-out|not-a-member)\.spec\.ts$/, use: phone },
    { name: "setup-parent", testMatch: /\/auth-parent\.setup\.ts$/, use: phone },
    { name: "setup-child", testMatch: /\/auth-child\.setup\.ts$/, use: phone },
    {
      name: "parent",
      testMatch: /\/parent\.spec\.ts$/,
      use: { ...phone, storageState: ".auth/parent.json" },
      dependencies: ["setup-parent"],
    },
    {
      name: "child",
      testMatch: /\/child\.spec\.ts$/,
      use: { ...phone, storageState: ".auth/child.json" },
      dependencies: ["setup-child"],
    },
    // Opens a browser for each, with the sessions both setups saved.
    {
      name: "family",
      testMatch: /\/family\.spec\.ts$/,
      use: phone,
      dependencies: ["setup-parent", "setup-child"],
    },
    { name: "production-smoke", testMatch: /\/production-smoke\.spec\.ts$/, use: phone },
  ],
});
