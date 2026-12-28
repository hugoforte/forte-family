import type { Page } from "@playwright/test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { demoPdf } from "../convex/seedFiles";
import { signInAs } from "./auth";
import { chooseOnly, inDays, planRecipe, takeOffAndDelete } from "./meals";
import { expect, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";
import { tick } from "./tick";

// The test Parent and the test Child at once, each in a browser of their own,
// for what one does and the other sees. Previews keep their data between
// runs, so each run names its own Chores. The tests change the same Child's
// Points and check exact amounts, so they run one after the other.
test.describe.configure({ mode: "serial" });

async function pointsOf(page: Page): Promise<number> {
  const text = await page.getByText(/^You have/).textContent();
  return Number(/(\d+) Points?/.exec(text ?? "")?.[1]);
}

test("a Child marks a Chore done, a Parent confirms it, and the Child earns its Points", { tag: "@preview" }, async ({ signedIn }) => {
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
  await waiting.getByRole("button", { name: "Confirm" }).press("Enter");
  const earned = parent.getByRole("status").filter({ hasText: "earned" });
  await expect(earned).toHaveText("Sam Example earned 3 Points.");
  // The keyboard goes on from where the Chore stood.
  await expect(earned).toBeFocused();
  await expect(waiting).toHaveCount(0);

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
  // What came of a press on it stands in the list too, and names it.
  const rowOf = (page: Page, list: string) => page.getByRole("list", { name: list }).getByRole("listitem").filter({ hasText: reward, has: page.getByRole("button") });
  cleanUps.push(async () => {
    await parent.goto("/chores/rewards");
    // The lists have loaded once the form below them shows.
    await expect(parent.getByRole("form", { name: "Add a Reward" })).toBeVisible();
    const waiting = rowOf(parent, "Waiting for a Parent");
    if (await waiting.count()) await waiting.getByRole("button", { name: "Refund" }).click();
    await expect(waiting).toHaveCount(0);
    const left = rowOf(parent, "Rewards");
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
  const row = rowOf(child, "Rewards");
  await expect(row).toContainText("1 Point · SEK 0.50 Allowance");
  await row.getByRole("button", { name: "Buy" }).click();
  await expect(child.getByRole("status").filter({ hasText: "bought" })).toHaveText(`You bought ${reward}. A Parent gives it to you.`);
  await expect.poll(() => pointsOf(child)).toBe(before - 1);
  await expect(child.getByRole("list", { name: "Points history" }).getByText(`Bought ${reward}`)).toBeVisible();
  await expectPhoneLayout(child);

  await rowOf(parent, "Waiting for a Parent").getByRole("button", { name: "Give" }).press("Enter");
  const given = parent.getByRole("status").filter({ hasText: "was given" });
  await expect(given).toHaveText(`${reward} was given.`);
  await expect(given).toBeFocused();
  await expectPhoneLayout(parent);
  await expect(child.getByRole("list", { name: "Given or refunded lately" }).getByText(reward)).toBeVisible();
});

test("a Chore changed in another browser is not overwritten, and its form loads the current version", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const other = await signedIn("parent");
  const stamp = String(Date.now());
  const title = `Water the plants ${stamp}`;
  // The row, and not what came of a press on it, which names it too.
  const choreOn = (page: Page) => page.getByRole("list", { name: "To do" }).getByRole("listitem").filter({ hasText: stamp, has: page.getByRole("button") });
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
  await proposal.getByRole("button", { name: "Decline" }).press("Enter");
  await expect(proposal).toHaveCount(0);
  // The keyboard goes on from where the Proposal stood.
  await expect(parent.getByRole("status").filter({ hasText: "Declined." })).toBeFocused();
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

test("a Parent's Private Task gives a Child no sign of itself, also not by its address, and is there once it is shown to everyone", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const title = `Order the telescope ${Date.now()}`;
  await parent.goto("/tasks");
  await addTask(parent, title, { "Who sees it": "Only me", For: "Me" });
  await parent.getByRole("link", { name: new RegExp(`^${title}`) }).click();
  await expect(parent.getByRole("heading", { level: 1, name: title })).toBeVisible();
  const address = new URL(parent.url()).pathname;

  await child.goto("/tasks");
  await child.getByRole("button", { name: "Everyone's" }).click();
  await expect(child.getByRole("link", { name: /^Fix the bike light/ })).toBeVisible();
  await expect(child.getByText(title)).toHaveCount(0);
  // The same page for one that never was.
  const pages: string[] = [];
  for (const at of ["/tasks/task/nothing", address]) {
    await child.goto(at);
    await expect(child.getByRole("alert")).toBeVisible();
    pages.push(await child.getByRole("main").innerText());
  }
  expect(pages[1]).toBe(pages[0]);

  // Its page is still open, and is no longer refused.
  await parent.getByRole("button", { name: "Change" }).click();
  await parent.getByRole("form", { name: "Change a Task" }).getByLabel("Who sees it").selectOption({ label: "Everyone" });
  await parent.getByRole("button", { name: "Save" }).click();
  await expect(child.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(child.getByRole("button", { name: "Ask a Parent to mark it done" })).toBeVisible();
});

test("a Private Project gives a Child no sign of itself or its Tasks, until its Owner is asked and shows it to everyone", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const name = `Plan the reunion ${Date.now()}`;
  await parent.goto("/tasks/projects");
  await parent.getByRole("button", { name: "New Project" }).click();
  const made = parent.getByRole("form", { name: "New Project" });
  await made.getByLabel("Name").fill(name);
  await made.getByLabel("Who sees it").selectOption({ label: "Only me" });
  await made.getByRole("button", { name: "Add", exact: true }).click();
  await parent.getByRole("link", { name: new RegExp(`^${name}`) }).click();
  await expect(parent.getByRole("heading", { level: 1, name })).toBeVisible();
  const address = new URL(parent.url()).pathname;
  const asked: string[] = [];
  parent.on("dialog", (dialog) => (asked.push(dialog.message()), void dialog.accept()));
  cleanUps.push(async () => {
    await parent.goto(address);
    await parent.getByRole("button", { name: "Delete" }).click();
    await expect(parent.getByRole("status").filter({ hasText: `“${name}” was deleted.` })).toBeVisible();
  });
  const add = parent.getByRole("form", { name: "Add a Task" });
  await add.getByRole("textbox", { name: "Add a Task" }).fill("Rent the hall");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(parent.getByRole("list", { name: "To do" }).getByRole("link", { name: /^Rent the hall/ })).toBeVisible();

  await child.goto("/tasks/projects");
  await expect(child.getByRole("link", { name: /^Paint the shed/ })).toBeVisible();
  await expect(child.getByText(name)).toHaveCount(0);
  // The same page for one that never was.
  const pages: string[] = [];
  for (const at of ["/tasks/project/nothing", address]) {
    await child.goto(at);
    await expect(child.getByRole("alert")).toBeVisible();
    pages.push(await child.getByRole("main").innerText());
  }
  expect(pages[1]).toBe(pages[0]);

  await parent.getByRole("button", { name: "Change" }).click();
  await parent.getByRole("form", { name: "Change a Project" }).getByLabel("Who sees it").selectOption({ label: "Everyone" });
  await parent.getByRole("button", { name: "Save" }).click();
  // Its page is still open, and is no longer refused.
  await expect(child.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(child.getByRole("link", { name: /^Rent the hall/ })).toBeVisible();
  expect(asked).toEqual([expect.stringMatching(new RegExp(`Robin Example.* will see “${name}” and its 1 Task\\. Go on\\?$`))]);
});

// Everything that the backend sends to a page from here on, as text.
function heard(page: Page): string[] {
  const frames: string[] = [];
  page.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => void frames.push(String(payload))));
  return frames;
}
// Each thing with these words in what was sent.
const sentOf = (frames: string[], text: string, field: "text" | "title" | "name" = "text"): Record<string, unknown>[] => {
  const found: Record<string, unknown>[] = [];
  for (const frame of frames.filter((one) => one.includes(text))) {
    JSON.parse(frame, (_, value: unknown) => {
      if (typeof value === "object" && value !== null && (value as Record<string, unknown>)[field] === text) found.push(value as Record<string, unknown>);
      return value;
    });
  }
  return found;
};
const agendaRow = (page: Page, text: string, list = "On the agenda") => page.getByRole("list", { name: list }).getByRole("listitem").filter({ hasText: text });
async function putOnAgenda(page: Page, text: string, who: "for everyone" | "for the Parents first"): Promise<void> {
  await page.getByRole("textbox", { name: "What do you want to talk about?" }).fill(text);
  await page.getByRole("button", { name: `Add it ${who}` }).click();
  await expect(page.getByRole("textbox", { name: "What do you want to talk about?" })).toHaveValue("");
}

test("what is on the agenda for everyone has no name, also not in what is sent, and what is for the Parents is not sent to a Child", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const [toParent, toChild] = [heard(parent), heard(child)];
  const run = Date.now();
  const [open, hidden, last] = [`A dog for the house ${run}`, `The present for Robin ${run}`, `The garden ${run}`];
  for (const page of [parent, child]) {
    await page.goto("/meetings");
    await expect(page.getByRole("heading", { level: 2, name: "On the agenda" })).toBeVisible();
  }

  await putOnAgenda(child, open, "for everyone");
  await expect(agendaRow(parent, open)).toBeVisible();
  await expect(agendaRow(parent, open)).not.toContainText("Sam");
  const sent = sentOf(toParent, open);
  expect(sent.length).toBeGreaterThan(0);
  for (const item of sent) expect(Object.keys(item).sort()).toEqual(["isYours", "key", "may", "text", "version"]);

  // The Child hears of the last one, and never of the one before it.
  await putOnAgenda(parent, hidden, "for the Parents first");
  await putOnAgenda(parent, last, "for everyone");
  await expect(agendaRow(child, last)).toBeVisible();
  await child.getByRole("button", { name: "Show: Between you and the Parents" }).click();
  await expect(child.getByText("Only you and the Parents see what is here.")).toBeVisible();
  await expect(child.getByText(hidden)).toHaveCount(0);
  expect(toChild.filter((frame) => frame.includes(hidden))).toEqual([]);
  for (const item of sentOf(toChild, last)) expect(item).toEqual({ key: expect.any(String), text: last, isYours: false, may: [] });

  // A Parent wants to talk about it first: the Child reads that, and it comes back.
  await agendaRow(parent, open).getByRole("button", { name: "Options" }).click();
  await agendaRow(parent, open).getByRole("button", { name: "Take it out, to talk about it first" }).click();
  await expect(agendaRow(child, open, "The Parents first")).toContainText("A Parent wants to talk with you about it first");
  await expect(agendaRow(child, open)).toHaveCount(0);
  await expectPhoneLayout(child);
  await parent.getByRole("button", { name: "Put it back" }).click();
  await expect(agendaRow(child, open)).toBeVisible();

  // The Family talked about it.
  await agendaRow(child, open).getByRole("button", { name: /ptions$/ }).waitFor();
  if ((await agendaRow(child, open).getByRole("group", { name: "Options" }).count()) === 0) await agendaRow(child, open).getByRole("button", { name: "Options" }).click();
  await agendaRow(child, open).getByRole("button", { name: "We talked about it" }).click();
  await parent.getByRole("button", { name: "Show: Talked about" }).click();
  await expect(agendaRow(parent, open, "Talked about")).toBeVisible();

  await child.getByRole("button", { name: "Show: Talked about" }).click();
  await takeOffAgenda(child, open, "Talked about");
  await takeOffAgenda(parent, last);
  await parent.getByRole("button", { name: "Show: For the Parents first" }).click();
  await takeOffAgenda(parent, hidden, "The Parents first");
});

async function takeOffAgenda(page: Page, text: string, list?: string): Promise<void> {
  const row = agendaRow(page, text, list);
  await expect(row).toBeVisible();
  if ((await row.getByRole("group", { name: "Options" }).count()) === 0) await row.getByRole("button", { name: "Options" }).click();
  await row.getByRole("button", { name: "Take it off" }).click();
  await expect(row).toHaveCount(0);
}

test("what a Child changes on the agenda is not saved over a Parent who took it out meanwhile, and stays to read", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const text = `Longer weekends ${Date.now()}`;
  for (const page of [parent, child]) await page.goto("/meetings");
  await putOnAgenda(child, text, "for everyone");
  await agendaRow(child, text).getByRole("button", { name: "Options" }).click();
  await agendaRow(child, text).getByRole("button", { name: "Change it" }).click();
  const form = child.getByRole("form", { name: "Change what you wrote" });
  await form.getByRole("textbox").fill(`${text} in June`);

  await agendaRow(parent, text).getByRole("button", { name: "Options" }).click();
  await agendaRow(parent, text).getByRole("button", { name: "Take it out, to talk about it first" }).click();
  await expect(form.getByRole("alert")).toContainText("This cannot be changed any more");
  await expect(form.getByRole("textbox")).toHaveValue(`${text} in June`);
  await expect(form.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await expectPhoneLayout(child);
  await form.getByRole("button", { name: "Cancel" }).click();
  await child.getByRole("button", { name: "Show: Between you and the Parents" }).click();
  // It cannot be put back, so there is a question first.
  child.once("dialog", (dialog) => void dialog.accept());
  await takeOffAgenda(child, text, "The Parents first");
  await expect(child.getByRole("button", { name: "Put it back" })).toHaveCount(0);
});

// The Family has one Meeting at a time, so all of it is in this one test. Others put
// something on the agenda meanwhile: whoever leads leaves only what is of this test with
// "We talked about it".
test("a Family holds a Meeting on two phones: one leads, the other follows, both write, also without a line, a line becomes a Task, the agenda begins with it, and a Parent undoes the Meeting", async ({ signedIn }) => {
  test.slow();
  const [parent, child] = [await signedIn("parent"), await signedIn("child")];
  const [toParent, toChild] = [heard(parent), heard(child)];
  const run = Date.now();
  const [one, two, hidden] = [`Who walks the dog ${run}`, `The trip in June ${run}`, `Something about Robin ${run}`];
  const at = (page: Page) => page.locator(".meeting-item");
  const written = (page: Page, text: string) => page.getByRole("list", { name: "What we wrote down" }).getByRole("listitem").filter({ hasText: text });
  // The order is a random one, so a page may be there already, where its button does nothing.
  const go = async (page: Page, to: string) => {
    if ((await at(page).textContent()) !== to) await page.getByRole("list", { name: "The agenda" }).getByRole("button", { name: to }).click();
  };
  const write = async (page: Page, text: string, how = "Add it") => {
    await page.getByRole("textbox", { name: "Write it down" }).fill(text);
    await page.getByRole("button", { name: how, exact: true }).click();
  };

  // A run that broke off may have left a part of the week ahead off.
  await parent.goto("/meetings/parts");
  await parent.getByRole("checkbox", { name: "The next 7 days" }).setChecked(true);
  for (const page of [parent, child]) await page.goto("/meetings");
  await putOnAgenda(child, one, "for everyone");
  await putOnAgenda(parent, two, "for everyone");
  // A run before this one may have left a Meeting under way, or one that ended just now.
  const start = parent.getByRole("button", { name: /^(Start|Go on with) the Meeting$/ });
  const join = parent.getByRole("link", { name: "Go to the Meeting" });
  await start.or(join).click();
  const leads = parent.getByRole("group", { name: "Lead the Meeting" });
  const lead = parent.getByRole("button", { name: "I lead now" });
  await expect(leads.or(lead)).toBeVisible();
  if (await lead.isVisible()) await lead.click();
  await expect(leads).toBeVisible();
  await go(parent, one);
  await expect(at(parent)).toHaveText(one);

  // The other phone follows without a press.
  await child.getByRole("link", { name: "Go to the Meeting" }).click();
  await expect(at(child)).toHaveText(one);
  await expect(child.getByText("Pat Example leads")).toBeVisible();
  for (const page of [parent, child]) await expectPhoneLayout(page);

  // Both write at once, and nobody's name is with a line, also not in what is sent.
  const [fromParent, fromChild] = [`Every second day ${run}`, `Sam starts ${run}`];
  await Promise.all([write(parent, fromParent), write(child, fromChild, "Add it as a Decision")]);
  for (const page of [parent, child]) for (const text of [fromParent, fromChild]) await expect(written(page, text)).toHaveCount(1);
  await expect(written(child, fromChild)).toContainText("Decision");
  for (const [frames, text, fields] of [[toChild, fromParent, ["key", "kind", "text"]], [toParent, fromChild, ["key", "kind", "text", "version"]]] as const) {
    const sent = sentOf(frames, text);
    expect(sent.length).toBeGreaterThan(0);
    for (const line of sent) expect(Object.keys(line).sort()).toEqual(fields);
  }

  // Something for the Parents, during the Meeting: the Parent's phone on the table does not
  // even get it. It gets the line that is written after it.
  await child.getByRole("link", { name: "Back to Meetings" }).click();
  await putOnAgenda(child, hidden, "for the Parents first");
  await child.getByRole("link", { name: "Go to the Meeting" }).click();
  const after = `The leash is in the hall ${run}`;
  await write(child, after);
  await expect(written(parent, after)).toHaveCount(1);
  expect(toParent.filter((frame) => frame.includes(hidden))).toEqual([]);

  // A line becomes a Task in three presses, and the other phone shows for whom it is.
  await written(child, fromParent).getByRole("button", { name: "Make a Task" }).click();
  const makes = child.getByRole("form", { name: "Make a Task" });
  await makes.getByRole("button", { name: /^Sam( Example)?$/ }).click();
  await makes.getByRole("button", { name: "Tomorrow" }).click();
  await expectPhoneLayout(child);
  await makes.getByRole("button", { name: "Add the Task" }).click();
  await expect(child.getByText(/^It is a Task for Sam Example, by /)).toBeVisible();
  for (const page of [parent, child]) {
    await expect(written(page, fromParent)).toContainText("Task for Sam Example, by ");
    await expect(written(page, fromParent).getByRole("button", { name: "Make a Task" })).toHaveCount(0);
    await expectPhoneLayout(page);
  }

  // Without a line: what is written waits and says so, and is there once.
  const late = `On Sundays all together ${run}`;
  await child.context().setOffline(true);
  await write(child, late);
  await expect(written(child, late)).toContainText("Not sent yet");
  await expectPhoneLayout(child);
  await parent.getByRole("button", { name: "We talked about it" }).or(parent.getByRole("button", { name: "Next", exact: true })).click();
  await expect(at(parent)).not.toHaveText(one);
  await go(parent, two);
  await expect(at(parent)).toHaveText(two);
  await expect(at(child)).toHaveText(one);
  await child.context().setOffline(false);
  await expect(at(child)).toHaveText(two);
  await go(child, one);
  await expect(child.getByText("You are looking at something else.")).toBeVisible();
  await expect(written(child, late)).toHaveCount(1);
  await expect(at(parent)).toHaveText(two);

  // The week ahead: the Parent's phone shows what the Child's does, and nothing sent for it
  // says whose a Task is.
  await go(parent, "The week ahead");
  await child.getByRole("button", { name: "Back to where we are" }).click();
  const coming = (page: Page) => page.getByRole("list", { name: "The next 7 days" });
  for (const page of [parent, child]) {
    await expect(at(page)).toHaveText("The week ahead");
    await expect(coming(page).getByRole("listitem").filter({ hasText: fromParent })).toHaveText(`${fromParent}For tomorrow`);
    await expect(page.locator("[data-part]").filter({ hasText: "Is something missing?" })).toBeVisible();
    await expectPhoneLayout(page);
  }
  // Other tests change the Tasks and the list meanwhile. Of a day without a dinner the
  // Parent reads "Plan dinner" and the Child "Ask for a dinner".
  await expect(async () => {
    const [ofParent, ofChild] = await Promise.all([parent, child].map((page) => page.locator("[data-part]:not([data-part='meals'])").allInnerTexts()));
    expect(ofParent).toEqual(ofChild);
  }).toPass();
  for (const frames of [toParent, toChild]) expect(sentOf(frames, fromParent, "title").map((task) => Object.keys(task).sort().join())).toContain("dueDay,id,title");
  // What the Child asks for waits, and is not on the table. What the Parent plans is, on both
  // phones, and is sent to the Child's without who planned it.
  const [cake, noodles] = [`Cake for dinner ${run}`, `Noodles ${run}`];
  const free = parent.getByRole("link", { name: /^Plan dinner on / }).last();
  const day = (await free.getAttribute("aria-label"))!.replace("Plan dinner on ", "");
  const dinner = (page: Page) => page.getByRole("list", { name: "Meals" }).getByRole("listitem").filter({ hasText: day });
  const chooses = async (page: Page, words: string) => {
    await page.getByRole("textbox", { name: "A Recipe, or your own words" }).fill(words);
    await page.keyboard.press("Enter");
  };
  await child.getByRole("link", { name: `Ask for a dinner on ${day}` }).click();
  await chooses(child, cake);
  await expect(child.getByRole("status").filter({ hasText: `“${cake}” for dinner on ${day} waits for a Parent's yes` })).toBeVisible();
  await expect(at(child)).toHaveText("The week ahead");
  await free.click();
  await chooses(parent, noodles);
  await expect(parent.getByRole("status").filter({ hasText: `Dinner on ${day}: ${noodles}.` })).toBeVisible();
  for (const page of [parent, child]) {
    await expect(dinner(page)).toContainText(noodles);
    await expect(page.getByText(/^(Wish of|Planned by)/)).toHaveCount(0);
    await expectPhoneLayout(page);
  }
  await expect(parent.locator("main")).not.toContainText(cake);
  const sentMeals = sentOf(toChild, noodles, "name");
  expect(sentMeals.length).toBeGreaterThan(0);
  for (const meal of sentMeals) expect(Object.keys(meal).sort().join()).toBe("_id,day,hasRecipe,name,slot,version");
  await parent.getByRole("button", { name: "Undo" }).click();
  for (const page of [parent, child]) await expect(dinner(page)).not.toContainText(noodles);
  // The way through the Meal Plan and a day of it leads back too.
  await parent.getByRole("link", { name: "Open the Meal Plan" }).click();
  await parent.getByRole("link", { name: /^Plan dinner on / }).last().click();
  await parent.getByRole("link", { name: "Back to Meal Plan" }).click();
  await expect(parent.getByRole("heading", { level: 1, name: "Meal Plan" })).toBeVisible();
  await parent.getByRole("link", { name: "Back to Family Meeting" }).click();
  await expect(at(parent)).toHaveText("The week ahead");
  // Its links lead back to the Meeting.
  await child.getByRole("link", { name: "Go to the Shopping List" }).click();
  await expect(child.getByRole("heading", { level: 1, name: "Shopping List" })).toBeVisible();
  await child.getByRole("link", { name: "Back to Family Meeting" }).click();
  // A Parent turns a part off, and it goes from the other phone.
  await parent.goto("/meetings/parts");
  const part = parent.getByRole("checkbox", { name: "The next 7 days" });
  await part.setChecked(false);
  await expect(parent.getByText("Saved.")).toBeVisible();
  await expect(child.locator("[data-part]").filter({ hasText: "Is something missing?" })).toBeVisible();
  await expect(coming(child)).toHaveCount(0);
  await part.setChecked(true);
  await expect(coming(child)).toContainText(fromParent);
  // What the Child asked for is where a Parent decides it.
  await parent.goto("/proposals");
  const proposal = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: cake });
  await proposal.getByRole("button", { name: "Decline" }).click();
  await expect(proposal).toHaveCount(0);
  await parent.goto("/meetings/now");
  await go(parent, two);
  await expect(at(child)).toHaveText(two);

  // The Child takes the lead, and ends it.
  await child.getByRole("button", { name: "I lead now" }).click();
  await expect(parent.getByText("Sam Example leads")).toBeVisible();
  await expect(leads).toHaveCount(0);
  await go(child, "The end");
  for (const page of [parent, child]) await expect(page.getByRole("list", { name: "What we decided" })).toContainText(fromChild);
  await expect(parent.getByRole("list", { name: "Waits for the next Meeting" })).toContainText(two);
  // A Decision becomes a Task there too, which can be taken back.
  const decision = parent.getByRole("list", { name: "What we decided" }).getByRole("listitem").filter({ hasText: fromChild });
  await decision.getByRole("button", { name: "Make a Task" }).click();
  await parent.getByRole("form", { name: "Make a Task" }).getByRole("button", { name: "Add the Task" }).click();
  const whoDoesWhat = (page: Page) => page.getByRole("list", { name: "Who does what" });
  for (const page of [parent, child]) await expect(whoDoesWhat(page)).toContainText(fromChild);
  await parent.getByRole("button", { name: "Take it back" }).click();
  for (const page of [parent, child]) {
    await expect(whoDoesWhat(page)).not.toContainText(fromChild);
    await expect(whoDoesWhat(page)).toContainText(fromParent);
    await expectPhoneLayout(page);
  }
  await child.getByRole("button", { name: "End the Meeting" }).click();
  for (const page of [parent, child]) await expect(page.getByText("The Meeting is over.")).toBeVisible();

  // What the next one begins with: how each Task stands, and nobody's name with it.
  await child.goto("/meetings");
  const done = child.getByRole("list", { name: "Done", exact: true });
  await expect(child.getByRole("list", { name: "Still open" }).getByRole("listitem").filter({ hasText: fromParent })).not.toContainText("Sam");
  await expectPhoneLayout(child);
  await child.getByRole("list", { name: "Still open" }).getByRole("link", { name: fromParent }).click();
  await tick(child.getByRole("checkbox", { name: `Done: ${fromParent}` }));
  await expect(child.getByText("Done by Sam Example")).toBeVisible();
  await child.getByRole("link", { name: "Back to Meetings" }).click();
  await expect(done).toContainText(fromParent);
  // What says for whom a Task is does not say how it stands, on no phone.
  for (const frames of [toParent, toChild]) {
    const sent = sentOf(frames, fromParent, "title");
    expect(sent.filter((task) => "who" in task).length).toBeGreaterThan(0);
    expect(sent.filter((task) => "who" in task && "stands" in task)).toEqual([]);
  }
  expect(sentOf(toChild, fromParent, "title").filter((task) => "stands" in task).length).toBeGreaterThan(0);

  // What is kept of it, and a Parent who puts all of it back.
  await parent.getByRole("link", { name: "What we wrote down" }).click();
  await expect(parent.getByRole("list", { name: "What we decided" })).toContainText(fromChild);
  await parent.getByRole("button", { name: "Show: What we talked about" }).click();
  await expect(written(parent, late)).toHaveCount(1);
  await expect(parent.getByText(two)).toHaveCount(0);
  await expectPhoneLayout(parent);
  // No words of the first thing, and none of its Task: it goes too, on every phone, and the
  // question names it.
  let question = "";
  parent.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await parent.locator(".card").filter({ hasText: one }).getByRole("button", { name: "Keep no words, and delete its Tasks" }).click();
  await expect(parent.getByRole("heading", { name: "Something we talked about" })).toBeVisible();
  expect(question).toContain(`“${fromParent}”`);
  for (const text of [one, fromParent, late]) await expect(parent.getByText(text)).toHaveCount(0);
  await expect(parent.getByRole("list", { name: "What we decided" })).toContainText(fromChild);
  await expect(child.getByText(fromParent)).toHaveCount(0);
  // All that has words is on the agenda again.
  parent.once("dialog", (dialog) => void dialog.accept());
  await parent.getByRole("button", { name: "Put everything back on the agenda" }).click();
  await expect(parent.getByRole("status").filter({ hasText: "The Meeting is deleted" })).toBeVisible();
  await expect(parent.getByText(one)).toHaveCount(0);
  await takeOffAgenda(parent, two);
  await child.getByRole("button", { name: "Show: Between you and the Parents" }).click();
  await takeOffAgenda(child, hidden, "The Parents first");
});

