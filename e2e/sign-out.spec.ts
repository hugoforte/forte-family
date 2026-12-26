import type { Page } from "@playwright/test";
import { decodeJwt } from "jose";
import { expect, letRedirectsThrough, test } from "./test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { emailedCode, signInAs, signInWithCode, withNewcomer, withOwnAccount, workosClientId, type Account } from "./auth";

// A sign-out that WorkOS does not hear of, against the real WorkOS: that a
// token says when someone signed in and a renewal keeps it, whom AuthKit asks
// to sign in after max_age=0, and that a session can be ended later. The other
// cases are in src/MemberSession.test.tsx, with a fake that behaves the same.
//
// Whoever signs in here is no Member: their page has a "Sign out" too. No
// check compares a token itself, because a failed one prints what it got.

const signedIn = (page: Page) => page.getByRole("heading", { name: "You're not a Member of this Family" });
const signInButton = (page: Page) => page.getByRole("button", { name: "Sign in" });

const tokenKey = () => `workos:refresh-token:${workosClientId()}`;
const storedToken = (page: Page) => page.evaluate((key) => localStorage.getItem(key), tokenKey());
const hasToken = async (page: Page) => (await storedToken(page)) !== null;

// Trades a refresh token as AuthKit does in a tab: a new one, or null when
// WorkOS refuses it.
async function renew(refreshToken: string): Promise<string | null> {
  const res = await fetch("https://api.workos.com/user_management/authenticate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "refresh_token", client_id: workosClientId(), refresh_token: refreshToken }),
  });
  if (res.status === 400) return null;
  if (!res.ok) throw new Error(`WorkOS answered ${res.status} to a renewal`);
  return ((await res.json()) as { refresh_token: string }).refresh_token;
}
async function renewLive(refreshToken: string | null): Promise<string> {
  const next = refreshToken && (await renew(refreshToken));
  if (!next) throw new Error("WorkOS should still hold this session open");
  return next;
}

// WorkOS does not hear of the end of a session until the caller lets it.
const LOGOUT = "**/user_management/sessions/logout**";
const keepFromWorkos = (page: Page) => page.context().route(LOGOUT, (route) => route.abort());
const letWorkosHear = (page: Page) => page.context().unroute(LOGOUT);

async function signOutOffline(page: Page): Promise<void> {
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect.poll(() => page.url()).toContain("chrome-error:");
  await page.context().setOffline(false);
}

// AuthKit's form.
const emailField = (page: Page) => page.locator('input[type="email"]');
const passwordField = (page: Page) => page.locator('input[type="password"]');

async function fillInPassword(page: Page, { password }: Account): Promise<void> {
  await passwordField(page).fill(password);
  await passwordField(page).press("Enter");
}
async function fillInForm(page: Page, account: Account): Promise<void> {
  await emailField(page).fill(account.email);
  await emailField(page).press("Enter");
  await fillInPassword(page, account);
}

// With a connection: the browser goes to WorkOS, which ends the session.
async function signOutOnline(page: Page): Promise<void> {
  const heard = page.waitForResponse((res) => new URL(res.url()).pathname === "/user_management/sessions/logout", { timeout: 15_000 });
  await page.getByRole("button", { name: "Sign out" }).click();
  expect((await heard).status()).toBeLessThan(400);
}

