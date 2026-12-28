import type { Page } from "@playwright/test";
import { DEMO_CALENDAR_ZONE } from "../convex/seedData";
import { dinnerIn, MADE_UP_DINNER } from "./dinner";
import { expectOneLook, watchLook } from "./look";
import { chooseOnly, inDays, planRecipe, takeOffAndDelete } from "./meals";
import { openFromMore } from "./navigate";
import { expect, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";
import { tick } from "./tick";

test("a Parent reaches every page without a tab from More, and comes back", { tag: "@preview" }, async ({ page }) => {
  await page.goto("/");
  for (const [name, back, title = name] of [
    ["Health", "More"],
    ["Calendar", "More"],
    ["Tasks", "More"],
    ["Food", "More", "Shopping List"],
    ["Meetings", "More"],
    ["Family", "More"],
    ["Access", "Family"],
    ["Activity", "More"],
    ["Notifications", "More"],
    ["Theme", "More"],
  ]) {
    await openFromMore(page, name);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expectPhoneLayout(page);
    await page.getByRole("link", { name: `Back to ${back}` }).click();
    await expect(page.getByRole("heading", { level: 1, name: back })).toBeVisible();
    await expectPhoneLayout(page);
  }
  // Connections is a page of the Training tab, which is its way back.
  await openFromMore(page, "Connections");
  const training = page.getByRole("navigation", { name: "Workouts and Connections" });
  await expect(training.getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
  await expectPhoneLayout(page);
});

for (const mode of ["light", "dark"] as const) {
  test(`a signed-in Member on a ${mode} device sees one look from the first frame`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: mode });
    await watchLook(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Waiting for you" })).toBeVisible();
    await expectOneLook(page, mode);
  });
}

test("a Parent's Home counts what waits, each count the way to decide it", async ({ page }) => {
  for (const [name, heading] of [
    [/^\d+\+? Proposals?$/, "Proposals"],
    [/^\d+ Chores? to confirm$/, "Chores"],
    [/^\d+ Rewards? to give$/, "Rewards"],
  ] as const) {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Waiting for you" })).toBeVisible();
    const count = page.getByRole("main").getByRole("link", { name });
    await expect(count).toBeVisible();
    await expectPhoneLayout(page);
    await count.click();
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
  }
});

test("on a laptop the navigation is a rail beside the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/chores");
  const nav = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
  const main = (await page.getByRole("main").boundingBox())!;
  expect(nav.x + nav.width).toBeLessThanOrEqual(main.x);
  expect(nav.y).toBeLessThan(main.y);
  await expectPhoneLayout(page);
});

test("a page in two columns on a laptop is read and tabbed through down the left one first", async ({ page }) => {
  await page.goto("/family");
  const members = page.getByRole("list", { name: "Members" });
  const add = page.getByRole("form", { name: "Add a Member" });
  await expect(members).toBeVisible();
  await expect(add).toBeVisible();
  // Another test adds a Member and removes them meanwhile, which moves what is below: so
  // whatever is compared is measured in one look.
  const both = async () =>
    await members.or(add).evaluateAll((blocks) =>
      blocks.map((block) => {
        const { left, right, top, bottom } = block.getBoundingClientRect();
        return { left, right, top, bottom };
      }),
    );
  // On a phone the same blocks are one under the other.
  const [listOnPhone, formOnPhone] = await both();
  expect(formOnPhone.top).toBeGreaterThanOrEqual(listOnPhone.bottom);
  expect(formOnPhone.left).toBe(listOnPhone.left);

  await page.setViewportSize({ width: 1280, height: 800 });
  const [list, form] = await both();
  expect(form.left).toBeGreaterThanOrEqual(list.right);
  expect(form.top).toBe(list.top);
  await expectPhoneLayout(page);

  const submit = add.getByRole("button", { name: "Add" });
  await page.getByRole("main").focus();
  const reached = await page.evaluateHandle(() => [] as Element[]);
  for (let i = 0; i < 40 && !(await submit.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
    await reached.evaluate((all) => void all.push(document.activeElement!));
  }
  await expect(submit).toBeFocused();
  // Without what went with that Member.
  const stops = await reached.evaluate(
    (all, middle) =>
      all
        .filter((one) => one.isConnected && one !== document.body)
        .map((one) => one.getBoundingClientRect())
        .map(({ left, top }) => ({ right: left >= middle, top })),
    form.left,
  );
  expect(stops[0].right).toBe(false);
  for (let i = 1; i < stops.length; i++) {
    const [before, now] = [stops[i - 1], stops[i]];
    if (before.right === now.right) expect(now.top).toBeGreaterThanOrEqual(before.top);
    else expect(now.right).toBe(true);
  }
});

test("no page scrolls sideways when text is twice as large", async ({ page }) => {
  // It loads the app once for each page.
  test.slow();
  for (const path of ["/", "/chores", "/chores/rewards", "/training", "/training/connections", "/health", "/health/add", "/health/trends", "/health/visits", "/health/medications", "/health/medications/past", "/health/sharing", "/calendar", "/tasks", "/tasks/projects", "/tasks/import", "/food/shopping", "/food/paste", "/food/recipes", "/food/plan", "/food/plan/week", "/meetings", "/meetings/day", "/meetings/parts", "/proposals", "/family", "/access", "/theme", "/agent"]) {
    await page.goto(path);
    // Every one of these has a second heading once its content is in, but
    // Access, the Projects, what is to buy, the Recipes, the forms to add an
    // Observation, to paste a list and for the day of the Family Meeting, and what
    // that shows.
    const form = page.getByRole("form", { name: /^(Add an Observation|Bring in a list|Paste a list|Day of the Meeting)$/ }).or(page.getByRole("group", { name: "What it shows" }));
    const list = page.getByRole("list", { name: /^(Projects|To buy|Recipes)$/ });
    if (path === "/meetings") await expect(page.getByRole("heading", { level: 2, name: "On the agenda" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2 }).or(page.getByLabel("Whose Access")).or(list).or(form).first()).toBeVisible();
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    // A small phone, a phone, and a small laptop, which has no room for two
    // columns then.
    for (const width of [320, 375, 1024]) {
      await page.setViewportSize({ width, height: 812 });
      await expectPhoneLayout(page);
    }
  }
});

test("the names on the tab bar stay whole and apart when text is twice as large", async ({ page }) => {
  await page.goto("/more");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toBeVisible();
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const names = await nav.getByRole("link").evaluateAll((links, wanted) =>
    links.map((link) => {
      const texts = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) if (wanted.includes(texts.currentNode.textContent ?? "")) break;
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      const { left, right } = range.getBoundingClientRect();
      return { left, right, lines: range.getClientRects().length };
    }),
    ["Home", "Chores", "Training", "Proposals", "More"],
  );
  expect(names.map((name) => name.lines)).toEqual([1, 1, 1, 1, 1]);
  for (let i = 1; i < names.length; i++) expect(names[i].left).toBeGreaterThanOrEqual(names[i - 1].right);
});

test("on a phone on its side the page stays clear of the notch", async ({ page }) => {
  await page.setViewportSize({ width: 812, height: 375 });
  await page.goto("/more");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { left: 50, right: 50, bottom: 21 } });
  const row = page.getByRole("main").getByRole("link", { name: /^Family/ });
  await expect.poll(async () => (await row.boundingBox())!.x).toBeGreaterThanOrEqual(50);
  const box = (await row.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(812 - 50);
});

test("the tab bar covers neither what the keyboard is on nor a printed page", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto("/family");
  const nav = page.getByRole("navigation", { name: "Main" });
  const add = page.getByRole("form", { name: "Add a Member" }).getByRole("button", { name: "Add" });
  await page.getByRole("form", { name: "Add a Member" }).getByLabel("Name").focus();
  const barTop = (await nav.boundingBox())!.y;
  for (let i = 0; i < 10 && !(await add.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
    const bottom = await page.evaluate(() => document.activeElement!.getBoundingClientRect().bottom);
    expect(bottom).toBeLessThanOrEqual(barTop);
  }
  await expect(add).toBeFocused();
  await page.emulateMedia({ media: "print" });
  await expect(nav).toBeHidden();
});

test("a Parent sees every Member with their email address", async ({ page }) => {
  await page.goto("/family");
  const members = page.getByRole("list", { name: "Members" });
  await expect(members.getByText("Pat Example")).toBeVisible();
  await expect(members.getByText("Robin Example")).toBeVisible();
  await expect(members.getByText("robin@example.org")).toBeVisible();
  await expectPhoneLayout(page);
});