// One of these at a time too, so all of it is in this test.
test("a Parent holds a Parents' Meeting about what a Child wrote, and the Child gets no sign of it", async ({ signedIn }) => {
  test.slow();
  const [parent, child] = [await signedIn("parent"), await signedIn("child")];
  const toChild = heard(child);
  const run = Date.now();
  const [item, line, task] = [`More time with friends ${run}`, `We ask what it is about ${run}`, `Call the school ${run}`];
  await child.goto("/meetings");
  await putOnAgenda(child, item, "for the Parents first");
  await child.getByRole("button", { name: "Show: Between you and the Parents" }).click();
  const wrote = agendaRow(child, item, "The Parents first");
  const before = await wrote.innerText();

  await parent.goto("/meetings");
  await parent.getByRole("button", { name: "Show: For the Parents first" }).click();
  await parent.getByRole("link", { name: "Parents' Meeting" }).click();
  // Closed until somebody opens it.
  await expect(parent.getByRole("heading", { level: 1, name: "Meetings", exact: true })).toBeVisible();
  await expect(parent.getByText(item)).toHaveCount(0);
  const open = () => parent.getByRole("button", { name: "Show it" }).click();
  await open();
  await expect(parent.getByRole("list", { name: "What waits for it" })).toContainText(item);
  await expectPhoneLayout(parent);

  // A run before this one may have left one under way, or one that ended just now.
  await parent
    .getByRole("button", { name: /^(Start|Go on with) the Meeting$/ })
    .or(parent.getByRole("link", { name: "Go to the Meeting" }))
    .click();
  const [leads, lead] = [parent.getByRole("group", { name: "Lead the Meeting" }), parent.getByRole("button", { name: "I lead now" })];
  await expect(leads.or(lead)).toBeVisible();
  if (await lead.isVisible()) await lead.click();
  await expect(leads).toBeVisible();
  const at = parent.locator(".meeting-item");
  if ((await at.textContent()) !== item) await parent.getByRole("list", { name: "The agenda" }).getByRole("button", { name: item }).click();
  await expect(at).toHaveText(item);
  await expect(parent.getByText(/^From Sam Example\. It stays under “For the Parents first”/)).toBeVisible();
  const written = parent.getByRole("list", { name: "What we wrote down" }).getByRole("listitem");
  for (const text of [line, task]) {
    await parent.getByRole("textbox", { name: "Write it down" }).fill(text);
    await parent.getByRole("button", { name: "Add it", exact: true }).click();
    await expect(written.filter({ hasText: text })).toHaveCount(1);
  }
  await written.filter({ hasText: task }).getByRole("button", { name: "Make a Task" }).click();
  const makes = parent.getByRole("form", { name: "Make a Task" });
  await expect(makes.getByText(/^Every Parent sees the Task, and no Child\./)).toBeVisible();
  await expect(makes.getByRole("button", { name: /^Sam/ })).toHaveCount(0);
  await expectPhoneLayout(parent);
  await makes.getByRole("button", { name: "Add the Task" }).click();
  await expect(parent.getByText(/^It is a Task for Anyone, by /)).toBeVisible();

  // The Child, whose Item it is, has it as it was, and the address is like any other that is
  // not there. What is asked for by hand is refused like a Meeting that never was.
  expect(await wrote.innerText()).toBe(before);
  await child.goto("/meetings/nothing");
  const never = await child.getByRole("main").innerHTML();
  await child.goto("/meetings/parents");
  await expect(child.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  expect(await child.getByRole("main").innerHTML()).toBe(never);
  await child.goto("/tasks");
  await expect(child.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible();
  await expect(child.getByText("Loading…")).toHaveCount(0);
  await expect(child.getByText(task)).toHaveCount(0);

  // A reload and a page that is out of sight close it, and it is there again behind the button.
  await parent.reload();
  await expect(parent.getByRole("button", { name: "Show it" })).toBeVisible();
  await expect(parent).toHaveURL(/\/meetings\/parents$/);
  await expect(parent).toHaveTitle("ForteFamily");
  await open();
  await expect(written.filter({ hasText: line })).toHaveCount(1);
  await parent.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(parent.getByText(line)).toHaveCount(0);
  await open();

  await parent.getByRole("button", { name: "We talked about it" }).or(parent.getByRole("button", { name: "Next", exact: true })).click();
  await expect(at).not.toHaveText(item);
  await parent.getByRole("list", { name: "The agenda" }).getByRole("button", { name: "The end" }).click();
  await expect(parent.getByRole("list", { name: "Who does what" })).toContainText(task);
  await parent.getByRole("button", { name: "End the Meeting" }).click();
  await expect(parent.getByText("The Meeting is over.")).toBeVisible();
  await parent.getByRole("link", { name: "What we wrote down" }).click();
  await parent.getByRole("button", { name: "Show: What we talked about" }).click();
  await expect(parent.getByRole("heading", { level: 3, name: item })).toBeVisible();
  await expectPhoneLayout(parent);

  // The Task is an ordinary one of the Parents, which a Parent deletes, and then the Meeting.
  await parent.getByRole("link", { name: task }).click();
  parent.on("dialog", (dialog) => void dialog.accept());
  // The page of the Meeting has buttons that begin with this word too, until this one is there.
  await parent.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(parent.getByRole("heading", { level: 1, name: "Tasks", exact: true })).toBeVisible();
  await parent.goto("/meetings/parents");
  await open();
  await parent.getByRole("button", { name: "Show: Past Meetings" }).click();
  await parent.getByRole("list", { name: "Past Meetings" }).getByRole("link").first().click();
  await parent.getByRole("button", { name: "Put everything back on the agenda" }).click();
  await expect(parent.getByRole("status").filter({ hasText: "The Meeting is deleted" })).toBeVisible();

  await child.goto("/meetings");
  await child.getByRole("button", { name: "Show: Between you and the Parents" }).click();
  await expect(wrote).toBeVisible();
  expect(await wrote.innerText()).toBe(before);
  await takeOffAgenda(child, item, "The Parents first");
  // Nothing of it was ever sent to the Child.
  expect(toChild.length).toBeGreaterThan(0);
  expect(toChild.filter((frame) => [line, task].some((text) => frame.includes(text)))).toEqual([]);
});

test("two Members tick the same Task, which is done once for both", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const title = `Empty the mailbox ${Date.now()}`;
  await parent.goto("/tasks");
  await parent.getByRole("button", { name: "Everyone's" }).click();
  await addTask(parent, title, { "Who sees it": "Everyone", For: "Anyone" });
  const { held, letThrough } = await holdChanges(child, "tasks");
  await child.goto("/tasks");
  await child.getByRole("button", { name: "Everyone's" }).click();
  const box = (page: Page) => page.getByRole("checkbox", { name: `Done: ${title}` });
  const [undosOfParent, undosOfChild] = [await noteUndos(parent, title), await noteUndos(child, title)];
  // The Child's tick is on its way while the Parent's is saved.
  await tick(box(child));
  await expect.poll(() => held).toEqual(["tasks:tick"]);
  await tick(box(parent));
  await expect(parent.getByRole("button", { name: `Undo: ${title}` })).toBeVisible();
  letThrough();
  for (const page of [parent, child]) {
    await expect(page.getByRole("list", { name: "Done lately" }).getByRole("link", { name: new RegExp(`^${title} .*Done by Pat Example`) })).toBeVisible({ timeout: 20_000 });
    await expect(box(page)).toBeChecked();
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  // Only whoever set the tick could take it back, all that time.
  expect([await undosOfParent(), await undosOfChild()]).toEqual([true, false]);
});

test("two Members get the same Item, and only whoever got it first can undo that", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const { held, letThrough } = await holdChanges(child, "shopping");
  const name = `Crackers ${Date.now()}`;
  const box = (page: Page) => page.getByRole("checkbox", { name: `Got: ${name}` });
  const row = (page: Page, list = "To buy") => page.getByRole("list", { name: list }).getByRole("listitem").filter({ hasText: name });
  for (const page of [parent, child]) {
    await page.goto("/food/shopping");
    await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
  }
  await parent.getByRole("textbox", { name: "Add an Item" }).fill(name);
  await parent.keyboard.press("Enter");
  await expect(box(child)).toBeVisible();
  const [undosOfParent, undosOfChild] = [await noteUndos(parent, name), await noteUndos(child, name)];
  await tick(box(child));
  await expect.poll(() => held).toEqual(["shopping:tick"]);
  await tick(box(parent));
  await expect(parent.getByRole("button", { name: `Undo: ${name}` })).toBeVisible();
  letThrough();
  for (const page of [parent, child]) {
    // It leaves its place after a while, and nobody took it back.
    await expect(row(page)).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.getByRole("button", { name: "Show what is Got" }).click();
    await expect(box(page)).toBeChecked();
  }
  await expect(row(child, "Got")).toContainText("Got by Pat Example");
  expect([await undosOfParent(), await undosOfChild()]).toEqual([true, false]);
});

test("a Task changed in another browser is not overwritten, and what was typed stays", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const other = await signedIn("parent");
  const title = `Clean the gutters ${Date.now()}`;
  await parent.goto("/tasks");
  await addTask(parent, title, { For: "Me" });
  await parent.getByRole("link", { name: new RegExp(`^${title}`) }).click();
  await parent.getByRole("button", { name: "Change" }).click();
  const form = parent.getByRole("form", { name: "Change a Task" });
  await form.getByLabel("Notes").fill("The long ladder.");

  await other.goto(new URL(parent.url()).pathname);
  await other.getByRole("button", { name: "Change" }).click();
  await other.getByRole("form", { name: "Change a Task" }).getByLabel("Notes").fill("On a dry day.");
  await other.getByRole("button", { name: "Save" }).click();
  await expect(other.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

  const notice = form.getByRole("alert");
  await expect(notice).toContainText("This Task was changed while you were editing it.");
  await expect(form.getByRole("group", { name: "The Task as it is now" })).toContainText("On a dry day.");
  await expect(form.getByLabel("Notes")).toHaveValue("The long ladder.");
  await expectPhoneLayout(parent);
  await form.getByRole("button", { name: "Load the current version" }).click();
  await expect(notice).toHaveCount(0);
  await expect(form.getByLabel("Notes")).toHaveValue("On a dry day.");
});

test("two Members put the same thing on the Shopping List, which has it once, and a late tick leaves what was changed since", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const { held, hold, letThrough } = await holdChanges(child, "shopping");
  const name = `Pretzels ${Date.now()}`;
  const box = (page: Page) => page.getByRole("checkbox", { name: `Got: ${name}` });
  const row = (page: Page) => page.getByRole("list", { name: "To buy" }).getByRole("listitem").filter({ hasText: name });
  for (const page of [parent, child]) {
    await page.goto("/food/shopping");
    await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
    await page.getByRole("textbox", { name: "Add an Item" }).fill(name);
  }
  // The Child's is on its way while the Parent's is saved.
  await child.keyboard.press("Enter");
  await expect(row(child)).toContainText("not sent yet");
  expect(held).toEqual(["shopping:add"]);
  await parent.keyboard.press("Enter");
  await expect(box(parent)).toBeVisible();
  letThrough();
  await expect(child.getByRole("status").filter({ hasText: `“${name}” is on the list already.` })).toBeVisible();
  for (const page of [parent, child]) await expect(row(page)).toHaveCount(1);

  hold();
  await tick(box(child));
  await expect(row(child)).toContainText("not sent yet");
  await parent.getByRole("button", { name: `Change ${name}` }).click();
  const form = parent.getByRole("form", { name: `Change ${name}` });
  await form.getByLabel("Amount (optional)").fill("one for each");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(row(child)).toContainText("one for each");
  letThrough();
  await expect(child.getByRole("alert").filter({ hasText: `“${name}” is still to buy: somebody changed it` })).toBeVisible();
  await expect(box(child)).not.toBeChecked();

  await tick(box(parent));
  await expect(row(child)).toContainText("Got by Pat Example");
  for (const page of [parent, child]) await expect(row(page)).toHaveCount(0, { timeout: 20_000 });
});

