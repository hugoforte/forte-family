import type { Page } from "@playwright/test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { demoPdf } from "../convex/seedFiles";
import { signInAs } from "./auth";
import { expect, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";

// The test Parent and the test Child at once, each in a browser of their own,
// for what one does and the other sees. Previews keep their data between
// runs, so each run names its own Chores. The tests change the same Child's
// Points and check exact amounts, so they run one after the other.
test.describe.configure({ mode: "serial" });

async function pointsOf(page: Page): Promise<number> {
  const text = await page.getByText(/^You have/).textContent();
  return Number(/(\d+) Points?/.exec(text ?? "")?.[1]);
}

test("a Child marks a Chore done, a Parent confirms it, and the Child earns its Points", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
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
  const pending = cleanUps;
  cleanUps = [];
  for (const cleanUp of pending) await cleanUp();
});

test("a Child buys a Reward with Points they earned, and a Parent gives it", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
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

test("a Chore changed in another browser is not overwritten, and its form loads the current version", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const other = await signedIn("parent");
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

test("a Child's new Chore waits as a Proposal for a Parent", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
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
  // What it says and the buttons that decide it stand together, also when the
  // words take the fewest lines.
  await parent.setViewportSize({ width: 1280, height: 800 });
  const text = (await proposal.getByRole("paragraph").last().boundingBox())!;
  const decide = (await proposal.getByRole("button", { name: "Decline" }).boundingBox())!;
  expect(decide.y - (text.y + text.height)).toBeLessThanOrEqual(16);
  await proposal.getByRole("button", { name: "Decline" }).click();
  await expect(proposal).toHaveCount(0);
});

test("the address of an Event on the Parents' calendar opens nothing for a Child", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  await parent.goto("/calendar");
  await parent.getByRole("link", { name: "Next week" }).click();
  await parent.getByRole("link", { name: /^Budget evening/ }).click();
  await expect(parent.getByRole("heading", { level: 1, name: "Budget evening" })).toBeVisible();

  const child = await signedIn("child");
  await child.goto(new URL(parent.url()).pathname);
  await expect(child.getByRole("alert")).toHaveText("There is no such Event, or you may not open it");
  await expect(child.getByText("Budget evening")).toHaveCount(0);
});

