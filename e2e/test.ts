import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { signInAs } from "./auth";

export { expect };

const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

// When the deployment sits behind Vercel's login, its requests carry the
// automation bypass header. Only requests to the deployment's own origin do:
// WorkOS refuses a cross-origin request with a header it does not expect, so
// a page-wide header would break sign-in.
async function letThrough(context: BrowserContext, baseURL: string | undefined): Promise<void> {
  if (!bypassSecret || !baseURL) return;
  // Vercel puts its toolbar on a preview, at the right edge half way down, over
  // whatever the page has there. It is no part of the app.
  await context.route("https://vercel.live/**", (route) => route.abort());
  const origin = new URL(baseURL).origin;
  await context.route(
    (url) => url.origin === origin,
    (route) => route.continue({ headers: { ...route.request().headers(), "x-vercel-protection-bypass": bypassSecret } }),
  );
}

type Who = "parent" | "child";
type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;

// This worker's sessions that no browser is using. Every page load trades a
// session's refresh token for a new one, and WorkOS refuses a traded one 30
// seconds later. So one browser at a time has a session: it takes it out, or
// signs in when there is none, and puts it back as it is at the end. One
// that is not put back is not used again.
const free: Record<Who, Session[]> = { parent: [], child: [] };

async function signIn(browser: Browser, baseURL: string | undefined, who: Who): Promise<Session> {
  const context = await browser.newContext({ baseURL });
  await letThrough(context, baseURL);
  const page = await context.newPage();
  await signInAs(page, TEST_ACCOUNTS[who].email);
  await expect(page.getByRole("heading", { name: who === "parent" ? "Hi, Pat" : "Hi, Sam" })).toBeVisible();
  const session = await context.storageState();
  await context.close();
  return session;
}

export type Fixtures = {
  // Who the test's own page is signed in as, set by the project.
  signedInAs: Who | undefined;
  // Opens a page in a signed-in browser of its own, for a test with several.
  signedIn: (who: Who) => Promise<Page>;
};

// Every spec imports test from here.
export const test = base.extend<Fixtures>({
  signedInAs: [undefined, { option: true }],
  storageState: async ({ signedInAs, browser, baseURL }, use) => {
    await use(signedInAs && (free[signedInAs].pop() ?? (await signIn(browser, baseURL, signedInAs))));
  },
  context: async ({ context, baseURL, signedInAs }, use) => {
    await letThrough(context, baseURL);
    await use(context);
    if (signedInAs) free[signedInAs].push(await context.storageState());
  },
  signedIn: async ({ browser, baseURL }, use) => {
    const opened: { who: Who; context: BrowserContext }[] = [];
    await use(async (who) => {
      const context = await browser.newContext({ storageState: free[who].pop() ?? (await signIn(browser, baseURL, who)) });
      opened.push({ who, context });
      await letThrough(context, baseURL);
      return await context.newPage();
    });
    for (const { who, context } of opened) free[who].push(await context.storageState());
  },
});