test("a Child ticks an Item in the shop on a bad line while a Parent asks for it again, and one press got it", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const { held, hold, letThrough } = await holdChanges(child, "shopping");
  letThrough();
  const name = `Cashews ${Date.now()}`;
  const box = (page: Page) => page.getByRole("checkbox", { name: `Got: ${name}` });
  const row = (page: Page) => page.getByRole("list", { name: "To buy" }).getByRole("listitem").filter({ hasText: name });
  const ask = async () => {
    await parent.getByRole("textbox", { name: "Add an Item" }).fill(name);
    await parent.keyboard.press("Enter");
  };
  for (const page of [parent, child]) {
    await page.goto("/food/shopping");
    await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
  }
  await ask();
  await expect(box(child)).toBeVisible();

  hold();
  await tick(box(child));
  await expect(row(child)).toContainText("not sent yet");
  expect(held).toEqual(["shopping:tick"]);
  await ask();
  await expect(parent.getByRole("status").filter({ hasText: `“${name}” is on the list already.` })).toBeVisible();
  letThrough();
  await expect(row(parent)).toContainText("Got by Sam Example");
  await expect(child.getByRole("alert")).toHaveCount(0);
  for (const page of [parent, child]) await expect(row(page)).toHaveCount(0, { timeout: 20_000 });
});