test("an Event that a Parent adds is in the week at once, once, a Child sees it and only asks, and the Parent changes, deletes and brings it back", async ({ signedIn }) => {
  test.slow();
  const parent = await signedIn("parent");
  const title = `Dentist ${Date.now()}`;
  await parent.goto("/calendar");
  await parent.getByRole("link", { name: "Next week" }).click();
  await expect(parent).toHaveURL(/\?week=/);
  const address = parent.url();
  await parent.getByRole("link", { name: "Add an Event" }).click();
  const form = parent.getByRole("form", { name: "Add an Event" });
  await form.getByLabel("What").fill(title);
  await form.getByLabel("Place").fill("12 Example Street");
  await form.getByLabel("Note").fill("Bring the card.");
  await expect(form.getByLabel("Calendar")).toHaveAccessibleDescription("Seen by everyone");
  await form.getByLabel("Sam Example").check();
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(parent.getByText("The Event was added.")).toBeVisible();
  await expect(parent).toHaveURL(address);
  const added = parent.getByRole("listitem").getByRole("link", { name: new RegExp(`^${title} `) });
  await expect(added).toHaveCount(1);
  await expect(added).toHaveAccessibleName(/· Sam Calendar: Family$/);
  await expectPhoneLayout(parent);
  // A step back goes to the week, not to a form that would add it again.
  await parent.goBack();
  await expect(parent.getByRole("form", { name: "Add an Event" })).toHaveCount(0);
  await parent.goto(address);
  await expect(added).toHaveCount(1);

  const child = await signedIn("child");
  await child.goto(address);
  await child.getByRole("link", { name: new RegExp(`^${title} `) }).click();
  await expect(child.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(child.getByText("Bring the card.")).toBeVisible();
  // The Child changes none that a Parent added without asking, by its page or by the
  // address, nor sees what the app changed.
  await parent.goto(address);
  await added.click();
  await parent.getByRole("link", { name: "Change", exact: true }).click();
  const change = parent.getByRole("form", { name: "Change an Event" });
  await expect(change.getByLabel("What")).toHaveValue(title);
  const formPath = new URL(parent.url()).pathname;
  const eventPath = formPath.replace("/edit", "");
  await child.goto(eventPath);
  await expect(child.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(child.getByText("To change or delete this Event, you ask a Parent.")).toBeVisible();
  await expect(child.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
  await child.goto(formPath);
  await expect(child.getByRole("button", { name: "Ask a Parent" })).toBeVisible();
  await expect(child.getByRole("button", { name: "Save" })).toHaveCount(0);
  await child.goto("/calendar/changes");
  await expect(child.getByRole("alert")).toHaveText("Only a Parent sees what the app changed");

  // What the Parent changes is there for the Child, who has the page open.
  await child.goto(eventPath);
  await expect(child.getByText("12 Example Street")).toBeVisible();
  await change.getByLabel("Place").fill("14 Example Street");
  await expectPhoneLayout(parent);
  await change.getByRole("button", { name: "Save" }).click();
  await expect(parent.getByText("The Event was changed.")).toBeVisible();
  await expect(parent).toHaveURL(address);
  await expect(child.getByText("14 Example Street")).toBeVisible();

  const asked: string[] = [];
  parent.on("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.accept();
  });
  await added.click();
  await parent.getByRole("button", { name: "Delete" }).click();
  await expect(parent.getByText("The Event was deleted.")).toBeVisible();
  await expect(parent).toHaveURL(address);
  await expect(added).toHaveCount(0);
  await expect(child.getByRole("alert")).toHaveText("There is no such Event, or you may not open it");

  // And back, with what was changed in it.
  await parent.getByRole("link", { name: "What the app changed" }).click();
  const changes = parent.getByRole("list", { name: "Changes, the newest first" }).getByRole("listitem").filter({ hasText: title });
  await expect(changes).toHaveCount(3);
  await expect(changes.nth(1)).toContainText(/Before:\s+12 Example Street\s+After:\s+14 Example Street/);
  await expectPhoneLayout(parent);
  await changes.first().getByRole("button", { name: /^Take it back/ }).click();
  await expect(changes).toHaveCount(4);
  await expect(changes.nth(1)).toContainText("Taken back.");
  await child.goto(address);
  await child.getByRole("link", { name: new RegExp(`^${title} `) }).click();
  await expect(child.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(child.getByText("14 Example Street")).toBeVisible();
  expect(asked).toEqual([expect.stringMatching(/^Delete this Event from “Family”\?/), "Bring the Event back to the calendar?"]);
});

test("a Child adds and deletes an Event of their own at once, and one for everyone that repeats is there only after a Parent's yes, until the Parent takes all of it back", async ({ signedIn }) => {
  test.slow();
  const child = await signedIn("child");
  child.on("dialog", (dialog) => void dialog.accept());
  const title = `Chess club ${Date.now()}`;
  await child.goto("/calendar");
  await child.getByRole("link", { name: "Next week" }).click();
  await expect(child).toHaveURL(/\?week=/);
  const address = child.url();
  const inWeek = (page: Page, name: string) => page.getByRole("listitem").getByRole("link", { name: new RegExp(`^${name} `) });
  await child.getByRole("link", { name: "Add an Event" }).click();
  const form = child.getByRole("form", { name: "Add an Event" });
  await expect(form.getByLabel("Sam Example")).toBeChecked();
  await expect(form.getByText("This is for you alone, so no Parent has to say yes.")).toBeVisible();
  await form.getByLabel("What").fill(title);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(child.getByText("The Event was added.")).toBeVisible();
  await inWeek(child, title).click();
  await child.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(child.getByText("The Event was deleted.")).toBeVisible();
  await expect(inWeek(child, title)).toHaveCount(0);

  const everyones = `Picnic ${Date.now()}`;
  await child.getByRole("link", { name: "Add an Event" }).click();
  await form.getByLabel("What").fill(everyones);
  await form.getByLabel("Sam Example").uncheck();
  await expect(form.getByText("A Parent has to say yes to this first.")).toBeVisible();
  await form.getByLabel("Repeats").selectOption("Every week");
  await form.getByLabel("It ends").selectOption("After…");
  await form.getByLabel("Times").fill("3");
  await expect(form.getByText(/^Every \w+day until .+, 3 times\.$/)).toBeVisible();
  await expectPhoneLayout(child);
  await form.getByRole("button", { name: "Ask a Parent" }).click();
  await expect(child).toHaveURL(/\/calendar\/asked$/);
  await expect(child.getByText("You asked a Parent. Their answer shows here.")).toBeVisible();
  const asked = child.getByRole("list", { name: "What you asked for, the newest first" }).getByRole("listitem").filter({ hasText: everyones });
  await expect(asked).toContainText("It waits for a Parent.");
  await expectPhoneLayout(child);

  // The Parent reads what it is about before the yes, and Activity never has its title.
  const parent = await signedIn("parent");
  await parent.goto(address);
  await expect(parent.getByRole("list", { name: /^The week, / })).toBeVisible();
  await expect(inWeek(parent, everyones)).toHaveCount(0);
  await parent.goto("/proposals");
  // The oldest first: an earlier run of this test may have left one.
  const waiting = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: "Add an Event that repeats for the whole Family" }).last();
  await waiting.getByRole("button", { name: "See the Event" }).click();
  await expect(waiting).toContainText(everyones);
  await expect(waiting).toContainText(/Every \w+day until .+, 3 times/);
  await expectPhoneLayout(parent);
  await waiting.getByRole("button", { name: "Approve" }).click();
  await expect(parent.getByText("Add an Event that repeats for the whole Family: Done.")).toBeVisible();
  await expect(asked).toContainText("Pat Example said yes. The Event is on the calendar.");
  await parent.goto(address);
  await expect(inWeek(parent, everyones)).toHaveCount(1);
  await parent.getByRole("link", { name: "Next week" }).click();
  await expect(parent).not.toHaveURL(address);
  const second = parent.url();
  await expect(inWeek(parent, everyones)).toHaveCount(1);
  await parent.goto("/activity");
  await expect(parent.getByRole("list", { name: "Activity" }).getByText("Add an Event that repeats for the whole Family").first()).toBeVisible();
  await expect(parent.getByText(everyones)).toHaveCount(0);

  // All of it goes again with one tap.
  const questions: string[] = [];
  parent.on("dialog", (dialog) => {
    questions.push(dialog.message());
    void dialog.accept();
  });
  await parent.goto("/calendar/changes");
  const changes = parent.getByRole("list", { name: "Changes, the newest first" }).getByRole("listitem").filter({ hasText: everyones });
  await changes.first().getByRole("button", { name: /^Take it back/ }).click();
  await expect(changes).toHaveCount(2);
  await expect(changes.nth(1)).toContainText("Taken back.");
  await expectPhoneLayout(parent);
  expect(questions).toEqual(["Delete all 3 Events that were added, the past ones too? They cannot be brought back here."]);
  for (const week of [address, second]) {
    await parent.goto(week);
    await expect(parent.getByRole("list", { name: /^The week, / })).toBeVisible();
    await expect(inWeek(parent, everyones)).toHaveCount(0);
  }
});

test("a sign-out asks about a mark of a Dose on its way, and the next Member on the device sees nothing of it", async ({ page }) => {
  const { held } = await holdHealthChanges(page);
  // Playwright presses "Leave" when the browser asks before a page goes.
  let asked = 0;
  page.on("dialog", (dialog) => (asked++, dialog.accept()));

  // Sessions of their own, because this one ends.
  await signInAs(page, TEST_ACCOUNTS.parent.email);
  await page.goto("/health/medications");
  const drops = page.getByRole("button", { name: /^Mark as taken: Example drops/ });
  // A tap does not count while the list has just moved.
  await expect(async () => {
    await drops.click({ timeout: 1000 });
    await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText(/^A change to a Dose is not saved\./)).toBeVisible();
  await expect(drops).toBeHidden();
  await expectPhoneLayout(page);

  asked = 0;
  const ended = page.waitForResponse((res) => new URL(res.url()).pathname === "/user_management/sessions/logout");
  await page.getByRole("button", { name: "Sign out and lose it" }).click();
  await ended;
  expect(asked).toBe(0);

  // The browser may still be on its way back from WorkOS.
  await expect(async () => {
    await page.goto("/health/medications");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await signInAs(page, TEST_ACCOUNTS.child.email);
  await page.goto("/health/medications");
  await expect(page.getByText("Example syrup").first()).toBeVisible();
  await expect(page.getByText("Example drops")).toHaveCount(0);
  expect(held).toHaveLength(1);
});

test("a mark of a Dose is still on its way after the Parent left the page and came back, and is made once", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const { held, hold, letThrough } = await holdHealthChanges(parent);
  letThrough();
  const name = `Example ${Date.now()}`;
  const said = (what: string) => parent.getByRole("status").filter({ hasText: what });
  await parent.goto("/health/medications");
  await parent.getByRole("button", { name: "Add a Medication" }).click();
  const add = parent.getByRole("form", { name: "Add a Medication" });
  await add.getByLabel("Name").fill(name);
  await add.getByLabel("As needed").check();
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said("Medication added.")).toBeVisible();
  cleanUps.push(async () => {
    letThrough();
    parent.removeAllListeners("dialog");
    parent.on("dialog", (dialog) => void dialog.accept());
    await parent.goto("/health/medications");
    await parent.getByRole("button", { name: `Edit ${name}` }).click();
    await parent.getByRole("form", { name: "Edit a Medication" }).getByRole("button", { name: "Stop this Medication" }).click();
    await expect(said("Medication stopped.")).toBeVisible();
    await parent.getByRole("button", { name: `Delete ${name}` }).click();
    await expect(said("Medication deleted.")).toBeVisible();
  });

  const row = parent.getByRole("list", { name: "As needed" }).getByRole("listitem").filter({ hasText: name });
  const saving = row.getByRole("button", { name: "Saving…" });
  // Leaves the page while the change is on its way, and comes back.
  async function leaveAndComeBack() {
    await parent.getByRole("link", { name: "Chores", exact: true }).first().click();
    await expect(parent.getByRole("heading", { level: 1, name: "Chores" })).toBeVisible();
    await parent.goBack();
    await expect(saving.first()).toBeVisible();
    // A tap on it is not one more change. Playwright takes it for one that is off.
    await saving.first().click({ force: true });
    await expect(row.getByRole("alert")).toHaveCount(0);
  }

  hold();
  await expect(async () => {
    await row.getByRole("button", { name: /^Mark as taken/ }).click({ timeout: 1000 });
    await expect(saving).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await leaveAndComeBack();
  await expect(row).toContainText("None marked yet");
  expect(held).toEqual(["health:markDose"]);
  letThrough();
  await expect(row).toContainText(/Last one at .* by you/);
  await expect(saving).toHaveCount(0);
  await expect(row).not.toContainText("Before that");

  // And the same for taking it back.
  hold();
  await expect(async () => {
    await row.getByRole("button", { name: /^Undo/ }).click({ timeout: 1000 });
    await expect(saving.first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await leaveAndComeBack();
  await expect(row.getByRole("button", { name: /^(Undo|Mark as taken)/ })).toHaveCount(0);
  expect(held).toEqual(["health:takeBackDose"]);
  letThrough();
  await expect(row).toContainText("None marked yet");
  await expect(row.getByRole("button", { name: /^Mark as taken/ })).toBeVisible();
});

test("a Child's report and then its values wait for a Parent, who sees the file first, and are gone for both once deleted", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const asked: string[] = [];
  parent.on("dialog", (dialog) => {
    asked.push(dialog.message());
    void dialog.accept();
  });
  // Each run has a file of its own: the same one is refused a second time.
  const title = `Made-up test ${Date.now()}`;
  const pages = [["EXAMPLE LAB (MADE UP)", title], ["The second page"]];
  const openRow = (page: Page) => page.getByRole("button", { name: `Open ${title}` }).click();

  await child.goto("/health/reports");
  await child.getByRole("button", { name: "Add a report" }).click();
  // Its name says that it is a photo, and its content that it is a PDF.
  await child.getByLabel("The file").setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from(demoPdf(pages)) });
  await expect(child.getByRole("region", { name: "The file you chose, page 1 of 2" })).toContainText(title);
  await child.getByLabel("Its date").fill("2026-01-15");
  await child.getByLabel("Title").fill(title);
  await expectPhoneLayout(child);
  await child.getByRole("button", { name: "Send to a Parent" }).click();
  await expect(child.getByText("Sent to a Parent as a Proposal.")).toBeVisible();
  await expect(child.getByRole("list", { name: "Asked for" }).getByText(title)).toBeVisible();

  // The Proposal names no report, so the newest one is this run's.
  await parent.goto("/proposals");
  const proposal = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: "Add a Health Document for Sam Example" }).first();
  await proposal.getByRole("button", { name: "See the record" }).click();
  const decided = parent.getByRole("listitem").filter({ hasText: title });
  await expect(decided.getByRole("region", { name: "The file, page 1 of 2" })).toContainText(title);
  await expectPhoneLayout(parent);
  await decided.getByRole("button", { name: "Approve" }).click();
  await expect(decided).toHaveCount(0);

  await expect(child.getByRole("list", { name: "Reports" }).getByText(title)).toBeVisible();
  await openRow(child);
  await child.getByRole("button", { name: "Next page" }).click();
  await expect(child.getByRole("region", { name: `The file of ${title}, page 2 of 2` })).toContainText("The second page");
  const drawn = await child.locator("canvas[role=img]").evaluate((canvas: HTMLCanvasElement) => canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some((byte) => byte < 100));
  expect(drawn).toBe(true);
  await expectPhoneLayout(child);

  // Its values, with the keyboard alone: the unit of the first is filled in for
  // the second, and a point in the wrong place is asked about.
  await child.getByRole("button", { name: "Type in the values" }).click();
  await expect(child.getByLabel("What was measured")).toBeFocused();
  const type = async (...fields: string[]) => {
    for (const field of fields) {
      await child.keyboard.type(field);
      await child.keyboard.press("Enter");
    }
  };
  await type("LDL cholesterol", "98,5", "mg/dL", "under 130", "HDL cholesterol", "520", "", "");
  await expect(child.getByRole("alert")).toContainText("520 mg/dL is hardly possible for HDL cholesterol.");
  await child.getByLabel("Result").fill("52");
  await type("", "", "", "CRP", "<5", "mg/L", "");
  await expect(child.getByRole("list", { name: "The list: 3 values" }).getByRole("listitem")).toHaveCount(3);
  await expectPhoneLayout(child);
  await child.getByRole("button", { name: "The file", exact: true }).click();
  await expect(child.locator("canvas[role=img]")).toBeVisible();
  await expect(child.getByLabel("Result")).toBeHidden();
  await child.getByRole("button", { name: "The values", exact: true }).click();
  await child.getByRole("button", { name: "Send 3 values to a Parent" }).click();
  await expect(child.getByText("Sent to a Parent as a Proposal.")).toBeVisible();

  const values = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: "Add the values of a Health Document for Sam Example" }).first();
  await values.getByRole("button", { name: "See the record" }).click();
  await expect(parent.getByRole("list", { name: "3 values to add" })).toContainText("LDL cholesterol 98.5 mg/dL");
  await expect(parent.getByRole("region", { name: "The file, page 1 of 2" })).toContainText(title);
  await expectPhoneLayout(parent);
  await parent.getByRole("button", { name: "Approve" }).first().click();
  await expect(parent.getByRole("list", { name: "3 values to add" })).toHaveCount(0);
  await expect(child.getByRole("list", { name: "Values" }).getByRole("listitem")).toHaveText([/^LDL cholesterol 98\.5 mg\/dL.*under 130$/, "HDL cholesterol 52 mg/dL", "CRP <5 mg/L"]);

  // It is in the page's memory alone.
  const left = await child.evaluate(async () => JSON.stringify([document.title, location.href, history.state, { ...localStorage }, { ...sessionStorage }, await caches.keys()]));
  expect(left).not.toContain(title);
  expect(left).not.toMatch(/cholesterol|98[.,]5/);

  await parent.goto("/health/reports");
  await parent.getByRole("button", { name: "Sam", exact: true }).click();
  await openRow(parent);
  // Until the page knows them, its question cannot say how many they are.
  await expect(parent.getByRole("list", { name: "Values" }).getByRole("listitem")).toHaveCount(3);
  await parent.getByRole("button", { name: "Delete" }).click();
  await expect(parent.getByText("Report deleted, and its file with it.")).toBeVisible();
  expect(asked).toEqual([expect.stringMatching(/^Delete this report, its file and its 3 values\?/)]);
  await expect(parent.getByText("LDL cholesterol 98.5")).toHaveCount(0);
  await expect(child.getByText("This report is gone.")).toBeVisible();
  await expect(child.locator("canvas")).toHaveCount(0);
});