test("a Parent adds a Child, sees it in Activity, and removes them", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Member.
  const name = `Jordan ${Date.now()}`;
  const email = `jordan-${Date.now()}@example.org`;

  await page.goto("/family");
  const form = page.getByRole("form", { name: "Add a Member" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Email address").fill(email);
  await form.getByLabel("Child").check();
  await form.getByRole("button", { name: "Add" }).click();
  // Previews only pretend to make the WorkOS user (convex/lib/workosUsers.ts).
  await expect(page.getByRole("status")).toHaveText(`${name} was added and can sign in now.`);
  await expect(page.getByRole("list", { name: "Members" }).getByText(name)).toBeVisible();
  // Not signed in yet, so there is no sign-in to reset, and none left to set up.
  const row = page.getByRole("listitem").filter({ hasText: name });
  await expect(row.getByText("not signed in yet")).toBeVisible();
  await expect(row.getByRole("button", { name: "Reset sign-in" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Set up sign-in" })).toHaveCount(0);

  await openFromMore(page, "Activity");
  await expect(page.getByRole("list", { name: "Activity" }).getByText(`Pat Example added ${name}`)).toBeVisible();
  await expectPhoneLayout(page);

  await openFromMore(page, "Family");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("list", { name: "Members" }).getByText(name)).toHaveCount(0);
});

test("a Parent sets an Agent's Access and sees it in Activity", async ({ page }) => {
  await page.goto("/family");
  await page.getByRole("link", { name: /^Access/ }).click();
  await page.getByLabel("Whose Access").selectOption({ label: "Robin Example's Agent" });
  const health = page.getByRole("list", { name: "Access of Robin Example's Agent" }).getByLabel("Health");
  // Previews keep their data between runs, so start from Off either way.
  if ((await health.inputValue()) !== "off") {
    await health.selectOption("off");
    await expect(health).toBeEnabled();
  }
  await health.selectOption("see");
  await expect(health).toBeEnabled();
  await expect(health).toHaveValue("see");
  await expectPhoneLayout(page);

  await openFromMore(page, "Activity");
  await expect(
    page.getByRole("list", { name: "Activity" }).getByText("Pat Example set the Access of Robin Example's Agent in Health to See").first(),
  ).toBeVisible();

  await page.goto("/access");
  await page.getByLabel("Whose Access").selectOption({ label: "Robin Example's Agent" });
  await page.getByRole("list", { name: "Access of Robin Example's Agent" }).getByLabel("Health").selectOption("off");
});

// A level that is older than the tools of its Area counts as Off, and the page says so.
for (const area of ["Food", "Meetings"]) {
  test(`a Parent lets an Agent into ${area}, and that level counts`, async ({ page }) => {
    await page.goto("/access");
    await page.getByLabel("Whose Access").selectOption({ label: "Robin Example's Agent" });
    const row = page.getByRole("list", { name: "Access of Robin Example's Agent" }).getByRole("listitem").filter({ has: page.getByLabel(area) });
    const access = row.getByLabel(area);
    for (const level of ["act", "off"]) {
      await access.selectOption(level);
      await expect(access).toBeEnabled();
      await expect(access).toHaveValue(level);
      await expect(row.getByText("counts as Off")).toHaveCount(0);
      await expect(row.getByRole("button")).toHaveCount(0);
    }
    await expectPhoneLayout(page);
    await openFromMore(page, "Activity");
    await expect(page.getByRole("list", { name: "Activity" }).getByText(`Pat Example set the Access of Robin Example's Agent in ${area} to Act`).first()).toBeVisible();
  });
}

test("a Parent reads what to say to their Agent once it has Access, and copies the address for an assistant", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await openFromMore(page, "Your Agent");
  const setFood = async (level: string) => {
    await page.getByRole("link", { name: "Set its Access" }).click();
    const food = page.getByRole("list", { name: "Access of Pat Example's Agent" }).getByLabel("Food");
    await food.selectOption(level);
    await expect(food).toBeEnabled();
    await expect(food).toHaveValue(level);
    await page.getByRole("link", { name: "Back to Your Agent" }).click();
  };
  const say = page.getByRole("list", { name: "What to say: Food" });
  await setFood("suggest");
  await expect(say.getByRole("listitem").filter({ hasText: "Put milk and two lemons" })).toContainText("A Parent is asked first");
  await page.getByRole("button", { name: "Show 4 more: Food" }).click();
  await expect(say.getByRole("listitem")).toHaveCount(8);
  await expect(say.getByRole("listitem").nth(4)).toBeFocused();

  await page.getByRole("button", { name: "Copy the address" }).click();
  await expect(page.getByText("Copied.")).toBeVisible();
  const address = await page.getByLabel("The address for an assistant").inputValue();
  expect(address).toMatch(/\/mcp$/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  for (const part of ["Steps for Claude", "Steps for ChatGPT", "Steps for Gemini", "When it does not work"]) {
    await page.getByRole("button", { name: `Show: ${part}` }).click();
    await expect(page.getByRole("button", { name: `Hide: ${part}` })).toBeVisible();
    await expectPhoneLayout(page);
  }

  await setFood("off");
  await expect(page.getByText("Your Agent can do nothing: it is Off in every Area.")).toBeVisible();
  await expect(say).toHaveCount(0);
});

test("a Parent adds an Observation of their own, changes it and deletes it, and sees a Child's", async ({ page }) => {
  // Each part of the page that still loads is a status too.
  const said = (what: string) => page.getByRole("status").filter({ hasText: what });
  await openHealth();
  await expect(page.getByText("Only you see your Health, unless you share a part of it.")).toBeVisible();
  await page.getByRole("link", { name: "Add an Observation" }).click();
  const add = page.getByRole("form", { name: "Add an Observation" });
  await expect(add.getByLabel("Whose")).toHaveValue(/.+/);
  await add.getByLabel("What").selectOption({ label: "Pulse" });
  await add.getByLabel("Beats a minute").fill("61");
  await expectPhoneLayout(page);
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said("Pulse added.")).toBeVisible();

  // The newest is first, also when an earlier run left one.
  const history = page.getByRole("list", { name: "History" });
  await history.getByRole("button", { name: /^Edit Pulse/ }).first().click();
  const edit = page.getByRole("form", { name: "Edit Pulse" });
  await expect(edit.getByLabel("Beats a minute")).toHaveValue("61");
  await edit.getByLabel("Beats a minute").fill("63");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(said("Pulse saved.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Latest" }).getByText(/^63/)).toBeVisible();

  await history.getByRole("button", { name: /^Edit Pulse/ }).first().click();
  page.once("dialog", (dialog) => void dialog.accept());
  await edit.getByRole("button", { name: "Delete" }).click();
  // In the place of the row, where the focus was.
  await expect(history.getByRole("status").filter({ hasText: "Pulse deleted." })).toBeFocused();

  await page.getByRole("group", { name: "Whose Health" }).getByRole("button", { name: "Robin" }).click();
  await expect(page.getByRole("list", { name: "Latest for Robin" }).getByText("Height")).toBeVisible();
  await expect(page.getByText("Robin and the Parents see Robin's Health.")).toBeVisible();
  await expectPhoneLayout(page);

  // On a laptop the Areas are in the rail.
  async function openHealth() {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await page.getByRole("list", { name: "Areas" }).getByRole("link", { name: "Health", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Health" })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
  }
});

// Whether there is an Alert depends on how old the preview is, so none is
// expected here: the seeded Observations end on the day it was made. Not on the
// twin: a trend and its Baseline are made of the last 90 days, and after some
// weeks too few of the seeded values are among them.
test("a Parent sees a trend, of another kind and of a Child, and comes back to the same Health", { tag: "@fresh-seed" }, async ({ page }) => {
  const kinds = page.getByRole("group", { name: "Which kind" });
  await page.goto("/health");
  await page.getByRole("list", { name: "Latest" }).getByRole("link", { name: /^Pulse/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Pulse: \d+ Observations from .* The Baseline is \d+ to \d+ bpm\.$/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "Observations" }).getByRole("listitem")).toHaveCount(20);
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "A year" }).click();
  await kinds.getByRole("button", { name: "Blood pressure" }).click();
  await expect(page.getByRole("img", { name: /^Blood pressure: \d+ Observations .*upper .*, lower .* mmHg/ })).toBeVisible();

  await page.getByRole("group", { name: "Whose Health" }).getByRole("button", { name: "Robin" }).click();
  await kinds.getByRole("button", { name: "Height" }).click();
  await expect(page.getByRole("img", { name: /^Height: \d+ Observations .* cm/ })).toBeVisible();
  await expectPhoneLayout(page);
  await expect(page).toHaveURL(/\/health\/trends$/);
  await page.getByRole("link", { name: "Back to Health" }).click();
  await expect(page.getByRole("heading", { name: "Latest for Robin" })).toBeVisible();
});

test("a Parent adds a Visit, does not lose what they wrote about it on another page, and deletes it", async ({ page }) => {
  const said = (what: string) => page.getByRole("status").filter({ hasText: what });
  const who = `Dr. Example ${Date.now()}`;
  const coming = page.getByRole("list", { name: "Coming up" });
  await page.goto("/health");
  await page.getByRole("navigation", { name: "Pages of Health" }).getByRole("link", { name: "Visits" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Visits" })).toBeVisible();
  await page.getByRole("button", { name: "Add a Visit" }).click();
  const add = page.getByRole("form", { name: "Add a Visit" });
  await add.getByRole("combobox", { name: "What", exact: true }).selectOption({ label: "Dentist" });
  await add.getByLabel("With whom").fill(who);
  await add.getByLabel("When").fill(`${new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString().slice(0, 10)}T09:30`);
  await add.getByLabel("What came of it").fill("Made up.");
  await expectPhoneLayout(page);

  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Chores" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Chores" })).toBeVisible();
  await page.goBack();
  await expect(page.getByText("You wrote this and did not save it yet.")).toBeVisible();
  await expect(add.getByLabel("What came of it")).toHaveValue("Made up.");
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said("Visit added.")).toBeVisible();
  await expect(coming.getByRole("listitem").filter({ hasText: who })).toContainText("Made up.");
  await expectPhoneLayout(page);

  // The Health page says with whom and when, and not what was written.
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByRole("list", { name: "Visits" })).toBeVisible();
  await expect(page.getByText("Made up.")).toHaveCount(0);
  await page.getByRole("link", { name: "All Visits" }).click();
  await coming.getByRole("button", { name: new RegExp(`^Edit Dentist, ${who}`) }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("form", { name: "Edit a Visit" }).getByRole("button", { name: "Delete" }).click();
  await expect(said("Visit deleted.")).toBeVisible();
  await expect(page.getByText(who)).toHaveCount(0);
});