test("a Parent takes a pasted list back, and what a Child asked for since stays on the Shopping List", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const run = Date.now();
  const [asked, other, own] = [`walnuts ${run}`, `raisins ${run}`, `almonds ${run}`];
  const box = (page: Page, name: string) => page.getByRole("checkbox", { name: `Got: ${name}` });
  const list = (page: Page) => page.getByRole("textbox", { name: "Your list, one Item a line" });
  await parent.goto("/food/paste");
  await list(parent).fill(`${asked}\n${other}`);
  await parent.getByRole("button", { name: "Put 2 Items on the list" }).click();
  await expect(parent.getByRole("status").filter({ hasText: "2 Items came on the list." })).toBeVisible();

  await child.goto("/food/paste");
  await list(child).fill(`${own}\n${asked}`);
  // The button has this name once the page knows that one of the two is there.
  await child.getByRole("button", { name: "Put 1 Item on the list" }).click();
  await expect(child.getByRole("status").filter({ hasText: "1 Item came on the list. 1 was there already." })).toBeVisible();

  await parent.getByRole("button", { name: "Take them back" }).click();
  await expect(parent.getByRole("status").filter({ hasText: "1 Item of your list is off the Shopping List again. Somebody got, changed or took off the other 1 since, or asked for it too." })).toBeVisible();
  await child.getByRole("button", { name: "Take it back" }).click();
  await expect(child.getByRole("status").filter({ hasText: "1 Item of your list is off the Shopping List again." })).toBeVisible();
  await child.getByRole("link", { name: "Back to Shopping List" }).click();
  await expect(box(child, "Oranges")).toBeVisible();
  for (const name of [other, own]) await expect(box(child, name)).toHaveCount(0);
  await expect(box(child, asked)).toBeVisible();
  // It leaves the list for the next run.
  await tick(box(child, asked));
  await expect(box(child, asked)).toHaveCount(0, { timeout: 20_000 });
});

