import type { Browser, BrowserContext, Page } from "@playwright/test";
import { expect, keepSession, letThrough, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";

// The test Parent and the test Child at once, each in a browser of their own,
// for what one does and the other sees. Previews keep their data between
// runs, so each run names its own Chores. The tests change the same Child's
// Points and check exact amounts, so they run one after the other.
test.describe.configure({ mode: "serial" });

// The browsers of the running test, each with the file its session is from.
let signedInBrowsers: { context: BrowserContext; path: string }[] = [];

async function signedIn(browser: Browser, baseURL: string | undefined, who: "parent" | "child"): Promise<Page> {
  const path = `.auth/family-${who}.json`;
  const context = await browser.newContext({ storageState: path });
  signedInBrowsers.push({ context, path });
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

// Previews keep their data, and a Family holds at most 100 Rewards and 20 of
// a Child's waiting Purchases, so a test undoes what it left behind even when
// it fails; afterEach reports a failed clean-up apart from the test's own.
let cleanUps: (() => Promise<void>)[] = [];
test.afterEach(async () => {
  const [pending, browsers] = [cleanUps, signedInBrowsers];
  cleanUps = [];
  signedInBrowsers = [];
  try {
    for (const cleanUp of pending) await cleanUp();
  } finally {
    for (const { context, path } of browsers) await keepSession(context, path);
  }
});

test("a Child buys a Reward with Points they earned, and a Parent gives it", async ({ browser, baseURL }) => {
  const parent = await signedIn(browser, baseURL, "parent");
  const child = await signedIn(browser, baseURL, "child");
  for (const page of [parent, child]) page.on("dialog", (dialog) => void dialog.accept());
  const stamp = Date.now();
  const chore = `Tidy the shoes ${stamp}`;
  const reward = `Ice cream ${stamp}`;
  cleanUps.push(async () => {
    await parent.goto("/chores/rewards");
    // The lists have loaded once the form below them shows.
    await expect(parent.getByRole("form", { name: "Add a Reward" })).toBeVisible();
    const waiting = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: reward });
    if (await waiting.count()) await waiting.getByRole("button", { name: "Refund" }).click();
    await expect(waiting).toHaveCount(0);
    const left = parent.getByRole("list", { name: "Rewards" }).getByRole("listitem").filter({ hasText: reward });
    if (await left.count()) await left.getByRole("button", { name: "Delete" }).click();
    await expect(left).toHaveCount(0);
  });

  // One Point earned, so the Child can afford the Reward on any run.
  await parent.goto("/chores");
  const choreForm = parent.getByRole("form", { name: "Add a Chore" });
  await choreForm.getByLabel("Chore").fill(chore);
  await choreForm.getByLabel("Points").fill("1");
  await choreForm.getByLabel("For").selectOption({ label: "Sam Example" });
  await choreForm.getByRole("button", { name: "Add" }).click();
  await expect(choreForm.getByRole("status")).toHaveText(`${chore} was saved.`);
  const toDo = parent.getByRole("list", { name: "To do" }).getByRole("listitem").filter({ hasText: chore });
  await toDo.getByRole("button", { name: "Confirm" }).click();
  await expect(parent.getByRole("status").filter({ hasText: "earned" })).toHaveText("Sam Example earned 1 Point.");

  // An Allowance typed with a comma, as a Swedish phone's keypad has it.
  await parent.getByRole("navigation", { name: "Chores and Rewards" }).getByRole("link", { name: "Rewards" }).click();
  const rewardForm = parent.getByRole("form", { name: "Add a Reward" });
  await rewardForm.getByLabel("Reward").fill(reward);
  await rewardForm.getByLabel("Costs Points").fill("1");
  await rewardForm.getByLabel("Allowance (optional)").fill("0,50");
  await rewardForm.getByLabel("Currency").fill("SEK");
  await rewardForm.getByRole("button", { name: "Add" }).click();
  await expect(rewardForm.getByRole("status")).toHaveText(`${reward} was saved.`);
  await expectPhoneLayout(parent);

  await child.goto("/chores/rewards");
  const before = await pointsOf(child);
  const row = child.getByRole("list", { name: "Rewards" }).getByRole("listitem").filter({ hasText: reward });
  await expect(row).toContainText("1 Point · SEK 0.50 Allowance");
  await row.getByRole("button", { name: "Buy" }).click();
  await expect(child.getByRole("status").filter({ hasText: "bought" })).toHaveText(`You bought ${reward}. A Parent gives it to you.`);
  await expect.poll(() => pointsOf(child)).toBe(before - 1);
  await expect(child.getByRole("list", { name: "Points history" }).getByText(`Bought ${reward}`)).toBeVisible();
  await expectPhoneLayout(child);

  const waiting = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: reward });
  await waiting.getByRole("button", { name: "Give" }).click();
  await expect(parent.getByRole("status").filter({ hasText: "was given" })).toHaveText(`${reward} was given.`);
  await expect(child.getByRole("list", { name: "Given or refunded lately" }).getByText(reward)).toBeVisible();
});