test("a Parent adds a Medication, marks a Dose, takes the mark back, and stops and deletes it", async ({ page }) => {
  const said = (what: string) => page.getByRole("status").filter({ hasText: what });
  const name = `Example ${Date.now()}`;
  // Where the Reminder of a Dose leads: the made-up ones have Reminders.
  await page.goto("/reminder");
  await expect(page).toHaveURL("/health/medications");
  await page.goto("/health");
  await page.getByRole("navigation", { name: "Pages of Health" }).getByRole("link", { name: "Medications" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Medications" })).toBeVisible();
  // The made-up Medications of the seed (convex/seedData.ts), due at some time of today.
  await expect(page.getByRole("list", { name: "Medications" }).getByText("Example tablet")).toBeVisible();
  // One of them is taken every other day.
  await expect(page.getByRole("list", { name: "Medications" }).getByText(/^Every other day \(.+, …\) at/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Doses today" })).toBeVisible();
  await expectPhoneLayout(page);

  await page.getByRole("button", { name: "Add a Medication" }).click();
  const add = page.getByRole("form", { name: "Add a Medication" });
  await add.getByLabel("Name").fill(name);
  await add.getByLabel("How much").fill("1 drop");
  await expect(add.getByLabel("Send a Reminder at each time")).toBeChecked();
  await expect(add.getByText("It can fail to arrive, so do not rely on it alone.")).toBeVisible();
  await add.getByLabel("Every other day").check();
  await expect(add.getByLabel("First day")).toHaveValue(/^\d{4}-\d\d-\d\d$/);
  await expect(add.getByText(/^Next Doses: today, then /)).toBeVisible();
  await expectPhoneLayout(page);
  await add.getByLabel("As needed").check();
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said("Medication added.")).toBeVisible();

  const row = page.getByRole("list", { name: "As needed" }).getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("None marked yet");
  // A press just after the rows moved does not count, so each is tried again.
  await expect(async () => {
    await row.getByRole("button", { name: /^Mark as taken/ }).click();
    await expect(row).toContainText(/Last one at .* by you/, { timeout: 2000 });
  }).toPass();
  await expectPhoneLayout(page);
  await expect(async () => {
    await row.getByRole("button", { name: /^Undo/ }).click();
    await expect(row).toContainText("None marked yet", { timeout: 2000 });
  }).toPass();

  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: `Edit ${name}` }).click();
  await page.getByRole("form", { name: "Edit a Medication" }).getByRole("button", { name: "Stop this Medication" }).click();
  await expect(said("Medication stopped.")).toBeVisible();
  await page.getByRole("button", { name: `Delete ${name}` }).click();
  await expect(said("Medication deleted.")).toBeVisible();
  await expect(page.getByText(name)).toHaveCount(0);
});

test("a Parent looks back at past Doses, and changes nothing there", async ({ page }) => {
  await page.goto("/health/medications");
  await page.getByRole("link", { name: "Past Doses" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Past Doses" })).toBeVisible();
  // The made-up Medications of the seed were taken for a month before it.
  const days = page.getByRole("list", { name: /^Doses, / });
  await expect(days.first()).toBeVisible();
  const before = await days.count();
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "Show older Doses" }).click();
  await expect(days.nth(before)).toBeVisible();
  await expect(days.last().getByRole("button")).toHaveCount(0);
  await expectPhoneLayout(page);
  await page.getByRole("link", { name: "Back to Medications" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Medications" })).toBeVisible();
});

test.describe("the Calendar", () => {
  // The made-up Events are by the clock of this place.
  test.use({ timezoneId: DEMO_CALENDAR_ZONE });

  test("a Parent goes through the weeks, and comes back from an Event to the week it is in", async ({ page }) => {
    await page.goto("/calendar");
    const name = page.getByRole("heading", { level: 2 });
    const week = page.getByRole("list", { name: /^The week, / });
    const key = page.getByRole("list", { name: "What is shown" });
    await expect(name).toHaveText(/^This week, /);
    await expect(key.getByRole("listitem")).toHaveText(["Family", "Parents", "Robin's band", "Chores"]);
    await expect(week.locator("[aria-current=date]")).toHaveCount(1);

    await page.getByRole("link", { name: "Next week" }).click();
    await expect(page).toHaveURL(/\/calendar\?week=\d{4}-\d\d-\d\d$/);
    await expect(name).not.toHaveText(/This week/);
    await expect(week.getByRole("link", { name: /^Budget evening 8:30 to 9:15\sPM Calendar: Parents$/ })).toBeVisible();
    await expect(week.getByRole("link", { name: /^Busy 12:00 to 1:00\sPM/ })).toBeVisible();
    await expect(page.getByText("Nobody may read this")).toHaveCount(0);
    await expectPhoneLayout(page);
    const [there, address] = [(await name.textContent())!, page.url()];

    // On two calendars, and in the week once.
    await week.getByRole("link", { name: /^Dinner at the neighbors'/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Dinner at the neighbors'" })).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: "Seen by" })).toHaveText([/Family\s+Seen by everyone/, /Parents\s+Seen by Parents only/]);
    expect(`${page.url()} ${await page.title()}`).not.toMatch(/dinner|neighbor/i);
    await expectPhoneLayout(page);
    await page.getByRole("link", { name: "Back to Calendar" }).click();
    await expect(name).toHaveText(there);
    await page.reload();
    await expect(name).toHaveText(there);
    expect(page.url()).toBe(address);

    // On a laptop the seven days are side by side.
    await page.setViewportSize({ width: 1280, height: 800 });
    const tops = await week.locator(".day").evaluateAll((days) => days.map((day) => day.getBoundingClientRect().top));
    expect([tops.length, new Set(tops).size]).toEqual([7, 1]);
    await expectPhoneLayout(page);

    await page.getByRole("link", { name: "Back to today" }).click();
    await expect(name).toHaveText(/^This week, /);
    await expect(name).toBeFocused();
  });
});

test("a Parent adds a Task, ticks it, takes that back, ticks it again, and deletes it", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Task.
  const title = `Return the ladder ${Date.now()}`;
  const said = (what: string) => page.getByRole("status").filter({ hasText: what });
  await page.goto("/");
  await openFromMore(page, "Tasks");
  // One of the made-up Tasks of the seed (convex/seedData.ts), late from the first day on.
  await expect(page.getByRole("list", { name: "Late" }).getByRole("link", { name: /^Renew the car insurance/ })).toBeVisible();

  const add = page.getByRole("form", { name: "Add a Task" });
  await add.getByRole("textbox", { name: "Add a Task" }).fill(title);
  await add.getByLabel("Who sees it").selectOption({ label: "Only me" });
  await add.getByLabel("Due (optional)").fill(new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString().slice(0, 10));
  await expectPhoneLayout(page);
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await expect(said(`“${title}” was added.`)).toBeVisible();

  const row = page.getByRole("list", { name: "Next 7 days" }).getByRole("listitem").filter({ hasText: title });
  await expect(row).toContainText("Only you");
  const box = row.getByRole("checkbox", { name: `Done: ${title}` });
  await tick(box);
  await expectPhoneLayout(page);
  await row.getByRole("button", { name: `Undo: ${title}` }).click();
  await expect(box).not.toBeChecked();
  await tick(box);
  // Its row stays for some seconds, with Undo, before it goes there.
  const done = page.getByRole("list", { name: "Done lately" }).getByRole("link", { name: new RegExp(`^${title}`) });
  await expect(done).toBeVisible({ timeout: 20_000 });
  await done.click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  expect(`${page.url()} ${await page.title()}`).not.toMatch(/ladder/i);
  await expectPhoneLayout(page);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(said(`“${title}” was deleted.`)).toBeVisible();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByRole("link", { name: new RegExp(`^${title}`) })).toHaveCount(0);
});

test("a Parent lets a Task repeat, ticks it, follows the next one, takes the tick back, skips one, and deletes all to come", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Task.
  const now = Date.now();
  const title = `Take the bins in ${now}`;
  const said = (what: string) => page.getByRole("status").filter({ hasText: what });
  // From one moment, so that a test that runs over midnight means the same days.
  const day = (days: number) => new Date(now + days * 24 * 60 * 60_000);
  // As a page writes a day that is more than one away.
  const words = (date: Date) => new RegExp(`${date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}\\b`);
  const fact = (name: string) => page.getByRole("main").locator("dl > div").filter({ has: page.getByText(name, { exact: true }) }).getByRole("definition");
  await page.goto("/tasks");
  const add = page.getByRole("form", { name: "Add a Task" });
  await add.getByRole("textbox", { name: "Add a Task" }).fill(title);
  await add.getByLabel("Who sees it").selectOption({ label: "Only me" });
  await add.getByLabel("Due (optional)").fill(day(3).toISOString().slice(0, 10));
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("list", { name: "Next 7 days" }).getByRole("link", { name: new RegExp(`^${title}`) }).click();

  await page.getByRole("button", { name: "Change" }).click();
  const form = page.getByRole("form", { name: "Change a Task" });
  await form.getByLabel("Repeats").selectOption({ label: "Every week" });
  // The days are there before it is saved.
  await expect(form.getByText(/^Once it is done, the next one is due/)).toContainText(words(day(10)));
  await expect(form.getByText(/^Once it is done, the next one is due/)).toContainText(words(day(17)));
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(fact("Repeats")).toHaveText("Every week");
  await expect(fact("The next one")).toHaveText(words(day(10)));
  await expectPhoneLayout(page);

  const box = page.getByRole("checkbox", { name: `Done: ${title}` });
  await tick(box);
  const next = fact("The next one").getByRole("link");
  await expect(next).toHaveText(words(day(10)));
  await page.getByRole("button", { name: `Undo: ${title}` }).click();
  await expect(box).not.toBeChecked();
  await expect(next).toHaveCount(0);
  await expect(fact("Repeats")).toHaveText("Every week");
  await tick(box);
  await next.click();
  await expect(fact("Due")).toHaveText(words(day(10)));
  await expect(box).not.toBeChecked();

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Skip this time" }).click();
  await expect(said("This one is left out.")).toBeVisible();
  await expect(fact("Due")).toHaveText(words(day(17)));
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { name: "This Task repeats. Which ones do you want to delete?" })).toBeFocused();
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "This one and all to come" }).click();
  await expect(said(`“${title}” was deleted.`)).toBeVisible();

  // The done one is left, a Task like any other, and goes too.
  const done = page.getByRole("list", { name: "Done lately" }).getByRole("link", { name: new RegExp(`^${title}`) });
  await done.click();
  await expect(fact("Repeats")).toHaveCount(0);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(said(`“${title}” was deleted.`)).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(`^${title}`) })).toHaveCount(0);
});