test("what a Parent adds and puts in another Aisle moves no row for a Child who is changing an Item", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const run = Date.now();
  const [first, second] = [`Prunes ${run}`, `Quinces ${run}`];
  // The names on the list, from the top, without those of the Aisles.
  const names = async (page: Page) => (await page.getByRole("list", { name: "To buy" }).getByRole("checkbox").evaluateAll((all) => all.map((box) => box.getAttribute("aria-label") ?? ""))).filter((name) => name.includes(String(run)));
  const add = async (name: string) => {
    await parent.getByRole("textbox", { name: "Add an Item" }).fill(name);
    await parent.getByRole("button", { name: "Add", exact: true }).click();
    await expect(parent.getByRole("button", { name: `Change ${name}` })).toBeVisible();
  };
  await parent.goto("/food/shopping");
  await expect(parent.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
  await add(first);
  await child.goto("/food/shopping");
  await expect(child.getByRole("checkbox", { name: `Got: ${first}` })).toBeVisible();
  // One of the made-up Items of the seed (convex/seedData.ts), which is this Child's.
  await child.getByRole("button", { name: "Change Strawberry jam" }).click();
  await expect(child.getByRole("form", { name: "Change Strawberry jam" })).toBeVisible();
  await add(second);
  await expect(child.getByRole("checkbox", { name: `Got: ${second}` })).toBeVisible();
  await parent.getByRole("button", { name: `Change ${second}` }).click();
  await parent.getByRole("group", { name: "Save it in another Aisle" }).getByRole("button", { name: "Fruit and vegetables" }).click();
  // The Parent's own page waits some seconds for a next Item.
  await expect.poll(() => names(parent), { timeout: 20_000 }).toEqual([`Got: ${second}`, `Got: ${first}`]);
  expect(await names(child)).toEqual([`Got: ${first}`, `Got: ${second}`]);
  await child.reload();
  await expect.poll(() => names(child)).toEqual([`Got: ${second}`, `Got: ${first}`]);

  for (const name of [first, second]) {
    await parent.getByRole("button", { name: `Change ${name}` }).click();
    await parent.getByRole("form", { name: `Change ${name}` }).getByRole("button", { name: "Take it off the list" }).click();
    // Until then no other form opens.
    await expect(parent.getByRole("status").filter({ hasText: `“${name}” is off the list.` })).toBeVisible();
    await expect(parent.getByRole("button", { name: `Change ${name}` })).toHaveCount(0);
  }
});

