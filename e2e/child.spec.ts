import { MADE_UP_DINNER } from "./dinner";
import { expectOneLook, watchLook } from "./look";
import { openFromMore } from "./navigate";
import { expect, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";

test("a Child picks a theme, and sees it from the first frame of a reload", async ({ page }) => {
  await page.goto("/");
  await openFromMore(page, "Theme");
  const own = page.getByRole("group", { name: "Your theme" });
  try {
    await own.getByRole("radio", { name: "Rooms" }).check();
    await expect(page.getByText("Your theme is Rooms.")).toBeVisible();
    await expectPhoneLayout(page);
    await watchLook(page);
    await page.reload();
    await expect(own.getByRole("radio", { name: "Rooms" })).toBeChecked();
    await expect(page.getByRole("group", { name: "The Family's theme" })).toHaveCount(0);
    await expectOneLook(page, "light", "rooms");
  } finally {
    // The next test with this account finds it without a theme of its own.
    await own.getByRole("radio", { name: "The Family's theme" }).check();
    await expect(page.getByText(/^You have the Family's theme/)).toBeVisible();
  }
});

test("a Child sees who is in the Family but no email addresses", async ({ page }) => {
  await page.goto("/family");
  const members = page.getByRole("list", { name: "Members" });
  await expect(members.getByText("Pat Example")).toBeVisible();
  await expect(members.getByText("robin@example.org")).toHaveCount(0);
  await expect(page.getByRole("form", { name: "Add a Member" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await expectPhoneLayout(page);
});

test("a Child cannot set Access", async ({ page }) => {
  await page.goto("/family");
  await expect(page.getByRole("list", { name: "Members" }).getByText("Pat Example")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Access/ })).toHaveCount(0);
  await page.goto("/access");
  await expect(page.getByText("Only a Parent sets Access.")).toBeVisible();
});

test("a Child reads of their own Agent alone, and of no way to connect one", async ({ page }) => {
  await page.goto("/");
  await openFromMore(page, "Your Agent");
  const main = page.getByRole("main");
  await expect(main.getByText("Your Agent can do nothing: it is Off in every Area.")).toBeVisible();
  await expect(main.getByText("Ask a Parent about it.")).toBeVisible();
  await expect(main.getByRole("heading", { level: 2 })).toHaveCount(1);
  await expect(main.getByRole("textbox")).toHaveCount(0);
  await expectPhoneLayout(page);
});

test("a Child's Home shows their Chores and Points, and nothing only a Parent decides", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main.getByText(/^You have \d+ Points?\.$/)).toBeVisible();
  await expect(main.getByRole("heading", { name: "Your Chores" })).toBeVisible();
  await expect(main.getByRole("list", { name: "Areas" }).getByRole("link")).toHaveCount(8);
  await expect(main.getByRole("heading", { name: "Waiting for you" })).toHaveCount(0);
  await expect(main.getByText(/to confirm|to give/)).toHaveCount(0);
  await expectPhoneLayout(page);
  await main.getByRole("link", { name: "All Chores" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Chores" })).toBeVisible();
});

test("a Child sees their own Proposals but none waiting for a Parent", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Proposals" }).click();
  await expect(page.getByRole("heading", { name: "Yours and your Agent's" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Waiting for a Parent" })).toHaveCount(0);
  await expectPhoneLayout(page);
});

// On the preview too: its keys, its Family, and how Vercel serves the service worker.
test("a Child finds where to turn notifications on for their device", { tag: "@preview" }, async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Notifications on this device" }).click();
  // Previews have VAPID keys as preview defaults, and scripts/e2e/local.mjs makes a
  // pair, so push is set up.
  await expect(page.getByText(/^Notifications are (on|off) for/)).toHaveText("Notifications are off for this device.");
  // Headless Chromium reports notifications as denied even when granted, so
  // the page shows where to allow them instead of the button.
  await expect(page.getByRole("button", { name: "Turn on for this device" }).or(page.getByText(/Allow them in the device's settings/))).toBeVisible();
  await expectPhoneLayout(page);
  // The service worker is served as a script, not the app's page. The fetch
  // runs in the page so it carries the Vercel bypass header (page.request
  // skips the page's routes).
  const worker = await page.evaluate(async () => {
    const response = await fetch("/sw.js");
    return { type: response.headers.get("content-type") ?? "", text: await response.text() };
  });
  expect(worker.type).toContain("javascript");
  expect(worker.text).toContain("showNotification");
});

test("a Child settles their Reminders of Tasks, and finds them so after a reload", async ({ page }) => {
  await page.goto("/notifications");
  const tasks = page.getByRole("region", { name: "Tasks" });
  const morning = tasks.getByRole("checkbox", { name: "In the morning, how many are due that day" });
  const atTime = tasks.getByRole("checkbox", { name: "When a Task with a time is due" });
  const time = tasks.getByLabel("Time in the morning");
  const saved = tasks.getByRole("status").filter({ hasText: "Saved." });
  // No device of a preview can turn them on.
  await expect(tasks.getByText(/^None of your devices has notifications on yet/)).toBeVisible();
  await expect(tasks.getByRole("checkbox", { name: "When someone gives you a Task" })).toBeChecked();
  try {
    // A preview keeps its data between runs, so these may be on already.
    await morning.check();
    await time.selectOption({ value: "390" });
    await atTime.check();
    await expect(saved).toBeVisible();
    await expectPhoneLayout(page);
    await page.reload();
    await expect(time).toHaveValue("390");
    await expect(atTime).toBeChecked();
    await expect(tasks.getByRole("checkbox", { name: "Show the titles of the Tasks" })).not.toBeChecked();
  } finally {
    await morning.uncheck();
    await atTime.uncheck();
    await expect(saved).toBeVisible();
  }
  await expect(time).toHaveCount(0);
});

test("a Child turns on the Reminder of the Family Meeting, and finds it so after a reload", async ({ page }) => {
  await page.goto("/meetings");
  await page.getByRole("link", { name: "Reminder before the Meeting" }).click();
  const meeting = page.getByRole("region", { name: "Family Meeting" });
  const before = meeting.getByRole("checkbox", { name: "About an hour before the Meeting" });
  const saved = meeting.getByRole("status").filter({ hasText: "Saved." });
  const noDevice = meeting.getByText(/^None of your devices has notifications on yet/);
  await expect(before).not.toBeChecked();
  await expect(noDevice).toHaveCount(0);
  try {
    await before.check();
    await expect(saved).toBeVisible();
    // No device of a preview can turn notifications on.
    await expect(noDevice).toBeVisible();
    await expectPhoneLayout(page);
    await page.reload();
    await expect(before).toBeChecked();
  } finally {
    await before.uncheck();
    await expect(saved).toBeVisible();
  }
  // What the notice opens: the agenda, or the Meeting of another test that is under way.
  await page.goto("/meetings/today");
  await expect(page).toHaveURL(/\/meetings(\/now)?$/);
});

test("a Child logs a Workout, sees it in their history and deletes it", async ({ page }) => {
  const title = `Leg day ${Date.now()}`;
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Training" }).click();
  await page.getByRole("button", { name: "Log a Workout" }).click();
  const form = page.getByRole("form", { name: "Log a Workout" });
  await form.getByLabel("Workout", { exact: true }).fill(title);
  await form.getByRole("button", { name: "Add an Exercise", exact: true }).click();
  await form.getByLabel("Exercise", { exact: true }).fill("Barbell Squat");
  const sets = form.getByRole("list", { name: "Sets of Barbell Squat" });
  await sets.getByLabel("Reps").fill("5");
  await sets.getByLabel("kg").fill("40");
  await form.getByRole("button", { name: "Add a Set" }).click();
  await expectPhoneLayout(page);
  // A Set takes one line, its remove button at the end.
  const reps = (await sets.getByLabel("Reps").first().boundingBox())!;
  const remove = (await sets.getByRole("button", { name: "Remove Set 1" }).boundingBox())!;
  expect(remove.x).toBeGreaterThan(reps.x + reps.width);
  expect(remove.y).toBeLessThan(reps.y + reps.height);
  await form.getByRole("button", { name: "Log", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText(`${title} was saved.`);
  const item = page.getByRole("listitem").filter({ hasText: title });
  await expect(item.getByText("2 × 5 at 40 kg")).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  await item.getByRole("button", { name: "Delete" }).press("Enter");
  // It stands in the list, where the Workout was, and the keyboard goes on from there.
  const deleted = page.getByRole("list", { name: "Workouts" }).getByRole("status");
  await expect(deleted).toHaveText(`${title} was deleted.`);
  await expect(deleted).toBeFocused();
  await expect(item.getByRole("button", { name: "Delete" })).toHaveCount(0);
});

test("a Child sees their own Health, no one else's, and only asks to delete", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("main").getByRole("list", { name: "Areas" }).getByRole("link", { name: /^Health/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Health" })).toBeVisible();
  // The made-up Observations of the seed (convex/seedData.ts).
  await expect(page.getByRole("list", { name: "Latest" }).getByText("Weight")).toBeVisible();
  await expect(page.getByRole("group", { name: "Whose Health" })).toHaveCount(0);
  await expect(page.getByText("Whoever runs this app for the Family can read everything in it")).toBeVisible();
  await expectPhoneLayout(page);
  await page.getByRole("list", { name: "History" }).getByRole("button", { name: /^Edit Weight/ }).first().click();
  const form = page.getByRole("form", { name: "Edit Weight" });
  await expect(form.getByRole("button", { name: "Ask a Parent to delete it" })).toBeVisible();
  await expect(form.getByText("It stays here until a Parent says yes.")).toBeVisible();
  await expectPhoneLayout(page);
});

// Not on the twin: a Height is drawn for the last year, and the seeded ones get older.
test("a Child sees the trend of their own Height, and no one else's", { tag: "@fresh-seed" }, async ({ page }) => {
  await page.goto("/health");
  await page.getByRole("list", { name: "Latest" }).getByRole("link", { name: /^Height/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Trends" })).toBeVisible();
  await expect(page.getByRole("img", { name: /^Height: \d+ Observations / })).toBeVisible();
  await expect(page.getByRole("group", { name: "Whose Health" })).toHaveCount(0);
  await expectPhoneLayout(page);
});

test("a Child sees the Family's Events, and nothing of the Parents' calendar or of Robin's", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("main").getByRole("list", { name: "Areas" }).getByRole("link", { name: /^Calendar/ }).click();
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page).toHaveURL(/\?week=/);
  const week = page.getByRole("list", { name: /^The week, / });
  // On the Parents' calendar too, which they are not told.
  await expect(week.getByRole("link", { name: /^Dinner at the neighbors' .*Calendar: Family$/ })).toBeVisible();
  await expect(week.getByRole("link", { name: /^Recycling goes out/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "What is shown" }).getByRole("listitem")).toHaveText(["Family", "Chores"]);
  await expect(page.getByRole("main").getByText(/Parents|Budget evening|Busy|band/i)).toHaveCount(0);
  await expectPhoneLayout(page);
});

test("a Child sees their Tasks and the Family's, nothing of the Parents', and asks to change one of a Parent", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("main").getByRole("list", { name: "Areas" }).getByRole("link", { name: /^Tasks/ }).click();
  // The made-up Tasks of the seed (convex/seedData.ts).
  await expect(page.getByRole("link", { name: /^Practice the class speech Only you and your Parents$/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Your Chores" })).toBeVisible();
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "Everyone's" }).click();
  await expect(page.getByRole("link", { name: /^Fix the bike light/ })).toBeVisible();
  await expect(page.getByRole("main").getByText(/insurance|birthday|boat|plumber|The Parents/i)).toHaveCount(0);
  await expectPhoneLayout(page);

  await page.getByRole("link", { name: /^Water the plants/ }).click();
  await expect(page.getByRole("button", { name: "Ask a Parent to delete it" })).toBeVisible();
  await page.getByRole("button", { name: "Change" }).click();
  const form = page.getByRole("form", { name: "Change a Task" });
  await expect(form.getByRole("button", { name: "Send to a Parent" })).toBeVisible();
  await expect(form.getByLabel("Who sees it")).toHaveCount(0);
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Change" })).toBeFocused();
});

test("a Child sees the Family's Project and no sign of a Parent's Private one, and adds to it", async ({ page }) => {
  await page.goto("/tasks/projects");
  // The made-up Projects of the seed (convex/seedData.ts).
  await expect(page.getByRole("list", { name: "Projects" }).getByRole("link", { name: /^Paint the shed/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "New Project" })).toBeVisible();
  await expectPhoneLayout(page);
  await expect(page.getByRole("main").getByText(/birthday|Only/i)).toHaveCount(0);

  await page.getByRole("link", { name: /^Paint the shed/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Paint the shed" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Do" }).getByRole("link", { name: /^Sand the door/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask a Parent to finish it" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask a Parent to delete it" })).toBeVisible();
  await expectPhoneLayout(page);
  // Their own is added at once, for nobody else.
  const add = page.getByRole("form", { name: "Add a Task" });
  await add.getByRole("textbox", { name: "Add a Task" }).fill("Made up");
  await expect(add.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  await add.getByLabel("For").selectOption({ label: "Anyone" });
  await expect(add.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  await expect(add.getByText("Seen by: Everyone").last()).toBeVisible();
  await add.getByRole("textbox", { name: "Add a Task" }).fill("");

  // A Task in it leads back to it.
  await page.getByRole("link", { name: /^Sand the door/ }).click();
  await page.getByRole("link", { name: "Back to Project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Paint the shed" })).toBeVisible();
});

test("a Child adds to the Shopping List, and changes and takes off only what they added", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Item.
  const name = `Raisins ${Date.now()}`;
  await page.goto("/");
  await page.getByRole("main").getByRole("list", { name: "Areas" }).getByRole("link", { name: /^Food/ }).click();
  // Of the made-up Items of the seed (convex/seedData.ts), the first is this Child's.
  await expect(page.getByRole("button", { name: "Change Strawberry jam" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Got: Dish soap" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Change Dish soap" })).toHaveCount(0);
  // The order of the Aisles is a Parent's.
  await expect(page.getByRole("button", { name: "Show the order of the Aisles" })).toHaveCount(0);
  await expectPhoneLayout(page);

  await page.getByRole("textbox", { name: "Add an Item" }).fill(name);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: `Change ${name}` }).click();
  const form = page.getByRole("form", { name: `Change ${name}` });
  await form.getByLabel("Amount (optional)").fill("a big box");
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Save" }).click();
  const row = page.getByRole("list", { name: "To buy" }).getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("a big box");
  await row.getByRole("button", { name: `Change ${name}` }).click();
  await form.getByRole("button", { name: "Take it off the list" }).click();
  await expect(page.getByRole("status").filter({ hasText: `“${name}” is off the list.` })).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("a Child adds a Recipe of their own, changes and deletes it, and asks a Parent about another one", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Recipe.
  const name = `Popcorn ${Date.now()}`;
  await page.goto("/food/recipes");
  // One of the made-up Recipes of the seed (convex/seedData.ts), which is a Parent's.
  await page.getByRole("link", { name: /^Red lentil soup/ }).click();
  await expect(page.getByRole("button", { name: "Ask a Parent to delete it" })).toBeVisible();
  await page.getByRole("button", { name: "Change" }).click();
  const change = page.getByRole("form", { name: "Change a Recipe" });
  await expect(change.getByRole("button", { name: "Send to a Parent" })).toBeVisible();
  await expectPhoneLayout(page);
  await change.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("link", { name: "Back to Recipes" }).click();
  await page.getByRole("button", { name: "New Recipe" }).click();
  const form = page.getByRole("form", { name: "New Recipe" });
  await form.getByLabel("Name").fill(name);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.getByRole("button", { name: "Change" }).click();
  await change.getByLabel("Ingredients, one a line").fill("1 cup corn");
  await change.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "1 cup corn" })).toBeVisible();
  await expectPhoneLayout(page);

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: `The Recipe “${name}” was deleted.` })).toBeVisible();
});

test.describe("the Meal Plan", () => {
  // The made-up Meals are by the days of UTC.
  test.use({ timezoneId: "UTC" });

  test("a Child wishes for a Meal and takes that back, and asks a Parent about one that is planned", async ({ page }) => {
    const name = `Waffles ${Date.now()}`;
    await page.goto("/food/plan");
    const wishes = page.getByRole("list", { name: "Wishes" });
    await page.getByRole("textbox", { name: "A Meal that you wish for" }).fill(name);
    await page.keyboard.press("Enter");
    const own = wishes.getByRole("listitem").filter({ hasText: name });
    await expect(own).toContainText("Your Wish");
    await expect(page.getByRole("link", { name: "Plan the week" })).toHaveCount(0);
    await expectPhoneLayout(page);
    await own.getByRole("button", { name: `Take back the Wish for ${name}` }).click();
    await expect(page.getByRole("status").filter({ hasText: `The Wish for “${name}” is gone.` })).toBeVisible();
    await expect(own).toHaveCount(0);

    // One that a Parent planned.
    await page.getByRole("link", { name: new RegExp(`^${MADE_UP_DINNER}`) }).first().click();
    await expect(page.getByText("A Parent looks at it first.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ask a Parent to take it off the plan" })).toBeVisible();
    await expectPhoneLayout(page);
  });
});

test("a Child writes for the Family Meeting, changes it, gives it to the Parents alone and takes it off, by keyboard", async ({ page }) => {
  // Previews keep their data between runs, so each run writes its own.
  const text = `More pancakes ${Date.now()}`;
  await page.goto("/");
  await page.getByRole("main").getByRole("list", { name: "Areas" }).getByRole("link", { name: /^Meetings/ }).click();
  const list = page.getByRole("list", { name: "On the agenda" }).getByRole("listitem");
  // One of the made-up Agenda Items of the seed (convex/seedData.ts), of the other Child.
  const other = list.filter({ hasText: "Whose turn is it to pick the movie?" });
  await expect(other).toBeVisible();
  await expect(other.getByRole("button")).toHaveCount(0);
  await expect(page.getByText("half an hour later on Fridays")).toHaveCount(0);
  await expectPhoneLayout(page);

  // Enter sends nothing: it goes to the two buttons that say who sees it.
  await page.getByRole("textbox", { name: "What do you want to talk about?" }).fill(text);
  await expect(page.getByRole("button", { name: "Add it for everyone" })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Add it for everyone" })).toBeFocused();
  await page.keyboard.press("Enter");
  const row = list.filter({ hasText: text });
  await expect(row).toContainText("Yours: the others see no name");
  // Said under the buttons, and neither that nor its undo is behind the tabs.
  const writing = page.getByRole("form", { name: "Put something on the agenda" });
  await expect(writing.getByRole("status").filter({ hasText: "It is on the agenda." })).toBeInViewport();
  const undo = (await writing.getByRole("button", { name: "Take it off again" }).boundingBox())!;
  const tabs = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
  expect(undo.y + undo.height).toBeLessThanOrEqual(tabs.y);

  await row.getByRole("button", { name: "Options" }).press("Enter");
  await row.getByRole("button", { name: "Change it" }).press("Enter");
  const form = page.getByRole("form", { name: "Change what you wrote" });
  await expect(form.getByRole("textbox")).toBeFocused();
  await form.getByRole("textbox").fill(`${text} on Sundays`);
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Save, only the Parents see it" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Saved. Only the Parents see it." })).toBeVisible();
  await expect(page.getByText(text)).toHaveCount(0);

  await page.getByRole("button", { name: "Show: Between you and the Parents" }).press("Enter");
  const mine = page.getByRole("list", { name: "The Parents first" }).getByRole("listitem").filter({ hasText: `${text} on Sundays` });
  await expect(mine).toContainText("Yours: the Parents see that it is from you");
  await expectPhoneLayout(page);
  await mine.getByRole("button", { name: /ptions$/ }).first().waitFor();
  if ((await mine.getByRole("group", { name: "Options" }).count()) === 0) await mine.getByRole("button", { name: "Options" }).press("Enter");
  await mine.getByRole("button", { name: "Take it off" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "It is off the agenda." })).toBeVisible();
  await expect(mine).toHaveCount(0);
});

test("a Child is not asked for the day of the Family Meeting", async ({ page }) => {
  await page.goto("/meetings/day");
  await expect(page.getByText("Only a Parent sets the day of the Family Meeting.")).toBeVisible();
  await expect(page.getByRole("form")).toHaveCount(0);
});

test("a Child sees their Visits, and sends each change to a Parent first", async ({ page }) => {
  await page.goto("/health/visits");
  await expect(page.getByRole("heading", { level: 1, name: "Visits" })).toBeVisible();
  // The made-up Visits of the seed (convex/seedData.ts).
  await expect(page.getByRole("list", { name: "Earlier" }).getByText("Yearly check-up. All well.")).toBeVisible();
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "Add a Visit" }).click();
  const form = page.getByRole("form", { name: "Add a Visit" });
  await expect(form.getByRole("button", { name: "Send to a Parent" })).toBeVisible();
  await expect(form.getByText("Nothing changes until a Parent says yes.")).toBeVisible();
  await expect(form.getByLabel("Whose")).toHaveCount(0);
  await expectPhoneLayout(page);
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Add a Visit" })).toBeFocused();
});