test("a Parent does not lose what they wrote about a Task on another page", async ({ page }) => {
  await page.goto("/tasks");
  await page.getByRole("link", { name: /^Birthday present for Alex/ }).click();
  await page.getByRole("button", { name: "Change" }).click();
  const form = page.getByRole("form", { name: "Change a Task" });
  await form.getByRole("button", { name: "Add a subtask" }).click();
  await expect(form.getByRole("textbox", { name: "Subtask 1" })).toBeFocused();
  await page.keyboard.type("Wrap it");
  await page.keyboard.press("Enter");
  await expect(form.getByRole("textbox", { name: "Subtask 2" })).toBeFocused();
  await form.getByLabel("Notes").fill("Made up.");
  await expectPhoneLayout(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Chores" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Chores" })).toBeVisible();
  await page.goBack();
  await expect(page.getByText("You wrote this and did not save it yet.")).toBeVisible();
  await expect(form.getByLabel("Notes")).toHaveValue("Made up.");
  await expect(form.getByRole("textbox", { name: "Subtask 1" })).toHaveValue("Wrap it");
  page.once("dialog", (dialog) => void dialog.accept());
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Change" })).toBeFocused();
});

test("a Parent makes a Project with sections, adds to it, ticks, finishes it, opens it again and deletes it", async ({ page }) => {
  // Previews keep their data between runs, so each run makes its own Project.
  const name = `Build a kennel ${Date.now()}`;
  const main = page.getByRole("main");
  const accept = () => page.once("dialog", (dialog) => void dialog.accept());
  await page.goto("/tasks");
  await page.getByRole("navigation", { name: "Tasks and Projects" }).getByRole("link", { name: "Projects" }).click();
  // The made-up Projects of the seed (convex/seedData.ts).
  await expect(page.getByRole("list", { name: "Projects" }).getByRole("link", { name: /^Alex's birthday .*Only you$/ })).toBeVisible();
  await expectPhoneLayout(page);

  await page.getByRole("button", { name: "New Project" }).click();
  const form = page.getByRole("form", { name: "New Project" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Who sees it").selectOption({ label: "Only me" });
  await form.getByRole("button", { name: "Add a section" }).click();
  await expect(form.getByRole("textbox", { name: "Section 1" })).toBeFocused();
  await page.keyboard.type("Saw");
  await page.keyboard.press("Enter");
  await expect(form.getByRole("textbox", { name: "Section 2" })).toBeFocused();
  await page.keyboard.type("Buy");
  await form.getByRole("button", { name: "Move section 2 up" }).click();
  await expect(form.getByRole("textbox", { name: "Section 1" })).toHaveValue("Buy");
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("link", { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Buy", "Saw"]);
  expect(`${page.url()} ${await page.title()}`).not.toMatch(/kennel/i);

  const add = page.getByRole("form", { name: "Add a Task" });
  for (const [title, section] of [["Four boards", "Buy"], ["Cut the roof", "Saw"]]) {
    await add.getByRole("textbox", { name: "Add a Task" }).fill(title);
    await add.getByLabel("Section").selectOption({ label: section });
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("list", { name: section }).getByRole("link", { name: new RegExp(`^${title}`) })).toBeVisible();
  }
  await expect(main).toContainText("Seen by: Only you · 0 of 2 done");
  await expectPhoneLayout(page);
  await tick(page.getByRole("checkbox", { name: "Done: Four boards" }));
  await expect(main).toContainText("1 of 2 done");

  accept();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("This Project is finished.")).toBeVisible();
  await expect(add).toHaveCount(0);
  await page.getByRole("button", { name: "Open again" }).click();
  await expect(add).toBeVisible();
  accept();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: `“${name}” was deleted.` })).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\/projects$/);
  await expect(page.getByRole("link", { name: new RegExp(`^${name}`) })).toHaveCount(0);
});

test("a Parent moves Tasks on the board of a Project by button, by keyboard and with a mouse, and finds the order again", async ({ page }) => {
  const name = `Tidy the garage ${Date.now()}`;
  await page.goto("/tasks/projects");
  await page.getByRole("button", { name: "New Project" }).click();
  const form = page.getByRole("form", { name: "New Project" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Who sees it").selectOption({ label: "Only me" });
  await form.getByRole("button", { name: "Add a section" }).click();
  await expect(form.getByRole("textbox", { name: "Section 1" })).toBeFocused();
  await page.keyboard.type("Sort");
  await page.keyboard.press("Enter");
  await expect(form.getByRole("textbox", { name: "Section 2" })).toBeFocused();
  await page.keyboard.type("Give away");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("link", { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.getByRole("button", { name: "Board", exact: true })).toHaveAttribute("aria-pressed", "true");
  const titles = (section: string) => page.getByRole("list", { name: section }).getByRole("link");
  const add = page.getByRole("form", { name: "Add a Task" });
  const added: RegExp[] = [];
  for (const title of ["Bikes", "Paint cans", "Old toys"]) {
    await add.getByRole("textbox", { name: "Add a Task" }).fill(title);
    await add.getByLabel("Section").selectOption({ label: "Sort" });
    await add.getByRole("button", { name: "Add", exact: true }).click();
    added.push(new RegExp(`^${title}`));
    await expect(titles("Sort")).toHaveText(added);
  }
  await expectPhoneLayout(page);

  // By keyboard: the focus stays, and what was done is said.
  const said = (text: string) => expect(page.getByRole("status").filter({ hasText: text })).toHaveCount(1);
  await page.getByRole("button", { name: "Move: Old toys" }).focus();
  await page.keyboard.press("Enter");
  const up = page.getByRole("group", { name: "Move “Old toys”" }).getByRole("button", { name: "Up" });
  await expect(up).toBeVisible();
  await expectPhoneLayout(page);
  await up.focus();
  await page.keyboard.press("Enter");
  await said("“Old toys” moved: 2 of 3 in “Sort”.");
  await expect(up).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(titles("Sort")).toHaveText([/^Old toys/, /^Bikes/, /^Paint cans/]);
  await expect(up).toHaveAttribute("aria-disabled", "true");

  // To another section, whose column is out of sight on a phone.
  await page.getByRole("button", { name: "Move to Give away" }).click();
  await said("“Old toys” moved: 1 of 1 in “Give away”.");
  await expect(titles("Give away")).toHaveText([/^Old toys/]);
  await expect(page.getByRole("button", { name: "Move: Old toys" })).toBeFocused();

  // With a mouse, below the one that is there.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.getByRole("link", { name: /^Bikes/ }).hover();
  await page.mouse.down();
  const other = (await page.getByRole("list", { name: "Give away" }).getByRole("listitem").boundingBox())!;
  await page.mouse.move(other.x + other.width / 2, other.y + other.height - 4, { steps: 8 });
  await page.mouse.up();
  await said("“Bikes” moved: 2 of 2 in “Give away”.");
  await expect(titles("Give away")).toHaveText([/^Old toys/, /^Bikes/]);
  await expect(page).toHaveURL(/\/tasks\/project\/[^/]+$/);

  await page.getByRole("button", { name: "Move: Bikes" }).click();
  await page.getByRole("button", { name: "Up", exact: true }).click();
  await expect(titles("Give away")).toHaveText([/^Bikes/, /^Old toys/]);
  // A move shows before it is saved. A new Task shows after that, and what is sent
  // first is saved first. It stands behind what has a place.
  await add.getByRole("textbox", { name: "Add a Task" }).fill("Spare tent");
  await add.getByLabel("Section").selectOption({ label: "Give away" });
  await add.getByRole("button", { name: "Add", exact: true }).click();
  const all = [/^Bikes/, /^Old toys/, /^Spare tent/];
  await expect(titles("Give away")).toHaveText(all);

  // The device knows that it was the board, and the list has the same order.
  await page.reload();
  await expect(titles("Give away")).toHaveText(all);
  await expect(page.getByRole("button", { name: "Board", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Move: / })).toHaveCount(0);
  await expect(titles("Give away")).toHaveText(all);

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: `“${name}” was deleted.` })).toBeVisible();
});

test("a Parent pastes a list, sees what comes of it, brings it in, and takes back what nobody has ticked since", async ({ page }) => {
  // Previews keep their data between runs, so each run brings in its own words.
  const run = Date.now();
  const [tape, rope, hooks] = [`Tape ${run}`, `Rope ${run}`, `Hooks ${run}`];
  const said = (what: string) => page.getByRole("status").filter({ hasText: what });
  await page.goto("/tasks");
  await page.getByRole("link", { name: "Bring in a list" }).click();
  const form = page.getByRole("form", { name: "Bring in a list" });
  await form.getByRole("textbox", { name: "Your list, one Task a line" }).fill(`- [ ] ${tape}\r\n\r\n- [ ] ${rope}\r\n- [x] Paint ${run}\r\n- [ ] ${hooks}\r\n- [ ] ${tape}`);
  const preview = form.getByRole("list", { name: "What comes in" });
  await expect(preview.getByRole("listitem")).toHaveText([`${tape}Without “- [ ]”`, `${rope}Without “- [ ]”`, `${hooks}Without “- [ ]”`]);
  await expect(form.getByRole("list", { name: "Left out" }).getByRole("listitem")).toHaveCount(3);
  await expect(form).toContainText("Seen by: Only you.");
  await expectPhoneLayout(page);
  // The button has this name once the page knows what is there already.
  await form.getByRole("button", { name: "Bring in 3 Tasks" }).click();
  await expect(said("3 Tasks came in.")).toBeVisible();

  // The same again adds nothing.
  await form.getByRole("textbox", { name: "Your list, one Task a line" }).fill(`${tape}\n${rope}\n${hooks}`);
  await expect(form.getByRole("status")).toHaveText("No Task in no Project");
  await form.getByRole("textbox", { name: "Your list, one Task a line" }).fill("");
  await expectPhoneLayout(page);

  await page.getByRole("navigation", { name: "Tasks and Projects" }).getByRole("link", { name: "Tasks" }).click();
  const list = page.getByRole("list", { name: "No date" });
  await expect(list.getByRole("link", { name: new RegExp(`^${tape}`) })).toBeVisible();
  await expect(list.getByRole("link", { name: new RegExp(`^${hooks}`) })).toBeVisible();
  await tick(page.getByRole("checkbox", { name: `Done: ${rope}` }));
  // Its row stays for some seconds, with Undo, before it goes there.
  const done = page.getByRole("list", { name: "Done lately" }).getByRole("link", { name: new RegExp(`^${rope}`) });
  await expect(done).toBeVisible({ timeout: 20_000 });

  await page.getByRole("link", { name: "Bring in a list" }).click();
  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    void dialog.accept();
  });
  // The newest one is the first.
  await page.getByRole("button", { name: /^Take it back: 3 Tasks/ }).first().click();
  await expect(said("2 Tasks were taken back. 1 stays.")).toBeVisible();
  expect(question).toContain("Delete 2 Tasks that came in with this list? 1 stays");

  await page.getByRole("navigation", { name: "Tasks and Projects" }).getByRole("link", { name: "Tasks" }).click();
  await expect(done).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(`^(Tape|Hooks) ${run}`) })).toHaveCount(0);
  await done.click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(said(`“${rope}” was deleted.`)).toBeVisible();
});

