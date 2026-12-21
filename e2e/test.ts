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

// Every spec imports test from here.
export const test = base.extend({
  context: async ({ context, baseURL }, use) => {
    await letThrough(context, baseURL);
    await use(context);
  },
});