test("a Recipe that a Parent changes meanwhile keeps what a Child typed, and the Child's change waits for a Parent, who can read all of it", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const name = `Cornbread ${Date.now()}`;
  const heading = (page: Page) => page.getByRole("heading", { level: 1, name });
  await parent.goto("/food/recipes");
  await parent.getByRole("button", { name: "New Recipe" }).click();
  await parent.getByRole("form", { name: "New Recipe" }).getByLabel("Name").fill(name);
  await parent.getByRole("button", { name: "Add", exact: true }).click();
  await expect(heading(parent)).toBeVisible();

  await child.goto(new URL(parent.url()).pathname);
  await expect(heading(child)).toBeVisible();
  await child.getByRole("button", { name: "Change" }).click();
  const form = child.getByRole("form", { name: "Change a Recipe" });
  await form.getByLabel("Steps").fill("Bake it until it is golden.");

  await parent.getByRole("button", { name: "Change" }).click();
  const parents = parent.getByRole("form", { name: "Change a Recipe" });
  await parents.getByLabel("Ingredients, one a line").fill("2 cups cornmeal");
  await parents.getByRole("button", { name: "Save" }).click();
  await expect(parent.getByRole("listitem").filter({ hasText: "2 cups cornmeal" })).toBeVisible();

  // The Child sees the part that is new, and still has their own words.
  await expect(form.getByRole("group", { name: "The Recipe as it is now" })).toContainText("2 cups cornmeal");
  await expect(form.getByLabel("Steps")).toHaveValue("Bake it until it is golden.");
  await expectPhoneLayout(child);
  await form.getByRole("button", { name: "Load the current version" }).click();
  await expect(form.getByLabel("Ingredients, one a line")).toHaveValue("2 cups cornmeal");
  await expect(form.getByLabel("Steps")).toHaveValue("Bake it until it is golden.");
  await form.getByRole("button", { name: "Send to a Parent" }).click();
  await expect(child.getByRole("status").filter({ hasText: "Sent to a Parent as a Proposal." })).toBeVisible();

  await parent.goto("/proposals");
  const proposal = parent.getByRole("list", { name: "Waiting for a Parent" }).getByRole("listitem").filter({ hasText: `Change the Recipe ${name}` });
  await proposal.getByRole("button", { name: "Show the Recipe" }).click();
  const asked = proposal.getByRole("group", { name: "The Recipe as it would be" });
  await expect(asked).toContainText("Bake it until it is golden.");
  await expect(asked).toContainText("2 cups cornmeal");
  await expectPhoneLayout(parent);
  await proposal.getByRole("button", { name: "Approve" }).click();
  await expect(proposal).toHaveCount(0);
  await expect(child.getByRole("listitem").filter({ hasText: "Bake it until it is golden." })).toBeVisible();

  await parent.goto(new URL(child.url()).pathname);
  parent.once("dialog", (dialog) => void dialog.accept());
  await parent.getByRole("button", { name: "Delete" }).click();
  await expect(parent.getByRole("status").filter({ hasText: `The Recipe “${name}” was deleted.` })).toBeVisible();
});