test("a Parent saves a Project as a template, starts another one from it, changes the template and deletes it", async ({ page }) => {
  const run = Date.now();
  const [name, packing, second] = [`Weekend at the lake ${run}`, `Lake packing ${run}`, `Another weekend ${run}`];
  const startsWith = (text: string) => new RegExp(`^${text}`);
  const main = page.getByRole("main");
  const status = (text: string) => page.getByRole("status").filter({ hasText: text });
  const deleteIt = async (gone: string) => {
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(status(`“${gone}” was deleted.`)).toBeVisible();
    await expect(page).toHaveURL(/\/tasks\/projects$/);
  };
  await page.goto("/tasks/projects");
  await page.getByRole("button", { name: "New Project" }).click();
  const form = page.getByRole("form", { name: "New Project" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Who sees it").selectOption({ label: "Only me" });
  await form.getByRole("button", { name: "Add a section" }).click();
  await expect(form.getByRole("textbox", { name: "Section 1" })).toBeFocused();
  await page.keyboard.type("Pack");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("link", { name: startsWith(name) }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  const add = page.getByRole("form", { name: "Add a Task" });
  for (const title of ["Swimsuits", "Towels", "Fill the tank"]) {
    await add.getByRole("textbox", { name: "Add a Task" }).fill(title);
    await add.getByLabel("Section").selectOption({ label: "Pack" });
    await add.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("list", { name: "Pack" }).getByRole("link", { name: startsWith(title) })).toBeVisible();
  }
  await tick(page.getByRole("checkbox", { name: "Done: Fill the tank" }));
  await expect(main).toContainText("1 of 3 done");

  // A Private Project gives a Private template, with what is done or without it.
  await page.getByRole("button", { name: "Save as a template" }).click();
  const save = page.getByRole("form", { name: "Save as a template" });
  await expect(save.getByLabel("Name of the template")).toHaveValue(name);
  await expect(save.getByLabel("Who sees it").getByRole("option")).toHaveText(["Only me"]);
  const withDone = save.getByRole("checkbox", { name: "Also the 1 done one" });
  const goesIn = save.getByRole("list", { name: "What goes in" }).getByRole("listitem");
  await expect(save.getByRole("status")).toHaveText("2 Tasks and 1 section go in.");
  await withDone.check();
  await expect(save.getByRole("status")).toHaveText("3 Tasks and 1 section go in.");
  await expect(goesIn).toHaveText([/^Swimsuits/, /^Towels/, /^Fill the tank/]);
  await expectPhoneLayout(page);
  await withDone.uncheck();
  await expect(goesIn).toHaveText([/^Swimsuits/, /^Towels/]);
  await save.getByLabel("Name of the template").fill(packing);
  await save.getByRole("button", { name: "Save" }).click();
  await expect(status(`Saved as the template “${packing}”.`)).toBeVisible();
  await deleteIt(name);

  // It is there without the Project that it came from.
  await page.getByRole("list", { name: "Templates" }).getByRole("link", { name: startsWith(packing) }).click();
  await expect(page.getByRole("heading", { level: 1, name: packing })).toBeVisible();
  await expect(page.getByRole("list", { name: "Pack" }).getByRole("listitem")).toHaveText(["Swimsuits", "Towels"]);
  expect(`${page.url()} ${await page.title()}`).not.toMatch(/lake|packing/i);
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "Start a Project from it" }).click();
  await expect(form.getByLabel("Start from").getByRole("option", { selected: true })).toHaveText(packing);
  await expect(form).toContainText("It gets 2 Tasks and the section Pack.");
  await form.getByLabel("Name").fill(second);
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(status(`“${second}” was added.`)).toBeVisible();

  // A change of the template changes no Project that was made from it.
  await page.getByRole("list", { name: "Templates" }).getByRole("link", { name: startsWith(packing) }).click();
  await page.getByRole("button", { name: "Change" }).click();
  const change = page.getByRole("form", { name: "Change a template" });
  await change.getByRole("group", { name: "Tasks in “Pack”" }).getByRole("button", { name: "Remove Task 2" }).click();
  await expectPhoneLayout(page);
  await change.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("list", { name: "Pack" }).getByRole("listitem")).toHaveText(["Swimsuits"]);
  await deleteIt(packing);
  await expect(page.getByRole("link", { name: startsWith(packing) })).toHaveCount(0);
  await page.getByRole("link", { name: startsWith(second) }).click();
  await expect(main).toContainText("Seen by: Only you · 0 of 2 done");
  await expect(page.getByRole("list", { name: "Pack" }).getByRole("link")).toHaveText([/^Swimsuits/, /^Towels/]);
  await deleteIt(second);
});

test("a Parent makes a Child's Task a Chore, cannot open the Task until the Chore is deleted, and deletes both", async ({ page }) => {
  const title = `Rake the leaves ${Date.now()}`;
  const main = page.getByRole("main");
  const status = (text: string) => page.getByRole("status").filter({ hasText: text });
  await page.goto("/tasks");
  await page.getByRole("button", { name: "Everyone's" }).click();
  const add = page.getByRole("form", { name: "Add a Task" });
  await add.getByRole("textbox", { name: "Add a Task" }).fill(title);
  // The form starts at whoever saw the last one that this browser added.
  await add.getByLabel("Who sees it").selectOption({ label: "Everyone" });
  await add.getByLabel("For").selectOption({ label: "Sam Example" });
  await add.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("list", { name: "No date" }).getByRole("link", { name: new RegExp(`^${title}`) }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  const address = page.url();

  const open = main.getByRole("button", { name: "Make it a Chore" });
  const form = main.getByRole("form", { name: "Make it a Chore" });
  await open.click();
  await expect(form.getByRole("heading", { name: "Make it a Chore" })).toBeFocused();
  await expect(form.getByLabel("Chore", { exact: true })).toHaveValue(title);
  await expect(form).toContainText("Sam Example does it, a Parent confirms it, and only then come the Points.");
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(open).toBeFocused();
  await open.click();
  await form.getByLabel("Points").fill("5");
  // It waits while its Parent looks something up elsewhere.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Chores" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Chores" })).toBeVisible();
  await page.goBack();
  await expect(form.getByText("You wrote this and did not save it yet.")).toBeVisible();
  await expect(form.getByLabel("Points")).toHaveValue("5");
  await expectPhoneLayout(page);
  const send = form.getByRole("button", { name: "Make it a Chore" });
  await expect(send).not.toHaveAttribute("aria-disabled", "true");
  await send.click();
  await expect(status(`“${title}” is a Chore now, for Sam Example: 5 Points once a Parent confirms it.`)).toBeVisible();
  await expect(main).toContainText("This Task is a Chore now. To have the Task back, delete the Chore first");
  const box = main.getByRole("checkbox", { name: `Done: ${title}` });
  await expect(box).toHaveCount(0);
  await expectPhoneLayout(page);

  await main.getByRole("link", { name: "Open the Chores" }).click();
  // What came of a press on it stands in the list too, and names it.
  const chore = page.getByRole("list", { name: "To do" }).getByRole("listitem").filter({ hasText: title, has: page.getByRole("button") });
  await expect(chore).toContainText("5 Points");
  await expect(chore).toContainText("Sam Example");
  page.once("dialog", (dialog) => void dialog.accept());
  await chore.getByRole("button", { name: "Delete" }).click();
  await expect(status(`${title} was deleted.`)).toBeFocused();
  await expect(chore).toHaveCount(0);

  await page.goto(address);
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).not.toBeChecked();
  await expect(open).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(status(`“${title}” was deleted.`)).toBeVisible();
});