test("a Child takes back a report that waits, and the Parent is asked nothing", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  child.on("dialog", (dialog) => dialog.accept());
  const title = `Made-up slip ${Date.now()}`;
  const asks = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: "Add a Health Document for Sam Example" });
  await parent.goto("/proposals");
  await expect(parent.getByRole("heading", { name: "Waiting for a Parent" })).toBeVisible();
  const before = await asks.count();

  await child.goto("/health/reports");
  await child.getByRole("button", { name: "Add a report" }).click();
  await child.getByLabel("The file").setInputFiles({ name: "slip.pdf", mimeType: "application/pdf", buffer: Buffer.from(demoPdf([["EXAMPLE LAB (MADE UP)", title]])) });
  await child.getByLabel("Its date").fill("2026-01-16");
  await child.getByLabel("Title").fill(title);
  await child.getByRole("button", { name: "Send to a Parent" }).click();
  await expect(asks).toHaveCount(before + 1);

  await child.getByRole("button", { name: `Open ${title}` }).click();
  await child.getByRole("button", { name: "Take it back" }).click();
  await expect(child.getByText("Report taken back, and its file deleted.")).toBeVisible();
  await expect(child.getByText(title)).toHaveCount(0);
  await expect(asks).toHaveCount(before);
});

test("a doctor's summary is printed without the page around it, and is forgotten with the page", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  await parent.goto("/health");
  await parent.getByRole("link", { name: "Doctor's summary" }).click();
  const questions = parent.getByLabel("Questions for the doctor");
  await questions.fill("Is this made up?");
  // The sheets are there twice, on the page and for the printer: one is hidden.
  const first = parent.getByRole("region", { name: /^Page 1 of [1-3]$/ });
  await expect(first).toContainText("Nobody checked it.");
  await expect(first).toContainText("Example drops");
  await expectPhoneLayout(parent);

  await parent.emulateMedia({ media: "print" });
  await expect(parent.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
  await expect(first).toBeVisible();
  await expect(parent.getByRole("region", { name: /^Page \d of/ }).filter({ hasText: "Is this made up?" })).toHaveCount(1);
  expect(await parent.title()).toBe("ForteFamily");
  await parent.emulateMedia({ media: "screen" });

  await parent.getByRole("link", { name: "Back to Health" }).click();
  await parent.getByRole("link", { name: "Doctor's summary" }).click();
  await expect(questions).toHaveValue("");
});