// Taps "Sign in" once and gives AuthKit all it asks for. Answers when WorkOS
// says they signed in, whether AuthKit asked for an email address or knew whom
// to ask, and whether it emailed them a code.
async function signInOnce(page: Page, who: Account): Promise<{ signedInAt: number; askedWho: boolean; askedCode: boolean }> {
  await page.goto("/");
  const traded = page.waitForResponse((res) => new URL(res.url()).pathname === "/user_management/authenticate" && res.request().method() === "POST", { timeout: 60_000 });
  await signInButton(page).click();
  await expect(emailField(page).or(passwordField(page)).first()).toBeVisible();
  const askedWho = !(await passwordField(page).isVisible());
  await (askedWho ? fillInForm : fillInPassword)(page, who);
  const codeField = page.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first();
  await expect(codeField.or(signedIn(page)).first()).toBeVisible({ timeout: 15_000 });
  const askedCode = await codeField.isVisible();
  if (askedCode) {
    const code = await emailedCode(who.email);
    await codeField.click();
    // The form goes on by itself at the last digit.
    await page.keyboard.type(code);
  }
  const { access_token: accessToken } = (await (await traded).json()) as { access_token: string };
  await expect(page.getByText(who.email)).toBeVisible();
  return { signedInAt: decodeJwt<{ auth_time: number }>(accessToken).auth_time, askedWho, askedCode };
}

async function staysIn(page: Page, { email }: { email: string }): Promise<void> {
  await page.reload();
  await expect(page.getByText(email)).toBeVisible();
}

test("a session that ended without a connection is refused, and ends at WorkOS later", async ({ page }) => {
  await signInAs(page, TEST_ACCOUNTS.stranger.email);
  await expect(signedIn(page)).toBeVisible();
  // Another tab renews the session just before, and writes it back just after.
  const written = await renewLive(await storedToken(page));
  await keepFromWorkos(page);
  await signOutOffline(page);
  await page.addInitScript(
    ([key, token]) => {
      if (sessionStorage.getItem("written")) return;
      sessionStorage.setItem("written", "1");
      localStorage.setItem(key, token);
    },
    [tokenKey(), written] as const,
  );
  await page.goto("/");
  await expect(signInButton(page)).toBeVisible();
  await expect.poll(() => hasToken(page)).toBe(false);
  // WorkOS has not heard of it yet, so this was the app's doing.
  const live = await renewLive(written);

  await letWorkosHear(page);
  await page.reload();
  await expect(signInButton(page)).toBeVisible();
  await expect.poll(async () => (await renew(live)) === null).toBe(true);
});

test("after a sign-out without a connection AuthKit asks for a new sign-in", async ({ page }) => {
  test.slow();
  await letRedirectsThrough(page);
  await withOwnAccount(async (account) => {
    await page.goto("/");
    await signInButton(page).click();
    await fillInForm(page, account);
    await expect(signedIn(page)).toBeVisible();

    // AuthKit goes on knowing this browser, and asks the one it knows.
    await keepFromWorkos(page);
    await signOutOffline(page);
    await page.goto("/");
    await signInButton(page).click();
    await expect(passwordField(page).or(emailField(page)).first()).toBeVisible();
    expect(new URL(page.url()).hostname).toMatch(/authkit\.app$/);
    await expect.soft(emailField(page)).toHaveCount(0);

    // It does know it: a sign-in from before the sign-out, which does not ask
    // for a new one, comes back by itself. The app refuses that one.
    const authorize = "https://api.workos.com/user_management/authorize**";
    await page.context().route(authorize, (route) => {
      const url = new URL(route.request().url());
      url.searchParams.delete("max_age");
      url.searchParams.set("state", JSON.stringify({ returnTo: "/" }));
      return route.continue({ url: url.href });
    });
    await page.goto("/");
    const traded = page.waitForResponse((res) => new URL(res.url()).pathname === "/user_management/authenticate" && res.request().method() === "POST");
    await signInButton(page).click();
    expect((await traded).status()).toBe(200);
    await expect(signInButton(page)).toBeVisible();
    await expect.poll(() => hasToken(page)).toBe(false);
    await expect(signedIn(page)).toHaveCount(0);

    // A new sign-in works, while WorkOS holds the old session open, and stays.
    await page.context().unroute(authorize);
    await page.goto("/");
    await signInButton(page).click();
    await expect(passwordField(page).or(emailField(page)).first()).toBeVisible();
    await (await emailField(page).isVisible() ? fillInForm : fillInPassword)(page, account);
    await expect(signedIn(page)).toBeVisible();
    await letWorkosHear(page);
    expect(await page.evaluate(() => localStorage.getItem("forteFamily.sessionToEnd") === null)).toBe(true);
    await page.reload();
    await expect(signedIn(page)).toBeVisible();
  });
});