test("a Parent adds two Items without leaving the field, gets one, takes that back, gets it again and is done shopping", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Items.
  const [name, other] = [`Walnuts ${Date.now()}`, `Hazelnuts ${Date.now()}`];
  await page.goto("/food/shopping");
  // One of the made-up Items of the seed (convex/seedData.ts).
  await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
  const field = page.getByRole("textbox", { name: "Add an Item" });
  await field.fill(name);
  await page.getByRole("textbox", { name: "Amount of the new Item (optional)" }).fill("2 bags");
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await page.keyboard.type(other);
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  const rowOf = (of: string, list = "To buy") => page.getByRole("list", { name: list }).getByRole("listitem").filter({ hasText: of });
  const [box, otherBox] = [name, other].map((of) => page.getByRole("checkbox", { name: `Got: ${of}` }));
  await expect(rowOf(name)).toContainText("2 bags");
  // Its box is there once it is saved.
  await expect(otherBox).toBeVisible();

  await tick(box);
  await expectPhoneLayout(page);
  await rowOf(name).getByRole("button", { name: `Undo: ${name}` }).click();
  await expect(box).not.toBeChecked();
  await tick(box);
  // Its row stays for some seconds, with Undo, before it leaves what is to buy.
  await expect(rowOf(name)).toHaveCount(0, { timeout: 20_000 });
  await page.getByRole("button", { name: "Show what is Got" }).click();
  await expect(rowOf(name, "Got")).toContainText("Got, just now");
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "Done shopping" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^\d+ Items? left the list\.$/ })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: `Got: ${name}` })).toHaveCount(0);

  await page.getByRole("button", { name: `Change ${other}` }).click();
  await page.getByRole("form", { name: `Change ${other}` }).getByRole("button", { name: "Take it off the list" }).click();
  // The form stands in the place of its box, so only the word says that it is off:
  // a page that is closed before leaves the Item there, and the list has room for 200.
  await expect(page.getByRole("status").filter({ hasText: `“${other}” is off the list.` })).toBeVisible();
  await expect(otherBox).toHaveCount(0);
  expect(`${page.url()} ${await page.title()}`).not.toMatch(/nuts/i);
});

test("a Parent moves an Item to another Aisle, where it is the next time too, and puts the Aisles in order", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Item.
  const name = `Pickled plums ${Date.now()}`;
  const rows = page.getByRole("list", { name: "To buy" }).getByRole("listitem");
  const change = page.getByRole("button", { name: `Change ${name}` });
  // The name of the Aisle that the Item stands under.
  const aisle = async () => {
    const texts = await rows.allTextContents();
    const at = texts.findIndex((text) => text.includes(name));
    const heads = await rows.evaluateAll((all) => all.map((row) => row.querySelector("h2")?.textContent ?? null));
    return heads.slice(0, at).filter((head) => head !== null).at(-1);
  };
  const add = async () => {
    await page.getByRole("textbox", { name: "Add an Item" }).fill(name);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(change).toBeVisible();
  };
  await page.goto("/food/shopping");
  // Of the made-up Items of the seed (convex/seedData.ts), one that the list of words knows.
  await expect(rows.getByRole("heading", { name: "Fruit and vegetables" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
  await add();
  // It goes there some seconds after the last one was added.
  await expect.poll(aisle, { timeout: 20_000 }).toBe("Other");
  await change.click();
  await expectPhoneLayout(page);
  await page.getByRole("group", { name: "Save it in another Aisle" }).getByRole("button", { name: "Frozen" }).click();
  await expect(page.getByRole("status").filter({ hasText: `“${name}” is under Frozen.` })).toBeVisible();
  await expect.poll(aisle, { timeout: 20_000 }).toBe("Frozen");

  // Got once, it is in its Aisle when it is needed again. Without "Done shopping",
  // which would take what another test just got off the list too.
  await tick(page.getByRole("checkbox", { name: `Got: ${name}` }));
  await expect(change).toHaveCount(0);
  await add();
  await expect(page.getByRole("status").filter({ hasText: `“${name}” is on the list, under Frozen.` })).toBeVisible();
  await expect.poll(aisle, { timeout: 20_000 }).toBe("Frozen");

  // It goes to its place and back, so that the next run finds the same order.
  await page.getByRole("button", { name: "Show the order of the Aisles" }).click();
  await page.getByRole("radio", { name: "Snacks and sweets" }).check();
  const names = page.getByRole("group", { name: "Aisle to move" }).getByRole("listitem");
  const before = await names.allTextContents();
  await page.getByRole("button", { name: "Move Snacks and sweets up" }).click();
  await expect(names).not.toHaveText(before);
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "Move Snacks and sweets down" }).click();
  await expect(names).toHaveText(before);
  await page.getByRole("button", { name: "Hide the order of the Aisles" }).click();

  await change.click();
  await page.getByRole("form", { name: `Change ${name}` }).getByRole("button", { name: "Take it off the list" }).click();
  // As above: the button is gone while the form is open.
  await expect(page.getByRole("status").filter({ hasText: `“${name}” is off the list.` })).toBeVisible();
  await expect(change).toHaveCount(0);
});

test("a Parent buys again what is bought often, by one press", async ({ page }) => {
  const box = page.getByRole("checkbox", { name: "Got: Coffee" });
  await page.goto("/food/shopping");
  await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
  const takeOff = async () => {
    await page.getByRole("button", { name: "Change Coffee" }).click();
    await page.getByRole("form", { name: "Change Coffee" }).getByRole("button", { name: "Take it off the list" }).click();
    await expect(page.getByRole("status").filter({ hasText: "“Coffee” is off the list." })).toBeVisible();
    await expect(box).toHaveCount(0);
  };
  // One of the made-up Items of the seed (convex/seedData.ts), off the list unless a
  // run before this one ended half way.
  if (await box.isVisible()) {
    await takeOff();
    await page.reload();
  }
  await page.getByRole("button", { name: "Buy again" }).click();
  // Left out, it is found again under what is offered.
  await page.getByRole("button", { name: "Leave out Coffee" }).click();
  await expect(page.getByRole("button", { name: "Offer Coffee again" })).toBeVisible();
  const showLeftOut = page.getByRole("button", { name: "Show what is left out" });
  // Closed and opened again, until the answer is from after it was saved.
  await expect(async () => {
    for (const isShown of [false, true]) {
      await page.getByRole("button", { name: "Buy again" }).click();
      await expect(page.getByRole("button", { name: "Buy again" })).toHaveAttribute("aria-expanded", String(isShown));
    }
    await expect(showLeftOut).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await showLeftOut.click();
  await page.getByRole("button", { name: "Offer Coffee again" }).click();
  await expect(page.getByRole("button", { name: "Leave out Coffee" })).toBeVisible();
  await page.getByRole("button", { name: "Add Coffee" }).click();
  await expect(page.getByRole("button", { name: "On the list: Coffee" })).toBeVisible();
  await expect(box).toBeVisible();
  await expectPhoneLayout(page);
  // It leaves the list for the next run.
  await takeOff();
  await expect(page.getByRole("button", { name: "Add Coffee" })).toBeVisible();
});

test("a Parent pastes a list for the shop, sees what comes of it and takes it back", async ({ page }) => {
  // Previews keep their data between runs, so each run brings in its own words.
  const run = Date.now();
  await page.goto("/food/shopping");
  await page.getByRole("link", { name: "Paste a list" }).click();
  const form = page.getByRole("form", { name: "Paste a list" });
  await form.getByRole("textbox", { name: "Your list, one Item a line" }).fill(`- 2 l juice ${run}\r\n- Seeds ${run}, 3\r\n- oranges, 4\r\n- [x] Paint ${run}`);
  await expect(form.getByRole("list", { name: "What comes on the list" }).getByRole("listitem")).toHaveText([`juice ${run}2 l · Without “-”`, `Seeds ${run}3 · Without “-”`]);
  await expect(form.getByRole("list", { name: "Left out" }).getByRole("listitem")).toHaveCount(2);
  await expectPhoneLayout(page);
  // The button has this name once the page knows what is there already.
  await form.getByRole("button", { name: "Put 2 Items on the list" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 Items came on the list." })).toBeVisible();
  await expectPhoneLayout(page);

  await page.getByRole("link", { name: "Go to the Shopping List" }).click();
  await expect(page.getByRole("checkbox", { name: `Got: juice ${run}` })).toBeVisible();
  await page.getByRole("link", { name: "Paste a list" }).click();
  await page.getByRole("button", { name: "Take them back" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 Items of your list are off the Shopping List again." })).toBeVisible();
  await page.getByRole("link", { name: "Back to Shopping List" }).click();
  await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: new RegExp(`${run}`) })).toHaveCount(0);
});

test("a Parent types a Recipe, finds it by an Ingredient, puts what is not at home on the Shopping List and takes it back", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Recipe.
  const run = Date.now();
  const name = `Barley soup ${run}`;
  await page.goto("/food/shopping");
  await page.getByRole("link", { name: "Recipes" }).click();
  await page.getByRole("button", { name: "New Recipe" }).click();
  const form = page.getByRole("form", { name: "New Recipe" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("For how many (optional)").fill("4");
  await form.getByLabel("Ingredients, one a line").fill(`2 cups barley ${run}, rinsed\n1 lemon ${run}\n3 oranges\n\nFor the top:\nSalt ${run} to taste`);
  await form.getByLabel("Steps").fill("Boil the barley.\nServe it warm.");
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: `“${name}” was added.` })).toBeVisible();
  // Only the page has its name, not the address or the history of the browser.
  expect(page.url()).not.toContain("Barley");
  expect(await page.title()).not.toContain("Barley");
  await expectPhoneLayout(page);

  await page.getByRole("link", { name: "Back to Recipes" }).click();
  await page.getByRole("searchbox", { name: "Find a Recipe" }).fill(`lemon ${run}`);
  const rows = page.getByRole("list", { name: "Recipes" }).getByRole("listitem");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("In the Ingredients");
  await expectPhoneLayout(page);
  await rows.getByRole("link").click();

  await page.getByRole("link", { name: "Put it on the Shopping List" }).click();
  // Oranges are one of the made-up Items of the seed (convex/seedData.ts).
  await expect(page.getByRole("list", { name: "Ingredients" }).getByRole("listitem").filter({ hasText: "Oranges" })).toContainText("On the list already");
  await expect(page.getByRole("button", { name: "Put 3 Items on the list" })).toBeVisible();
  await tick(page.getByRole("checkbox", { name: `At home: Salt ${run}` }));
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "Put 2 Items on the list" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 Items came on the list." })).toBeVisible();
  await expectPhoneLayout(page);

  await page.getByRole("link", { name: "Go to the Shopping List" }).click();
  const box = (item: string) => page.getByRole("checkbox", { name: `Got: ${item} ${run}` });
  await expect(box("barley")).toBeVisible();
  await expect(box("lemon")).toBeVisible();
  await expect(box("Salt")).toHaveCount(0);
  await page.goBack();
  await page.getByRole("button", { name: "Take them back" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 Items of the Recipe are off the Shopping List again." })).toBeVisible();

  await page.getByRole("link", { name: "Back to Recipe" }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: `The Recipe “${name}” was deleted.` })).toBeVisible();
  await page.getByRole("link", { name: "Shopping List", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: new RegExp(`${run}`) })).toHaveCount(0);
});