test("a Child sees their Medications, and sends each change to a Parent first", async ({ page }) => {
  await page.goto("/health/medications");
  await expect(page.getByRole("heading", { level: 1, name: "Medications" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Doses today" })).toBeVisible();
  await expectPhoneLayout(page);
  await page.getByRole("button", { name: "Edit Example syrup" }).click();
  const form = page.getByRole("form", { name: "Edit a Medication" });
  await expect(form.getByLabel("Send a Reminder at each time")).toBeChecked();
  await form.getByLabel("How much").fill("2 spoons");
  await expect(form.getByText("It starts the day after a Parent says yes.")).toBeVisible();
  await expect(form.getByRole("button", { name: "Send to a Parent" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Ask a Parent to stop it" })).toBeVisible();
  await expectPhoneLayout(page);
  page.once("dialog", (dialog) => void dialog.accept());
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Edit Example syrup" })).toBeFocused();
});

test("a Child has no Activity", async ({ page }) => {
  await page.goto("/more");
  await expect(page.getByRole("main").getByRole("link", { name: /^Family/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^(Activity|Access)/ })).toHaveCount(0);
  await expectPhoneLayout(page);
  await page.goto("/activity");
  await expect(page.getByText("Only Parents see the Family's Activity.")).toBeVisible();
});