test("a photo is kept without the place and the time it was taken, and a file that is neither is refused", async ({ signedIn }) => {
  const page = await signedIn("parent");
  page.on("dialog", (dialog) => dialog.accept());
  const title = `Made-up photo ${Date.now()}`;
  await page.goto("/health/reports");
  await page.getByRole("button", { name: "Add a report" }).click();
  await page.getByLabel("The file").setInputFiles({ name: "report.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>document.title = 'ran'</script></html>") });
  await expect(page.getByText("This is neither a PDF nor a photo. Choose a PDF, a JPEG or a PNG.")).toBeVisible();

  const drawn = await page.evaluate((words) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 3000, height: 4000 });
    const pen = canvas.getContext("2d")!;
    pen.fillStyle = "white";
    pen.fillRect(0, 0, 3000, 4000);
    pen.fillStyle = "black";
    pen.font = "120px sans-serif";
    pen.fillText(words, 100, 300);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }, title);
  // What a camera writes after the first two bytes, in short.
  const jpeg = Buffer.from(drawn, "base64");
  const note = Buffer.from("Exif\0\0GPS 41.8781 N 87.6298 W 2026:01:15");
  const photo = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, note.length + 2]), note, jpeg.subarray(2)]);
  await page.getByLabel("The file").setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: photo });
  await expect(page.getByText("This is how it is kept. Look whether you can read all of it.")).toBeVisible();
  await page.getByLabel("Its date").fill("2026-01-15");
  await page.getByLabel("Title").fill(title);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Report added.")).toBeVisible();

  await page.getByRole("button", { name: `Open ${title}` }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save a copy on this device" }).click();
  expect((await download).suggestedFilename()).toBe("report.jpg");
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
  const copy = Buffer.concat(chunks);
  expect([...copy.subarray(0, 2)]).toEqual([0xff, 0xd8]);
  expect(copy.toString("latin1")).not.toMatch(/Exif|GPS|41\.8781|2026:01:15/);

  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Report deleted, and its file with it.")).toBeVisible();
});