// No test depends on a site outside, and only "Convex's cloud reads the page behind a
// link" has one read: this answers the app's question for a page in the place of the
// backend, over the same socket. How a page is read is in
// convex/lib/readPage.test.ts, and what it says in convex/lib/recipePage.test.ts.
async function answerForPage(page: Page, recipe: Record<"name" | "servings" | "time" | "link" | "ingredients" | "steps", string>): Promise<unknown[]> {
  const asked: unknown[] = [];
  await page.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
    const backend = socket.connectToServer();
    socket.onMessage((message) => {
      const { type, udfPath, requestId, args } = JSON.parse(String(message)) as { type: string; udfPath?: string; requestId?: number; args?: unknown[] };
      if (type !== "Action" || udfPath !== "recipePages:read") return backend.send(message);
      asked.push(args?.[0]);
      socket.send(JSON.stringify({ type: "ActionResponse", requestId, success: true, result: { recipe }, logLines: [] }));
    });
  });
  return asked;
}

test("a Parent writes a Note, reads it, deletes it, and brings it back on a page that knows nothing of it", async ({ page }) => {
  // Previews keep their data between runs, so each run writes its own Note.
  const title = `Boiler ${Date.now()}`;
  await page.goto("/more");
  await page.getByRole("main").getByRole("link", { name: /^Notes\b/ }).click();
  await page.getByRole("button", { name: "New Note" }).click();
  const form = page.getByRole("form", { name: "New Note" });
  await expect(form.getByText("Not for passwords or door codes.")).toBeVisible();
  await form.getByLabel("Title").fill(title);
  // The key on a phone's keyboard does not add the Note before its writer saw who reads it.
  await form.getByLabel("Title").press("Enter");
  await expect(form.getByLabel("Text")).toBeFocused();
  await form.getByLabel("Text").fill("When it drips:\n- Close the red valve\n- The bucket is in the shed");
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByText("Seen by: Everyone")).toBeVisible();
  await expect(page.getByRole("heading", { name: "When it drips" })).toBeVisible();
  // Only the page has its title, not the address or the history of the browser.
  expect(page.url()).not.toContain("Boiler");
  expect(await page.title()).not.toContain("Boiler");
  await expectPhoneLayout(page);

  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Deleted. You can undo it here for 10 minutes." })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(`^${title}`) })).toHaveCount(0);
  await expectPhoneLayout(page);
  await page.reload();
  await page.getByRole("button", { name: `Undo: bring “${title}” back` }).click();
  await expect(page.getByRole("status").filter({ hasText: `“${title}” is back.` })).toBeVisible();
  await page.getByRole("link", { name: new RegExp(`^${title}`) }).click();
  await expect(page.getByText("The bucket is in the shed")).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText(`You deleted “${title}”.`)).toBeVisible();
});

test("a Parent has the form of a Recipe filled in from a link, checks it and adds it", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Recipe.
  const name = `Leek pie ${Date.now()}`;
  const link = "https://www.example.com/a-page-with-a-long-name/leek-pie";
  const asked = await answerForPage(page, { name, servings: "4 servings", time: "1 h 30 min", link, ingredients: "2 leeks\n½ cup milk\n\nFor the top:\n1 egg", steps: "Line a tin.\nBake it." });
  await page.goto("/food/recipes");
  await page.getByRole("button", { name: "New Recipe" }).click();
  const form = page.getByRole("form", { name: "New Recipe" });
  await form.getByLabel("Link (optional)").fill(`${link}?utm_source=mail`);
  await form.getByRole("button", { name: "Read it" }).click();
  await expect(form.getByRole("status").filter({ hasText: "Filled in from example.com." })).toBeVisible();
  expect(asked).toEqual([{ link: `${link}?utm_source=mail` }]);
  await expect(form.getByLabel("Name")).toHaveValue(name);
  await expect(form.getByLabel("How long (optional)")).toHaveValue("1 h 30 min");
  await expectPhoneLayout(page);

  // It is for the Member to check, so what they change is what is kept.
  await form.getByLabel("Steps").fill("Bake it until it is brown.");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByText("For 4 servings · 1 h 30 min")).toBeVisible();
  await expect(page.getByRole("list", { name: "Steps" }).getByRole("listitem")).toHaveText(["Bake it until it is brown."]);
  await expect(page.getByRole("link", { name: "From example.com" })).toHaveAttribute("href", link);
  await expectPhoneLayout(page);

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: `The Recipe “${name}” was deleted.` })).toBeVisible();
});

test("a link whose page cannot be read says so in the form, where the Recipe can be pasted", async ({ page }) => {
  await page.goto("/food/recipes");
  await page.getByRole("button", { name: "New Recipe" }).click();
  const form = page.getByRole("form", { name: "New Recipe" });
  await form.getByLabel("Link (optional)").fill("http://example.com/pie");
  await form.getByRole("button", { name: "Read it" }).click();
  await expect(form.getByRole("alert")).toHaveText("A link begins with https:// and the name of a site");

  // The backend itself looks for this one, and no name that ends so is ever there. It
  // has another word for a Member who had it read many pages today, as this one can have.
  const link = "https://kitchen.invalid/pie";
  await form.getByLabel("Link (optional)").fill(link);
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByRole("button", { name: "Read it" }).click();
  // Longer than the ten seconds that the backend gives a page.
  await expect(form.getByRole("alert")).toHaveText(/^This page could not be read\. Paste the Recipe instead\.$|^You had 20 pages read today/, { timeout: 20_000 });
  await expect(form.getByLabel("Link (optional)")).toHaveValue(link);
  await expect(form.getByLabel("Ingredients, one a line")).toBeEditable();
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  for (const width of [320, 375, 1024]) {
    await page.setViewportSize({ width, height: 812 });
    await expectPhoneLayout(page);
  }
  page.once("dialog", (dialog) => void dialog.accept());
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "New Recipe" })).toBeVisible();
});

// What the backend itself says about the page, next to what the form makes of it: to the
// form, no answer at all is a page that could not be read.
type AnswerForPage = { success: boolean; result?: { recipe: unknown; title?: string } };
function hearAnswerForPage(page: Page): () => AnswerForPage | undefined {
  let asked: number | undefined;
  let answer: AnswerForPage | undefined;
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const { type, udfPath, requestId } = JSON.parse(String(payload)) as { type: string; udfPath?: string; requestId?: number };
      if (type === "Action" && udfPath === "recipePages:read") asked = requestId;
    });
    socket.on("framereceived", ({ payload }) => {
      const { type, requestId, ...said } = JSON.parse(String(payload)) as AnswerForPage & { type: string; requestId?: number };
      if (type === "ActionResponse" && requestId === asked) answer = said;
    });
  });
  return () => answer;
}

// The way out to a page (ADR-0017) in the one place that nothing else tests. The page is
// the one that is kept for examples (https://www.iana.org/help/example-domains). It is
// not ours, so when it is not read the test is skipped, with a warning in the run.
test("Convex's cloud reads the page behind a link", { tag: "@preview" }, async ({ page, baseURL }) => {
  test.skip(new URL(baseURL!).hostname === "localhost", "A backend on this machine is not Convex's cloud");
  test.setTimeout(60_000);
  const answer = hearAnswerForPage(page);
  await page.goto("/food/recipes");
  await page.getByRole("button", { name: "New Recipe" }).click();
  const form = page.getByRole("form", { name: "New Recipe" });
  await form.getByLabel("Link (optional)").fill("https://example.com/");
  await form.getByRole("button", { name: "Read it" }).click();

  // Longer than the ten seconds that the backend gives a page.
  await expect.poll(answer, { message: "the backend answers", timeout: 20_000 }).toMatchObject({ success: true, result: { recipe: null } });
  const isRead = answer()?.result?.title !== "";
  await expect(form.getByRole("alert")).toHaveText("This page could not be read. Paste the Recipe instead.");
  await expect(form.getByLabel("Name")).toHaveValue(isRead ? "Example Domain" : "");

  // The form is free again, and nothing of it is kept.
  page.once("dialog", (dialog) => void dialog.accept());
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "New Recipe" })).toBeVisible();

  test.info().annotations.push(
    isRead
      ? { type: "notice", description: "The backend read https://example.com/ and found its title." }
      : { type: "warning", description: "The backend could not read https://example.com/. That is the site's fault, or the way out to a page does not work in Convex's cloud." },
  );
  test.skip(!isRead, "https://example.com/ was not read");
});

