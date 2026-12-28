import type { Browser, Page } from "@playwright/test";
import { decodeJwt } from "jose";
import { expect, test } from "./test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { codeRefusal, emailedCode, signInAs, withMembersAccount, withNewcomer, withOwnAccount, workosClientId } from "./auth";
import { codeField, isAuthKits, orUnknownPage, passwordField, reachField, UnknownPage } from "./authkit";

// A sign-out that WorkOS does not hear of, against the real WorkOS: that a
// token says when someone signed in and a renewal keeps it, whom AuthKit asks
// to sign in after max_age=0, and that a session can be ended later. The other
// cases are in src/MemberSession.test.tsx, with a fake that behaves the same.
//
// Whoever fills in AuthKit's form here is no Member: their page has a "Sign
// out" too. No check compares a token itself, because a failed one prints what
// it got.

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

async function signOutOffline(page: Page, { losing }: { losing?: string } = {}): Promise<void> {
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Sign out" }).click();
  if (losing) await page.getByRole("button", { name: losing }).click();
  await expect.poll(() => page.url()).toContain("chrome-error:");
  await page.context().setOffline(false);
}

// Fills in AuthKit's form: the password of someone who has one, or else the
// code AuthKit emails them.
type Who = { email: string; password?: string };
async function fillInForm(page: Page, { email, password }: Who): Promise<{ askedWho: boolean }> {
  const asked = await reachField(page, password ? "password" : "code", email);
  if (password) {
    await passwordField(page).fill(password);
    await passwordField(page).press("Enter");
  } else {
    // The form goes on by itself at the last digit.
    await codeField(page).fill(await emailedCode(email, "magic_auth"));
  }
  return asked;
}

// With a connection: the browser goes to WorkOS, which ends the session.
async function signOutOnline(page: Page, { losing }: { losing?: string } = {}): Promise<void> {
  const heard = page.waitForResponse((res) => new URL(res.url()).pathname === "/user_management/sessions/logout", { timeout: 15_000 });
  await page.getByRole("button", { name: "Sign out" }).click();
  if (losing) await page.getByRole("button", { name: losing }).click();
  expect((await heard).status()).toBeLessThan(400);
}

// Taps "Sign in" once and gives AuthKit all it asks for. Answers when WorkOS
// says they signed in, whether AuthKit asked for an email address or knew whom
// to ask, and whether it had them prove the address with a code after a password.
async function signInOnce(page: Page, who: Who): Promise<{ signedInAt: number; askedWho: boolean; askedProof: boolean }> {
  await page.goto("/");
  const traded = page.waitForResponse((res) => new URL(res.url()).pathname === "/user_management/authenticate" && res.request().method() === "POST", { timeout: 60_000 });
  // When the form fails, that is what to tell, and not that this never came.
  traded.catch(() => {});
  await signInButton(page).click();
  const { askedWho } = await fillInForm(page, who);
  let askedProof = false;
  if (who.password) {
    try {
      await expect(codeField(page).or(signedIn(page)).first(), "AuthKit should let them in, or have them prove the address").toBeVisible({ timeout: 15_000 });
    } catch (err) {
      throw await orUnknownPage(page, err);
    }
    askedProof = await codeField(page).isVisible();
    if (askedProof) await codeField(page).fill(await emailedCode(who.email, "email_verification"));
  }
  const answer = await traded.catch(async (err: unknown) => {
    throw await orUnknownPage(page, err);
  });
  const { access_token: accessToken } = (await answer.json()) as { access_token: string };
  await expect(page.getByText(who.email)).toBeVisible();
  return { signedInAt: decodeJwt<{ auth_time: number }>(accessToken).auth_time, askedWho, askedProof };
}

async function staysIn(page: Page, { email }: { email: string }): Promise<void> {
  await page.reload();
  await expect(page.getByText(email)).toBeVisible();
}

function skipLoudly(why: string): void {
  test.info().annotations.push({ type: "warning", description: why });
  test.skip(true, why);
}

// Whether AuthKit's pages are the ones that the tests know, seen while a new account
// signs in on a device that knows nobody, with a password and the code that proves the
// address. Whatever else goes wrong there is an error, also in what is asked of WorkOS.
async function arePagesKnown(browser: Browser): Promise<boolean> {
  const context = await browser.newContext();
  const page = await context.newPage();
  let areKnown = true;
  try {
    await withNewcomer("added", async (account) => {
      try {
        await signInOnce(page, account);
      } catch (err) {
        if (!(err instanceof UnknownPage)) throw err;
        areKnown = false;
      }
    });
  } finally {
    await context.close();
  }
  return areKnown;
}