test("a Parent shares one Visit with a Child, who takes it off their list, and stops while the Child looks at it", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  for (const page of [parent, child]) page.on("dialog", (dialog) => void dialog.accept());
  const who = `Dr. Example ${Date.now()}`;
  await addVisit(parent, who);
  await parent.goto("/health/visits");
  await parent.getByRole("link", { name: new RegExp(`^Share Dentist, ${who}`) }).click();
  await expect(parent.getByRole("list", { name: "What they will see" })).toContainText(who);
  await expect(parent.getByText("Made up.")).toHaveCount(0);
  await expectPhoneLayout(parent);
  await parent.getByRole("checkbox", { name: /^Sam Example/ }).check();

  // Nothing before the tap.
  await child.goto("/health/sharing");
  await expect(child.getByRole("heading", { name: "Shared with you" })).toBeVisible();
  await expect(child.getByText(who)).toHaveCount(0);
  await parent.getByRole("button", { name: "Share", exact: true }).click();
  await expect(parent.getByText("Shared with Sam Example.")).toBeVisible();
  const theirs = child.getByRole("list", { name: "Shared with you" }).getByRole("listitem").filter({ hasText: who });
  await expect(theirs).toContainText("Pat Example shares this with you");
  await expect(theirs.getByRole("button")).toHaveText(["Take off my list"]);
  await expectPhoneLayout(child);
  await expectPhoneLayout(parent);

  await theirs.getByRole("button").click();
  await expect(child.getByText(/^Off your list: /)).toBeVisible();
  await expect(theirs).toHaveCount(0);
  const mine = parent.getByRole("listitem").filter({ hasText: who });
  await expect(mine).toContainText("Sam Example does not have this on their list any more.");
  await expectPhoneLayout(parent);
  await mine.getByRole("link", { name: /^Share .* again$/ }).click();
  await parent.getByRole("checkbox", { name: /^Sam Example/ }).check();
  await parent.getByRole("button", { name: "Share", exact: true }).click();
  await expect(theirs).toBeVisible();

  await parent.getByRole("button", { name: new RegExp(`^Stop sharing .*${who}.* with Sam Example$`) }).click();
  await expect(parent.getByText("No longer shared with Sam Example.")).toBeVisible();
  await expect(theirs).toHaveCount(0);
});