test("a Note for the Parents is nowhere in what a Child's browser gets until a Parent shows it to everyone, after a question with the Child's name", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const run = Date.now();
  const [title, words, shown] = [`About school ${run}`, `Talk with the teacher ${run}`, `Snow days ${run}`];
  const toChild = heard(child);
  const row = (page: Page, name: string) => page.getByRole("link", { name: new RegExp(`^${name}`) });
  await child.goto("/notes");
  await expect(row(child, "For the sitter")).toBeVisible();
  const add = async (name: string, text: string, seenBy: string) => {
    await parent.goto("/notes");
    await parent.getByRole("button", { name: "New Note" }).click();
    const form = parent.getByRole("form", { name: "New Note" });
    await form.getByLabel("Title").fill(name);
    await form.getByLabel("Text").fill(text);
    await form.getByLabel("Who sees it").selectOption({ label: seenBy });
    await form.getByRole("button", { name: "Add", exact: true }).click();
    await expect(parent.getByRole("heading", { level: 1, name })).toBeVisible();
    cleanUps.push(async () => {
      await parent.goto("/notes");
      await parent.getByRole("button", { name: "Show: Not for everyone" }).click();
      await row(parent, name).click();
      await parent.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(parent.getByRole("status").filter({ hasText: "Deleted. You can undo it here for 10 minutes." })).toBeVisible();
    });
  };
  await add(title, words, "The Parents");
  const address = new URL(parent.url()).pathname;
  // The Child hears of the one that came after it, so of the first one nothing was sent.
  await add(shown, "Look at the site of the school.", "Everyone");
  await expect(row(child, shown)).toBeVisible();
  await child.getByRole("button", { name: "Show: Not for everyone" }).click();
  await expect(row(child, "Books I want to read")).toBeVisible();
  await expect(row(child, title)).toHaveCount(0);
  // By its address it is a Note that there is not.
  await child.goto(address);
  await expect(child.getByRole("alert").filter({ hasText: "There is no such Note, or you may not open it" })).toBeVisible();
  await expectPhoneLayout(child);
  for (const secret of [title, words]) expect(toChild.filter((frame) => frame.includes(secret))).toEqual([]);

  await parent.goto(address);
  await expect(parent.getByText("Seen by: The Parents")).toBeVisible();
  await parent.getByRole("button", { name: "Change", exact: true }).click();
  const form = parent.getByRole("form", { name: "Change a Note" });
  await form.getByLabel("Who sees it").selectOption({ label: "Everyone" });
  let question = "";
  parent.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(parent.getByText("Seen by: Everyone")).toBeVisible();
  expect(question).toMatch(/Sam Example.* will see this Note\. Go on\?$/);
  await expect(child.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(child.getByText(words)).toBeVisible();
  await expect(child.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
});

test("a Child reads who can read their Note before they write it, and what a Child and a Parent write in it at the same time is all kept", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const child = await signedIn("child");
  const title = `Things for the trip ${Date.now()}`;
  await child.goto("/notes");
  await child.getByRole("button", { name: "New Note" }).click();
  const add = child.getByRole("form", { name: "New Note" });
  await expect(add.getByText("Your Parents can read every Note that you write, whatever you choose below.")).toBeVisible();
  await add.getByLabel("Who sees it").selectOption({ index: 1 });
  await expect(add.getByText(/Pat Example.* can read it, and nobody else\.$/)).toBeVisible();
  await expectPhoneLayout(child);
  await add.getByLabel("Title").fill(title);
  await add.getByLabel("Text").fill("My headphones");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(child.getByRole("heading", { level: 1, name: title })).toBeVisible();

  await parent.goto(new URL(child.url()).pathname);
  await parent.getByRole("button", { name: "Change", exact: true }).click();
  const parents = parent.getByRole("form", { name: "Change a Note" });
  await parents.getByLabel("Text").fill("My headphones\nA warm sweater");
  await child.getByRole("button", { name: "Change", exact: true }).click();
  const childs = child.getByRole("form", { name: "Change a Note" });
  await childs.getByLabel("Text").fill("My headphones\nThe blue game");
  await childs.getByRole("button", { name: "Save", exact: true }).click();
  await expect(child.getByText("The blue game")).toBeVisible();

  await expect(parents.getByLabel("Text")).toHaveValue("My headphones\nA warm sweater");
  await expectPhoneLayout(parent);
  await parents.getByRole("button", { name: "Load the current version" }).click();
  await expect(parents.getByLabel("Text")).toHaveValue("My headphones\nThe blue game\n\nWhat you wrote:\nMy headphones\nA warm sweater");
  await parents.getByLabel("Text").fill("My headphones\nThe blue game\nA warm sweater");
  await parents.getByRole("button", { name: "Save", exact: true }).click();
  await expect(child.getByText("A warm sweater")).toBeVisible();

  // A Parent deletes it, and only that Parent can undo it.
  await parent.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(child.getByRole("alert").filter({ hasText: "There is no such Note, or you may not open it" })).toBeVisible();
  await expect(parent.getByRole("status").filter({ hasText: "Deleted. You can undo it here for 10 minutes." })).toBeVisible();
});

test("a dinner that a Child asked for too stays when the Parent who planned it takes that back", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const other = await signedIn("parent");
  const child = await signedIn("child");
  const stew = `Barley stew ${Date.now()}`;
  // A day that no other test plans.
  const address = `/food/plan/${inDays(45)}/dinner`;
  const field = (page: Page) => page.getByRole("textbox", { name: "A Recipe, or your own words" });
  cleanUps.push(async () => {
    await other.goto(address);
    const takeOff = other.getByRole("button", { name: "Take it off the plan" });
    await expect(field(other).or(takeOff)).toBeVisible();
    if (!(await takeOff.isVisible())) return;
    await takeOff.click();
    await expect(other.getByRole("status").filter({ hasText: "is off the plan" })).toBeVisible();
  });
  await child.goto(address);
  await field(child).fill(stew);
  await child.keyboard.press("Enter");
  await expect(child.getByRole("status").filter({ hasText: "waits for a Parent's yes, as a Proposal." })).toBeVisible();

  await parent.goto(address);
  await field(parent).fill(stew);
  await parent.keyboard.press("Enter");
  await expect(parent.getByRole("button", { name: "Undo" })).toBeVisible();
  // The yes comes on another device, and the first one still offers its Undo.
  await other.goto("/proposals");
  await other.getByRole("listitem").filter({ hasText: `Plan ${stew} for dinner` }).getByRole("button", { name: "Approve" }).click();
  await expect(other.getByRole("status").filter({ hasText: "Approved." })).toBeVisible();

  await parent.getByRole("button", { name: "Undo" }).click();
  await expect(parent.getByRole("alert").filter({ hasText: "That is not taken back. This Meal changed since, or somebody else wants it too." })).toBeVisible();
  await child.goto(address);
  await expect(child.getByRole("heading", { level: 2, name: stew })).toBeVisible();
});