test("a Chore changed in another browser is not overwritten, and its form loads the current version", async ({ browser, baseURL }) => {
  const parent = await signedIn(browser, baseURL, "parent");
  const other = await signedIn(browser, baseURL, "parent");
  const stamp = String(Date.now());
  const title = `Water the plants ${stamp}`;
  const choreOn = (page: Page) => page.getByRole("list", { name: "To do" }).getByRole("listitem").filter({ hasText: stamp });
  cleanUps.push(async () => {
    await parent.goto("/chores");
    // The list has loaded once the form below it shows.
    await expect(parent.getByRole("form", { name: "Add a Chore" })).toBeVisible();
    parent.once("dialog", (dialog) => void dialog.accept());
    if (await choreOn(parent).count()) await choreOn(parent).getByRole("button", { name: "Delete" }).click();
    await expect(choreOn(parent)).toHaveCount(0);
  });

  await parent.goto("/chores");
  const addForm = parent.getByRole("form", { name: "Add a Chore" });
  await addForm.getByLabel("Chore").fill(title);
  await addForm.getByLabel("Points").fill("2");
  await addForm.getByRole("button", { name: "Add" }).click();
  await expect(addForm.getByRole("status")).toHaveText(`${title} was saved.`);

  await choreOn(parent).getByRole("button", { name: "Edit" }).click();
  const form = parent.getByRole("form", { name: /^Change / });
  await form.getByLabel("Chore").fill(`Water every plant ${stamp}`);

  await other.goto("/chores");
  await choreOn(other).getByRole("button", { name: "Edit" }).click();
  const otherForm = other.getByRole("form", { name: /^Change / });
  await otherForm.getByLabel("Points").fill("4");
  await otherForm.getByRole("button", { name: "Save" }).click();
  await expect(choreOn(other)).toContainText("4 Points");

  // The first browser says so, keeps what was typed, and saves over nothing.
  const notice = form.getByRole("alert");
  await expect(notice).toContainText("This Chore was changed while you were editing it. Your changes are not saved.");
  await expect(form.getByRole("group", { name: "The Chore as it is now" })).toContainText("4 Points");
  await expect(form.getByLabel("Chore", { exact: true })).toHaveValue(`Water every plant ${stamp}`);
  await expectPhoneLayout(parent);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(notice).toBeVisible();
  await expect(choreOn(other)).toContainText(title);

  await form.getByRole("button", { name: "Load the current version" }).click();
  await expect(notice).toHaveCount(0);
  await expect(form.getByText("This is the current version. Make your changes again, then save.")).toBeFocused();
  await expect(form.getByLabel("Points")).toHaveValue("4");
  await form.getByLabel("Chore").fill(`Water every plant ${stamp}`);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(choreOn(other)).toContainText(`Water every plant ${stamp}`);
  await expect(choreOn(other)).toContainText("4 Points");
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