test("a Child asks to share a Visit with the other Child, takes that back and asks again, and a Parent sees what opens to whom", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const who = `Dr. Example ${Date.now()}`;
  await addVisit(parent, who, "Sam");
  child.on("dialog", (dialog) => void dialog.accept());
  const asked = child.getByRole("list", { name: "Asked for" }).getByRole("listitem").filter({ hasText: who });
  async function ask() {
    await child.goto("/health/visits");
    await child.getByRole("link", { name: new RegExp(`^Share Dentist, ${who}`) }).click();
    // The Parents see it anyway.
    await expect(child.getByRole("checkbox")).toHaveCount(1);
    await child.getByRole("checkbox", { name: /^Robin Example/ }).check();
    await expectPhoneLayout(child);
    await child.getByRole("button", { name: "Send to a Parent" }).click();
    await expect(child.getByText("Sent to a Parent as a Proposal.")).toBeVisible();
    await expect(asked).toBeVisible();
  }
  await ask();
  await expectPhoneLayout(child);
  await asked.getByRole("button", { name: /^Take .*back/ }).click();
  await expect(asked).toHaveCount(0);
  await ask();

  await parent.goto("/proposals");
  const waiting = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem");
  // The newest is the last. One that a run which broke off left here can be before it.
  await waiting.filter({ hasText: "Share a part of Sam Example's Health" }).last().getByRole("button", { name: "See the record" }).click();
  const theirs = waiting.filter({ hasText: who });
  await expect(theirs).toContainText("Robin Example");
  await expectPhoneLayout(parent);
  await theirs.getByRole("button", { name: "Approve" }).click();
  await expect(theirs).toHaveCount(0);

  // The Child stops it without asking.
  await child.getByRole("button", { name: new RegExp(`^Stop sharing .*${who}.* with Robin Example$`) }).click();
  await expect(child.getByText("No longer shared with Robin Example.")).toBeVisible();
});