test("a Recipe and what it needs stay whole when text is twice as large", async ({ page }) => {
  await page.goto("/food/recipes");
  // One of the made-up Recipes of the seed (convex/seedData.ts).
  await page.getByRole("link", { name: /^Red lentil soup/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Steps" })).toBeVisible();
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const checkEachWidth = async () => {
    for (const width of [320, 375, 1024]) {
      await page.setViewportSize({ width, height: 812 });
      await expectPhoneLayout(page);
    }
  };
  await checkEachWidth();
  await page.getByRole("link", { name: "Put it on the Shopping List" }).click();
  // The page before has a list of that name too.
  await expect(page.getByRole("heading", { level: 1, name: "What is at home?" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Ingredients" })).toBeVisible();
  await checkEachWidth();
});

test.describe("the Meal Plan", () => {
  // The made-up Meals are by the days of UTC.
  test.use({ timezoneId: "UTC" });

  test("Home says what there is for dinner, and leads to it", async ({ page }) => {
    await page.goto("/");
    // After dinner it is about tomorrow.
    const line = page.getByRole("main").getByRole("link", { name: new RegExp(`^(Tonight|Tomorrow): ${MADE_UP_DINNER}`) });
    await expect(line).toBeVisible();
    await expectPhoneLayout(page);
    const dish = await dinnerIn(line);
    await line.click();
    await expect(page.getByRole("heading", { level: 2, name: dish })).toBeVisible();
  });

  test("a Parent plans dinners one after the other, moves one onto another by keyboard, and takes each change back", async ({ page }) => {
    // Days that no other test plans. One that a failed run planned is not asked about again.
    const from = new Date(Date.now() + 21 * 24 * 60 * 60_000).toISOString().slice(0, 10);
    const run = Date.now();
    const [tacos, dumplings] = [`Tacos ${run}`, `Dumplings ${run}`];
    const day = page.getByRole("heading", { level: 2 });
    const said = (text: string) => page.getByRole("status").filter({ hasText: text });
    const undo = page.getByRole("button", { name: "Undo" });
    await page.goto(`/food/plan/week?from=${from}`);
    await expect(page.getByRole("button", { name: /^Red lentil soup/ })).toBeVisible();
    await expectPhoneLayout(page);

    // Two in own words, without leaving the field.
    const first = (await day.textContent())!;
    await page.getByRole("textbox", { name: "A Recipe, or your own words" }).fill(tacos);
    await page.keyboard.press("Enter");
    await expect(day).not.toHaveText(first);
    const second = (await day.textContent())!;
    await page.keyboard.type(dumplings);
    await page.keyboard.press("Enter");
    await expect(day).not.toHaveText(second);
    const third = (await day.textContent())!;
    await expect(said(`Dinner on ${second}: ${dumplings}.`)).toBeVisible();

    // One by a press, which is taken back: the day is asked about again.
    await page.getByRole("button", { name: /^Red lentil soup/ }).click();
    await expect(day).not.toHaveText(third);
    await expect(said(`Dinner on ${third}: Red lentil soup.`)).toBeVisible();
    await expectPhoneLayout(page);
    await undo.click();
    await expect(day).toHaveText(third);
    await expect(said("Taken back.")).toBeVisible();

    await page.goto(`/food/plan?week=${from}`);
    const link = (name: string) => page.getByRole("link", { name });
    await expect(link(tacos)).toBeVisible();
    await expect(link(dumplings)).toBeVisible();
    await expectPhoneLayout(page);
    const places = [await link(tacos).getAttribute("href"), await link(dumplings).getAttribute("href")];

    await link(tacos).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: first })).toBeVisible();
    await page.getByRole("button", { name: "Move to another day" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: `Move ${tacos} to` })).toBeFocused();
    await expectPhoneLayout(page);
    await page.getByRole("button", { name: `Swaps with ${dumplings}` }).focus();
    await page.keyboard.press("Enter");
    await expect(said(`${tacos} moved to ${second}, and ${dumplings} to ${first}.`)).toBeVisible();
    await expect(link(tacos)).toHaveAttribute("href", places[1]!);
    await expect(link(dumplings)).toHaveAttribute("href", places[0]!);
    await undo.click();
    await expect(said("Taken back.")).toBeVisible();
    await expect(link(tacos)).toHaveAttribute("href", places[0]!);
    await expect(link(dumplings)).toHaveAttribute("href", places[1]!);

    await link(dumplings).click();
    await page.getByRole("button", { name: "Take it off the plan" }).click();
    await expect(link(tacos)).toBeVisible();
    await expect(link(dumplings)).toHaveCount(0);
    await undo.click();
    await expect(link(dumplings)).toBeVisible();
    for (const name of [dumplings, tacos]) {
      await link(name).click();
      await page.getByRole("button", { name: "Take it off the plan" }).click();
      await expect(said(`${name} is off the plan`)).toBeVisible();
      await expect(link(name)).toHaveCount(0);
      // It is gone for good once the way back is there.
      await expect(undo).toBeVisible();
    }
  });

  test("a Parent puts what two Meals need on the Shopping List, but for what is at home, and takes it back", async ({ page }) => {
    // Previews keep their data between runs, so each run has its own Recipe.
    const run = Date.now();
    const name = `Harvest bowl ${run}`;
    const dates = [inDays(10), inDays(11)];
    await planRecipe(page, { name, servings: "2 to 8", ingredients: `1 cup farro ${run}, rinsed\n2 lb squash ${run}\nSalt ${run}` }, dates);
    await page.goto("/food/plan");
    await page.getByRole("link", { name: "Add what we need to the list" }).click();
    await chooseOnly(page, name, 2);
    await expect(page.getByRole("heading", { level: 2, name: "For these 2 Meals" })).toBeVisible();
    await expect(page.getByRole("list", { name: "The Meals" }).getByText("As in the Recipe for 2 to 8")).toHaveCount(2);
    const things = page.getByRole("list", { name: "Ingredients" }).getByRole("listitem");
    await expect(things).toHaveCount(3);
    await expect(things.filter({ hasText: "farro" })).toContainText("2 cups");
    await expect(things.filter({ hasText: "squash" })).toContainText("4 lb");
    await expectPhoneLayout(page);
    await page.getByRole("button", { name: "Show which Meal wants what" }).click();
    await expect(things.filter({ hasText: "farro" })).toContainText(`${name}: 1 cup`);
    await expectPhoneLayout(page);
    await tick(page.getByRole("checkbox", { name: `At home: Salt ${run}` }));
    await page.getByRole("button", { name: "Put 2 Items on the list" }).click();
    await expect(page.getByRole("status").filter({ hasText: "These 2 Meals are done. 2 Items came on the list." })).toBeVisible();
    await expect(page.getByText(/^On the list already: /)).toContainText(name);
    await expectPhoneLayout(page);

    await page.getByRole("link", { name: "Go to the Shopping List" }).click();
    const onList = page.getByRole("list", { name: "To buy" }).getByRole("listitem").filter({ hasText: `${run}` });
    await expect(onList).toHaveCount(2);
    await expect(onList.filter({ hasText: "farro" })).toContainText("2 cups");
    await page.goBack();
    await page.getByRole("button", { name: "Take that back" }).click();
    await expect(page.getByRole("status").filter({ hasText: "2 Items of these Meals are off the Shopping List again." })).toBeVisible();
    await expect(page.getByText(/^On the list already: /).filter({ hasText: name })).toHaveCount(0);
    await takeOffAndDelete(page, name, dates);
    await page.goto("/food/shopping");
    await expect(page.getByRole("checkbox", { name: "Got: Oranges" })).toBeVisible();
    await expect(page.getByRole("checkbox", { name: new RegExp(`${run}`) })).toHaveCount(0);
  });
});

test("a Parent leaves a Family Meeting out and has it after all, and moves the Meetings to another day and back", async ({ page }) => {
  await page.goto("/meetings");
  const card = page.getByRole("heading", { level: 2, name: "Next Family Meeting" }).locator("..");
  // The made-up Family meets on Sundays at five (convex/seedData.ts), and a run that broke
  // off may have left another day.
  const setDay = async (weekday: string, time: string) => {
    await card.getByRole("link", { name: "Change the day" }).click();
    const form = page.getByRole("form", { name: "Day of the Meeting" });
    await form.getByLabel("Every").selectOption({ label: weekday });
    await form.getByLabel("At", { exact: true }).fill(time);
    await expect(form.getByText(new RegExp(`^The next one would be ${weekday}`))).toBeVisible();
    await expectPhoneLayout(page);
    await form.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status").filter({ hasText: "The day of the Family Meeting is saved." })).toBeVisible();
  };
  await setDay("Saturday", "10:30");
  await expect(card).toContainText(/Saturday, .+, 10:30\sAM/);
  await setDay("Sunday", "17:00");
  await expect(card).toContainText(/Sunday, .+, 5:00\sPM/);

  const next = await card.getByRole("paragraph").first().innerText();
  await card.getByRole("button", { name: "Leave this one out" }).click();
  const leftOut = card.getByRole("list", { name: "Left out" }).getByRole("listitem");
  await expect(leftOut).toHaveCount(1);
  await expect(card.getByRole("paragraph").first()).not.toHaveText(next);
  await expectPhoneLayout(page);
  await leftOut.getByRole("button", { name: /^Have it after all/ }).click();
  await expect(leftOut).toHaveCount(0);
  expect(await card.getByRole("paragraph").first().innerText()).toBe(next);
});

// These check the page; family.spec.ts makes and decides a real Proposal.
test("a Parent sees the Proposals waiting for a Parent", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Proposals" }).click();
  await expect(page.getByRole("heading", { name: "Waiting for a Parent" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Yours and your Agent's" })).toBeVisible();
  await expectPhoneLayout(page);
});

test("a Parent cannot add an email address already in the Family", async ({ page }) => {
  await page.goto("/family");
  const form = page.getByRole("form", { name: "Add a Member" });
  await form.getByLabel("Name").fill("Robin again");
  await form.getByLabel("Email address").fill("robin@example.org");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(form.getByRole("alert")).toContainText("already exists");
});

// Previews have no Worker, so the Family page says so and offers no check.
test("a Parent is told that no Worker is set up", async ({ page }) => {
  await page.goto("/family");
  await expect(page.getByText("No Worker is set up for this Family yet. docs/guides/worker.md says how.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Check the Worker" })).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: /AI Work (is|are) waiting/ })).toHaveCount(0);
  await expectPhoneLayout(page);
});
