import type { Browser, Page } from "@playwright/test";
import { expect, letThrough, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";

// The test Parent and the test Child at once, each in a browser of their own,
// for what one does and the other sees. Previews keep their data between
// runs, so each run names its own Chores.

async function signedIn(browser: Browser, baseURL: string | undefined, who: "parent" | "child"): Promise<Page> {
  const context = await browser.newContext({ storageState: `.auth/${who}.json` });
  await letThrough(context, baseURL);
  return await context.newPage();
}

async function pointsOf(page: Page): Promise<number> {
  const text = await page.getByText(/^You have/).textContent();
  return Number(/(\d+) Points?/.exec(text ?? "")?.[1]);
}

test("a Child marks a Chore done, a Parent confirms it, and the Child earns its Points", async ({ browser, baseURL }) => {
  const parent = await signedIn(browser, baseURL, "parent");
  const child = await signedIn(browser, baseURL, "child");
  const title = `Feed the cat ${Date.now()}`;

  await parent.goto("/chores");
  const form = parent.getByRole("form", { name: "Add a Chore" });
  await form.getByLabel("Chore").fill(title);
  await form.getByLabel("Points").fill("3");
  await form.getByLabel("For").selectOption({ label: "Sam Example" });
  await form.getByRole("button", { name: "Add" }).click();
  await expect(form.getByRole("status")).toHaveText(`${title} was saved.`);
  await expectPhoneLayout(parent);

  await child.goto("/chores");
  const before = await pointsOf(child);
  const row = child.getByRole("list", { name: "To do" }).getByRole("listitem").filter({ hasText: title });
  await row.getByRole("button", { name: "Done" }).click();
  await expect(child.getByRole("list", { name: "Waiting for a Parent" }).getByText(title)).toBeVisible();
  await expectPhoneLayout(child);

  const waiting = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: title });
  await waiting.getByRole("button", { name: "Confirm" }).click();
  await expect(parent.getByRole("status").filter({ hasText: "earned" })).toHaveText("Sam Example earned 3 Points.");

  await expect.poll(() => pointsOf(child)).toBe(before + 3);
  await expect(child.getByRole("list", { name: "Confirmed lately" }).getByText(title).first()).toBeVisible();

  await parent.goto("/activity");
  await expect(parent.getByRole("list", { name: "Activity" }).getByText(`Pat Example confirmed Sam Example's Chore ${title}: 3 Points`)).toBeVisible();
});

test("a Child's new Chore waits as a Proposal for a Parent", async ({ browser, baseURL }) => {
  const parent = await signedIn(browser, baseURL, "parent");
  const child = await signedIn(browser, baseURL, "child");
  const title = `Wash the car ${Date.now()}`;

  await child.goto("/chores");
  const form = child.getByRole("form", { name: "Add a Chore" });
  await form.getByLabel("Chore").fill(title);
  await form.getByLabel("Points").fill("50");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(form.getByRole("status")).toHaveText("Sent to a Parent as a Proposal.");
  await expect(child.getByRole("list", { name: "To do" }).getByText(title)).toHaveCount(0);

  await parent.goto("/proposals");
  const proposal = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: title });
  await expect(proposal).toContainText(`Add the Chore ${title} (50 Points, for any Child)`);
  await proposal.getByRole("button", { name: "Decline" }).click();
  await expect(proposal).toHaveCount(0);
});