// Keeps each change of Health on its way, from now on, until `letThrough`.
// `held` has the names of those kept since the last `hold`.
async function holdHealthChanges(page: Page): Promise<{ held: string[]; hold: () => void; letThrough: () => void }> {
  const held: string[] = [];
  let sends: (() => void)[] = [];
  let isHolding = true;
  await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
    const backend = socket.connectToServer();
    socket.onMessage((message) => {
      const { type, udfPath } = JSON.parse(String(message)) as { type: string; udfPath?: string };
      if (isHolding && type === "Mutation" && udfPath?.startsWith("health")) {
        held.push(udfPath);
        sends.push(() => backend.send(message));
      } else backend.send(message);
    });
  });
  return {
    held,
    hold: () => {
      held.length = 0;
      isHolding = true;
    },
    letThrough: () => {
      isHolding = false;
      const waiting = sends;
      sends = [];
      for (const send of waiting) send();
    },
  };
}

// A made-up Visit of this run alone, which goes again, and its shares with it.
async function addVisit(parent: Page, who: string, whose?: string): Promise<void> {
  await parent.goto("/health/visits");
  await parent.getByRole("button", { name: "Add a Visit" }).click();
  const add = parent.getByRole("form", { name: "Add a Visit" });
  if (whose) await add.getByLabel("Whose").selectOption({ label: whose });
  await add.getByRole("combobox", { name: "What", exact: true }).selectOption({ label: "Dentist" });
  await add.getByLabel("With whom").fill(who);
  await add.getByLabel("When").fill(`${new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString().slice(0, 10)}T09:30`);
  await add.getByLabel("What came of it").fill("Made up.");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(parent.getByRole("status").filter({ hasText: /^Visit added/ })).toBeVisible();
  cleanUps.push(async () => {
    parent.removeAllListeners("dialog");
    parent.on("dialog", (dialog) => void dialog.accept());
    await parent.goto("/health/visits");
    if (whose) await parent.getByRole("group", { name: "Whose Health" }).getByRole("button", { name: whose }).click();
    await parent.getByRole("button", { name: new RegExp(`^Edit Dentist, ${who}`) }).click();
    await parent.getByRole("form", { name: "Edit a Visit" }).getByRole("button", { name: "Delete" }).click();
    await expect(parent.getByRole("status").filter({ hasText: /^Visit deleted/ })).toBeVisible();
  });
}