// For a test that goes through AuthKit's pages. They are not ours, and a change of
// theirs has to stop no pull request that has nothing to do with it: when AuthKit
// shows an unknown page, twice, the test is skipped, and says so. Nothing else skips
// it: a fault of WorkOS or of the app fails it.
let pagesAreKnown: Promise<boolean> | null = null;
const formTest = test.extend<{ authKit: void }>({
  authKit: [
    async ({ browser }, use) => {
      pagesAreKnown ??= arePagesKnown(browser).then((areKnown) => areKnown || arePagesKnown(browser));
      if (!(await pagesAreKnown)) skipLoudly("skipped, not passed: AuthKit's pages changed. It showed one that the tests do not know, twice");
      await use();
    },
    { auto: true, timeout: 240_000 },
  ],
});

test("a yes to a question that was open when the Member signed out in another tab changes nothing", async ({ page }) => {
  const changes: string[] = [];
  await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
    const backend = socket.connectToServer();
    socket.onMessage((message) => {
      const { type, udfPath } = JSON.parse(String(message)) as { type: string; udfPath?: string };
      if (type === "Mutation" && udfPath) changes.push(udfPath);
      backend.send(message);
    });
  });
  const title = `Water the plants ${Date.now()}`;
  const chore = page.getByRole("list", { name: "To do" }).getByRole("listitem").filter({ hasText: title, has: page.getByRole("button") });
  const deleteIt = chore.getByRole("button", { name: "Delete" });
  await signInAs(page, TEST_ACCOUNTS.parent.email);
  await page.goto("/chores");
  const form = page.getByRole("form", { name: "Add a Chore" });
  await form.getByLabel("Chore").fill(title);
  await form.getByLabel("Points").fill("2");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(chore).toBeVisible();

  const asked = page.waitForEvent("dialog");
  const pressed = deleteIt.click();
  const question = await asked;
  // As a sign-out in another tab leaves it: this page cannot hear of it now.
  const other = await page.context().newPage();
  await other.goto("/manifest.webmanifest");
  await other.evaluate(() => localStorage.setItem("forteFamily.signedOut", String(Date.now())));
  await other.evaluate((key) => localStorage.removeItem(key), tokenKey());
  changes.length = 0;
  await question.accept();
  await pressed;
  await expect(signInButton(page)).toBeVisible();
  expect(changes).toEqual([]);

  await signInAs(page, TEST_ACCOUNTS.parent.email);
  await page.goto("/chores");
  page.once("dialog", (dialog) => void dialog.accept());
  await deleteIt.click();
  await expect(chore).toHaveCount(0);
});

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

formTest("after a sign-out without a connection AuthKit asks for a new sign-in", async ({ page }) => {
  test.slow();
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
    const { askedWho } = await reachField(page, "password", account.email);
    expect(isAuthKits(page.url())).toBe(true);
    expect.soft(askedWho).toBe(false);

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
    await fillInForm(page, account);
    await expect(signedIn(page)).toBeVisible();
    await letWorkosHear(page);
    expect(await page.evaluate(() => localStorage.getItem("forteFamily.sessionToEnd") === null)).toBe(true);
    await page.reload();
    await expect(signedIn(page)).toBeVisible();
  });
});

