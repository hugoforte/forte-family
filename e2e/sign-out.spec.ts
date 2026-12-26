import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { signInAs, withOwnAccount, workosClientId } from "./auth";

// A sign-out that WorkOS does not hear of, against the real WorkOS: that a
// token says when someone signed in and a renewal keeps it, that max_age=0
// shows the form, and that a session can be ended later. The other cases are in
// src/MemberSession.test.tsx, with a fake that behaves the same.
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
  await withOwnAccount(async ({ email, password }) => {
    const fillInForm = async () => {
      await page.locator('input[type="email"]').fill(email);
      await page.locator('input[type="email"]').press("Enter");
      await page.locator('input[type="password"]').fill(password);
      await page.locator('input[type="password"]').press("Enter");
    };
    await page.goto("/");
    await signInButton(page).click();
    await fillInForm();
    await expect(signedIn(page)).toBeVisible();

    // AuthKit goes on knowing this browser.
    await keepFromWorkos(page);
    await signOutOffline(page);
    await page.goto("/");
    await signInButton(page).click();
    await expect(page.locator('input[type="email"], input[type="password"]').first()).toBeVisible();
    expect(new URL(page.url()).hostname).toMatch(/authkit\.app$/);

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
    const back = page.waitForRequest((request) => new URL(request.url()).pathname === "/callback");
    await signInButton(page).click();
    await back;
    await expect(signInButton(page)).toBeVisible();
    await expect(signedIn(page)).toHaveCount(0);

    // A new sign-in works, and stays.
    await page.context().unroute(authorize);
    await letWorkosHear(page);
    await page.goto("/");
    await signInButton(page).click();
    await fillInForm();
    await expect(signedIn(page)).toBeVisible();
    await page.reload();
    await expect(signedIn(page)).toBeVisible();
  });
});