test("a Child's Wish is the first thing a Parent can plan, and two who plan the same dinner overwrite nothing", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const other = await signedIn("parent");
  const child = await signedIn("child");
  const run = Date.now();
  const [ramen, chili] = [`Ramen ${run}`, `Chili ${run}`];
  // Days that no other test plans.
  const from = new Date(run + 35 * 24 * 60 * 60_000).toISOString().slice(0, 10);
  const wish = child.getByRole("list", { name: "Wishes" }).getByRole("listitem").filter({ hasText: ramen });
  await child.goto(`/food/plan?week=${from}`);
  await child.getByRole("textbox", { name: "A Meal that you wish for" }).fill(ramen);
  await child.keyboard.press("Enter");
  await expect(wish).toBeVisible();

  // Both Parents are at the same day.
  const { held, letThrough } = await holdChanges(other, "meals");
  for (const page of [parent, other]) await page.goto(`/food/plan/week?from=${from}`);
  const day = parent.getByRole("heading", { level: 2 });
  const wished = parent.getByRole("button", { name: `${ramen} Wish of Sam` });
  await expect(wished).toBeVisible();
  const first = (await day.textContent())!;
  await expect(other.getByRole("heading", { level: 2 })).toHaveText(first);
  await expectPhoneLayout(parent);
  // One plans it while the change of the other one is on its way.
  await other.getByRole("textbox", { name: "A Recipe, or your own words" }).fill(chili);
  await other.keyboard.press("Enter");
  await expect.poll(() => held).toEqual(["meals:plan"]);
  await wished.click();
  await expect(parent.getByRole("status").filter({ hasText: `Dinner on ${first}: ${ramen}.` })).toBeVisible();
  await expect(child.getByRole("link", { name: ramen })).toBeVisible();
  await expect(wish).toHaveCount(0);
  letThrough();
  await expect(other.getByRole("alert").filter({ hasText: `“${chili}” is not planned for dinner on ${first}. Somebody planned something else there meanwhile.` })).toBeVisible();
  await expect(child.getByRole("link", { name: chili })).toHaveCount(0);

  // The Wish is there again with the Meal off the plan.
  await child.getByRole("link", { name: ramen }).click();
  await expect(child.getByText(/Wish of Sam · Planned by Pat Example$/)).toBeVisible();
  await parent.goto(new URL(child.url()).pathname);
  await parent.getByRole("button", { name: "Take it off the plan" }).click();
  await expect(parent.getByRole("status").filter({ hasText: `${ramen} is off the plan` })).toBeVisible();
  await child.goto("/food/plan");
  await child.getByRole("button", { name: `Take back the Wish for ${ramen}` }).click();
  await expect(child.getByRole("status").filter({ hasText: `The Wish for “${ramen}” is gone.` })).toBeVisible();
});

test("two Parents who put the same Meal on the Shopping List put it there once", async ({ signedIn }) => {
  const parent = await signedIn("parent");
  const other = await signedIn("parent");
  const run = Date.now();
  const name = `Bean stew ${run}`;
  const dates = [inDays(12)];
  await planRecipe(parent, { name, servings: "4", ingredients: `1 lb beans ${run}` }, dates);
  const { held, letThrough } = await holdChanges(other, "shopping");
  for (const page of [parent, other]) {
    await page.goto("/food/plan/list");
    await chooseOnly(page, name, 1);
  }
  // One is on its way while the other one is saved.
  const put = (page: Page) => page.getByRole("button", { name: "Put 1 Item on the list" });
  await put(other).click();
  await expect.poll(() => held).toEqual(["shopping:bringIn"]);
  await put(parent).click();
  await expect(parent.getByRole("status").filter({ hasText: "That Meal is done. 1 Item came on the list." })).toBeVisible();
  letThrough();
  await expect(other.getByRole("alert").filter({ hasText: "somebody else put it on the list" })).toBeVisible();
  await expect(other.getByText(/^On the list already: /)).toContainText(name);
  await expect(other.getByRole("button", { name: "Take that back" })).toHaveCount(0);

  // The Meal says so too, until the press is taken back.
  await other.goto(`/food/plan/${dates[0]}/dinner`);
  await expect(other.getByText("It was put on the Shopping List")).toBeVisible();
  await parent.getByRole("button", { name: "Take that back" }).click();
  await expect(parent.getByRole("status").filter({ hasText: "1 Item of that Meal is off the Shopping List again." })).toBeVisible();
  await expect(other.getByText("It was put on the Shopping List")).toHaveCount(0);
  await takeOffAndDelete(parent, name, dates);
});

test("a sign-out asks about a mark of a Dose on its way, and the next Member on the device sees nothing of it", async ({ page }) => {
  const { held } = await holdChanges(page, "health");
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
  const { held, hold, letThrough } = await holdChanges(parent, "health");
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

// Notes from now on whether the page offers to undo the tick of this one, also for a
// moment only. What it gives back says whether it did.
async function noteUndos(page: Page, title: string): Promise<() => Promise<boolean>> {
  await page.evaluate((label) => {
    const seen = window as unknown as { hadUndo: boolean };
    const look = () => (seen.hadUndo ||= document.querySelector(`button[aria-label="${label}"]`) !== null);
    seen.hadUndo = false;
    look();
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, attributes: true });
  }, `Undo: ${title}`);
  return async () => await page.evaluate(() => (window as unknown as { hadUndo: boolean }).hadUndo);
}

// Keeps each change of one Area on its way, from now on, until `letThrough`.
// `held` has the names of those kept since the last `hold`.
async function holdChanges(page: Page, area: "health" | "tasks" | "shopping" | "meals"): Promise<{ held: string[]; hold: () => void; letThrough: () => void }> {
  const held: string[] = [];
  let sends: (() => void)[] = [];
  let isHolding = true;
  await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
    const backend = socket.connectToServer();
    socket.onMessage((message) => {
      const { type, udfPath } = JSON.parse(String(message)) as { type: string; udfPath?: string };
      if (isHolding && type === "Mutation" && udfPath?.startsWith(area)) {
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

// A Task of this run alone, on the page of Tasks that is open, which goes again.
async function addTask(parent: Page, title: string, how: Partial<Record<"Who sees it" | "For", string>>): Promise<void> {
  const add = parent.getByRole("form", { name: "Add a Task" });
  await add.getByRole("textbox", { name: "Add a Task" }).fill(title);
  // Its last choice of who sees it is where it starts.
  for (const [label, name] of Object.entries({ "Who sees it": "Everyone", ...how })) await add.getByLabel(label).selectOption({ label: name });
  await add.getByRole("button", { name: "Add", exact: true }).click();
  const link = parent.getByRole("link", { name: new RegExp(`^${title}`) });
  await expect(link).toBeVisible();
  const address = await link.getAttribute("href");
  cleanUps.push(async () => {
    parent.removeAllListeners("dialog");
    parent.on("dialog", (dialog) => void dialog.accept());
    await parent.goto(address!);
    await parent.getByRole("button", { name: "Delete" }).click();
    await expect(parent.getByRole("status").filter({ hasText: `“${title}” was deleted.` })).toBeVisible();
  });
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