test("one tap is enough after every kind of sign-out", async ({ page }) => {
  test.setTimeout(180_000);
  await letRedirectsThrough(page);
  await withOwnAccount(async (member) => {
    const first = await signInOnce(page, member);

    await signOutOnline(page);
    const second = await signInOnce(page, member);
    expect(second.askedWho).toBe(true);
    expect(second.signedInAt).toBeGreaterThan(first.signedInAt);
    await staysIn(page, member);

    // WorkOS holds the old session open all the time, and knows whom to ask.
    await keepFromWorkos(page);
    await signOutOffline(page);
    const third = await signInOnce(page, member);
    expect.soft(third.askedWho).toBe(false);
    expect(third.signedInAt).toBeGreaterThan(second.signedInAt);
    await staysIn(page, member);

    // WorkOS hears of it at the tap.
    await letWorkosHear(page);
    await signOutOffline(page);
    const fourth = await signInOnce(page, member);
    expect(fourth.askedWho).toBe(true);
    expect(fourth.signedInAt).toBeGreaterThan(third.signedInAt);
    await staysIn(page, member);
  });
});

for (const how of ["added", "invited"] as const) {
  test(`on a shared tablet a Member who was ${how} and never signed in takes turns with another`, async ({ page }) => {
    test.setTimeout(180_000);
    await letRedirectsThrough(page);
    await withOwnAccount((parent) =>
      withNewcomer(how, async (child) => {
        await signInOnce(page, parent);
        // The Parent's page stays open in another tab.
        const parentsTab = await page.context().newPage();
        await parentsTab.goto("/");
        await expect(parentsTab.getByText(parent.email)).toBeVisible();

        // The Parent signs out while the tablet is offline, and the Child signs
        // in for the first time: their address is proven with a code by email.
        await signOutOffline(page);
        const firstTime = await signInOnce(page, child);
        expect(firstTime.askedWho).toBe(true);
        if (how === "added") expect(firstTime.askedCode).toBe(true);
        await staysIn(page, child);
        await expect(parentsTab.getByText(parent.email)).toHaveCount(0);
        await parentsTab.goto("/");
        await expect(parentsTab.getByText(child.email)).toBeVisible();

        // And back, in quick turns: with a connection, then without.
        await signOutOnline(page);
        expect((await signInOnce(page, parent)).askedWho).toBe(true);
        await signOutOffline(page);
        expect((await signInOnce(page, child)).askedWho).toBe(true);
        await staysIn(page, child);
        await expect(parentsTab.getByText(parent.email)).toHaveCount(0);
      }),
    );
  });
}

// Staging's form offers no code to sign in with, so this one goes around it.
test("a session from a code by email is let in after a sign-out, and stays", async ({ page }) => {
  await withOwnAccount(async ({ email }) => {
    await signInWithCode(page, email);
    await expect(page.getByText(email)).toBeVisible();
    await keepFromWorkos(page);
    await signOutOffline(page);
    await signInWithCode(page, email);
    await expect(page.getByText(email)).toBeVisible();
    await staysIn(page, { email });
  });
});

test("the next to sign in after a sign-out without a connection gets a form of their own, and stays signed in", async ({ page }) => {
  test.slow();
  await withOwnAccount((first) =>
    withOwnAccount(async (next) => {
      await page.goto("/");
      await signInButton(page).click();
      await fillInForm(page, first);
      await expect(page.getByText(first.email)).toBeVisible();
      await signOutOffline(page);

      // The tap comes as soon as the page shows.
      await page.goto("/");
      await signInButton(page).click();
      await fillInForm(page, next);
      await expect(page.getByText(next.email)).toBeVisible();
      await page.reload();
      await expect(page.getByText(next.email)).toBeVisible();
    }),
  );
});
