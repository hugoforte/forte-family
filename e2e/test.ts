import { rename, writeFile } from "node:fs/promises";
import { test as base, type BrowserContext } from "@playwright/test";

export { expect } from "@playwright/test";

const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

// When the deployment sits behind Vercel's login, its requests carry the
// automation bypass header. Only requests to the deployment's own origin do:
// WorkOS refuses a cross-origin request with a header it does not expect, so
// a page-wide header would break sign-in.
export async function letThrough(context: BrowserContext, baseURL: string | undefined): Promise<void> {
  if (!bypassSecret || !baseURL) return;
  const origin = new URL(baseURL).origin;
  await context.route(
    (url) => url.origin === origin,
    (route) => route.continue({ headers: { ...route.request().headers(), "x-vercel-protection-bypass": bypassSecret } }),
  );
}

// Leaves a browser's session for the next test to start from. Every page load
// trades the refresh token for a new one, and WorkOS refuses a traded one
// about 30 seconds later, so a session saved once would sign every later test
// out. A browser that was signed out leaves nothing. The file is replaced in
// one step, since another worker may be reading it.
export async function keepSession(context: BrowserContext, path: string): Promise<void> {
  const state = await context.storageState();
  if (!state.origins.some((o) => o.localStorage.some((item) => item.name.startsWith("workos:refresh-token")))) return;
  const next = `${path}.${process.pid}`;
  await writeFile(next, JSON.stringify(state));
  await rename(next, path);
}

// Every spec imports test from here.
export const test = base.extend({
  context: async ({ context, baseURL, storageState }, use) => {
    await letThrough(context, baseURL);
    await use(context);
    if (typeof storageState === "string") await keepSession(context, storageState);
  },
});
