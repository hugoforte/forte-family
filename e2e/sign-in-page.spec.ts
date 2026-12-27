import { TEST_ACCOUNTS } from "../convex/seedData";
import { NOT_JUDGED, REACHED } from "../scripts/e2e/sign-in-outcomes.mjs";
import { expect, test } from "./test";

// The one test that signs in through AuthKit's own pages. In CI only
// scripts/e2e/sign-in-page.mjs runs it, which shows nothing that Playwright
// writes: that holds the password and the address with the code.
//
// AuthKit's pages are not ours. When they do not open, ask for something else or
// let nobody in, the test is skipped with the reason. It fails only for the app:
// when it does not get to AuthKit, asks it for the wrong thing, or does not get in
// after AuthKit let the account in.

// sign-in-page.check.mjs, whose pages answer at once, waits for less.
const PATIENCE = Number(process.env.E2E_SIGN_IN_PATIENCE ?? 20_000);

test("a Parent signs in through AuthKit's pages, and comes back to the page they asked for", async ({ page, baseURL }) => {
  test.setTimeout(5 * PATIENCE);
  const password = process.env.E2E_PASSWORD;
  if (!password) throw new Error("Signing in needs E2E_PASSWORD");
  const here = new URL(baseURL!).origin;
  const { annotations } = test.info();
  const reached = (how: keyof typeof REACHED) => annotations.push({ type: "reached", description: how });
  const judgeOnlyIf = async (why: keyof typeof NOT_JUDGED, step: () => Promise<unknown>) => {
    const isDone = await step().then(
      () => true,
      () => false,
    );
    if (isDone) return;
    annotations.push({ type: "notJudged", description: why });
    test.skip(true, NOT_JUDGED[why]);
  };
  let isTraded = true;
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/user_management/authenticate" && (response.status() === 429 || response.status() >= 500)) isTraded = false;
  });

  await page.goto("/family");
  const [asked] = await Promise.all([
    page.waitForRequest((request) => new URL(request.url()).pathname === "/user_management/authorize", { timeout: PATIENCE }),
    // A click waits for the page that it opens, unless it is told not to.
    page.getByRole("button", { name: "Sign in" }).click({ noWaitAfter: true }).then(() => reached("app")),
  ]);
  // AuthKit answers a wrong one with an error page, which looks like its own fault.
  const { searchParams } = new URL(asked.url());
  expect(searchParams.get("client_id")).toBe(process.env.VITE_WORKOS_CLIENT_ID);
  expect(searchParams.get("redirect_uri")).toBe(`${here}/callback`);

  const email = page.locator('input[type="email"]');
  await judgeOnlyIf("notOpen", async () => {
    await page.waitForURL((url) => url.origin !== here, { timeout: PATIENCE, waitUntil: "commit" });
    await email.waitFor({ timeout: PATIENCE });
  });
  reached("authkit");
  const field = page.locator('input[type="password"]');
  await judgeOnlyIf("noPassword", async () => {
    await email.fill(TEST_ACCOUNTS.parent.email, { timeout: PATIENCE });
    await email.press("Enter", { timeout: PATIENCE });
    await field.waitFor({ timeout: PATIENCE });
  });
  await judgeOnlyIf("notLetIn", async () => {
    await field.fill(password, { timeout: PATIENCE });
    await field.press("Enter", { timeout: PATIENCE });
    await page.waitForURL((url) => url.origin === here, { timeout: PATIENCE, waitUntil: "commit" });
  });
  reached("back");

  const isIn = expect(page.getByRole("list", { name: "Members" }).getByText("Pat Example")).toBeVisible({ timeout: PATIENCE });
  await isIn.catch(async (err: unknown) => {
    await judgeOnlyIf("notTraded", async () => {
      if (!isTraded) throw err;
    });
    throw err;
  });
  expect(page.url(), "the page asked for, without the code").toBe(`${here}/family`);
});