formTest("one tap is enough after every kind of sign-out", async ({ page }) => {
  test.setTimeout(180_000);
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
  formTest(`on a shared tablet a Member who was ${how} and never signed in takes turns with another`, async ({ page }) => {
    test.setTimeout(180_000);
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
        if (how === "added") expect(firstTime.askedProof).toBe(true);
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

formTest("the next to sign in after a sign-out without a connection gets a form of their own, and stays signed in", async ({ page }) => {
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

formTest("a note that is lost at a sign-out without a connection holds nobody up, and the next to sign in sees nothing of it", async ({ page }) => {
  test.slow();
  const note = "Made up, and not saved.";
  await withOwnAccount(async (next) => {
    // Playwright presses "Leave" when the browser asks before a page goes.
    let asked = 0;
    page.on("dialog", (dialog) => (asked++, dialog.accept()));
    await signInAs(page, TEST_ACCOUNTS.parent.email);
    await page.goto("/health/visits");
    await page.getByRole("button", { name: "Add a Visit" }).click();
    await page.getByRole("form", { name: "Add a Visit" }).getByLabel("What came of it").fill(note);
    await signOutOffline(page, { losing: "Sign out and lose it" });
    expect(asked).toBe(0);

    await page.goto("/health/visits");
    await expect(signInButton(page)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect((await signInOnce(page, next)).askedWho).toBe(true);
    await staysIn(page, next);
    await page.goto("/health/visits");
    await expect(page.getByText(next.email)).toBeVisible();
    await expect(page.getByText(note)).toHaveCount(0);
  });
});

formTest("a mark of a Dose that is on its way at a sign-out holds nobody up, and is not made for the next to sign in", async ({ page }) => {
  test.slow();
  // No change gets through to the backend, so the Convex client goes on with it.
  const held: string[] = [];
  await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
    const backend = socket.connectToServer();
    socket.onMessage((message) => {
      const { type, udfPath } = JSON.parse(String(message)) as { type: string; udfPath?: string };
      if (type === "Mutation" && udfPath?.startsWith("health")) held.push(udfPath);
      else backend.send(message);
    });
  });
  await withOwnAccount(async (next) => {
    let asked = 0;
    page.on("dialog", (dialog) => (asked++, dialog.accept()));
    await signInAs(page, TEST_ACCOUNTS.parent.email);
    await page.goto("/health/medications");
    const drops = page.getByRole("button", { name: /^Mark as taken: Example drops/ });
    // A tap does not count while the list has just moved.
    await expect(async () => {
      await drops.click({ timeout: 1000 });
      await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    asked = 0;
    await signOutOnline(page, { losing: "Sign out and lose it" });
    expect(asked).toBe(0);

    await signInOnce(page, next);
    await staysIn(page, next);
    await page.goto("/health/medications");
    await expect(page.getByText(next.email)).toBeVisible();
    await expect(page.getByText("Example drops")).toHaveCount(0);
    expect(held).toHaveLength(1);
  });
});

// As in production, where a code by email is the only way in. Staging's form may
// offer a password too. WorkOS emails an address three codes a minute at most.
test.describe("with a code by email", () => {
  test.beforeEach(async () => {
    test.setTimeout(180_000);
    const refusal = await codeRefusal();
    if (refusal !== null) skipLoudly(`skipped, not passed: Magic Auth is off in the test environment. WorkOS says: ${refusal}`);
  });

  formTest("one tap is enough after a sign-out with a connection, and while WorkOS holds the old session open", async ({ page }) => {
    await withMembersAccount(async (member) => {
      const first = await signInOnce(page, member);
      expect(first.askedWho).toBe(true);
      await staysIn(page, member);

      await signOutOnline(page);
      const second = await signInOnce(page, member);
      expect(second.askedWho).toBe(true);
      expect(second.signedInAt).toBeGreaterThan(first.signedInAt);
      await staysIn(page, member);

      await keepFromWorkos(page);
      await signOutOffline(page);
      const third = await signInOnce(page, member);
      expect(third.signedInAt).toBeGreaterThan(second.signedInAt);
      await staysIn(page, member);
      // Also once WorkOS can hear again: nothing ends the session they are in.
      await letWorkosHear(page);
      await staysIn(page, member);
    });
  });

  formTest("on a shared tablet two Members take turns after sign-outs without a connection", async ({ page }) => {
    await withMembersAccount((child) =>
      // This one has a password too, and does not use it.
      withOwnAccount(async ({ email }) => {
        const parent = { email };
        const first = await signInOnce(page, child);
        await signOutOffline(page);
        const back = await signInOnce(page, child);
        expect(back.signedInAt).toBeGreaterThan(first.signedInAt);
        await staysIn(page, child);

        await signOutOffline(page);
        expect((await signInOnce(page, parent)).askedWho).toBe(true);
        await staysIn(page, parent);
        await expect(page.getByText(child.email)).toHaveCount(0);

        await signOutOnline(page);
        expect((await signInOnce(page, child)).askedWho).toBe(true);
        await staysIn(page, child);
        await expect(page.getByText(parent.email)).toHaveCount(0);
      }),
    );
  });
});
