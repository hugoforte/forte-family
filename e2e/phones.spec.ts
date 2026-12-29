import type { Page } from "@playwright/test";
import { dinnerIn, MADE_UP_DINNER } from "./dinner";
import { expect, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";
import { tick } from "./tick";

// What has to hold on every phone: each project of playwright.config.ts that runs
// this file is one. The other specs use a phone of 375 by 812.

// Each page by its address and its heading.
const FOR_BOTH = [
  ["/more", "More"],
  ["/chores", "Chores"],
  ["/chores/rewards", "Rewards"],
  ["/training", "Training"],
  ["/health", "Health"],
  ["/calendar", "Calendar"],
  ["/tasks", "Tasks"],
  ["/food/shopping", "Shopping List"],
  ["/food/paste", "Paste a list"],
  ["/food/recipes", "Recipes"],
  ["/food/plan", "Meal Plan"],
  ["/food/plan/list", "What is at home?"],
  ["/meetings", "Meetings"],
  ["/meetings/now", "Family Meeting"],
  ["/meetings/parts", "What the Meeting shows"],
  ["/notes", "Notes"],
  ["/proposals", "Proposals"],
  ["/theme", "Theme"],
  ["/agent", "Your Agent"],
] as const;
const PAGES = {
  parent: [
    ["/", "Hi, Pat"],
    ...FOR_BOTH,
    ["/health/medications", "Medications"],
    ["/tasks/projects", "Projects"],
    ["/food/plan/week", "Plan the week"],
    ["/meetings/day", "Day of the Meeting"],
    // It is closed until somebody opens it.
    ["/meetings/parents", "Meetings"],
    ["/family", "Family"],
    ["/access", "Access"],
    ["/activity", "Activity"],
    ["/notifications", "Notifications"],
  ],
  child: [["/", "Hi, Sam"], ...FOR_BOTH, ["/meetings/parents", "Page not found"]],
} as const;

// Goes to a page as the app's own links do. A page load asks the backend for
// everything around the page again, and Convex counts each question.
async function goInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    window.history.pushState({}, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

const textSize = (page: Page, size: "100%" | "200%") => page.evaluate((to) => document.documentElement.style.setProperty("font-size", to, "important"), size);

// The page with this heading, once its content is in.
async function expectPage(page: Page, heading: string | RegExp): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
  await expect(page.getByText("Loading…")).toHaveCount(0);
  await expectPhoneLayout(page);
  await textSize(page, "200%");
  await expectPhoneLayout(page);
  await textSize(page, "100%");
}

for (const who of ["parent", "child"] as const) {
  test.describe(`a ${who === "parent" ? "Parent" : "Child"}`, () => {
    test.use({ signedInAs: who });

    test("opens every page, also with text twice as large, and none scrolls sideways", async ({ page }) => {
      await page.goto("/");
      for (const [path, heading] of PAGES[who]) {
        await test.step(path, async () => {
          await goInApp(page, path);
          await expectPage(page, heading);
        });
      }
    });

    // They have no address that a list can hold: a Recipe's has its ID.
    test("opens a Recipe, what it needs and its form, also with text twice as large, and none scrolls sideways", async ({ page }) => {
      await page.goto("/food/recipes");
      // One of the made-up Recipes of the seed (convex/seedData.ts), which no test changes.
      await page.getByRole("link", { name: /^Red lentil soup/ }).tap();
      await expect(page.getByRole("heading", { level: 2, name: "Steps" })).toBeVisible();
      await expectPage(page, "Red lentil soup");
      // From the Ingredients to the steps and back, by the two buttons over the tabs.
      for (const part of ["Steps", "Ingredients", "Steps"]) {
        await page.getByRole("group", { name: "Go to" }).getByRole("button", { name: part }).tap();
        const start = page.getByRole("heading", { level: 2, name: part });
        await expect(start).toBeFocused();
        await expect(start).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole("list", { name: part, exact: true }).getByRole("listitem").first()).toBeInViewport({ ratio: 1 });
      }
      await page.getByRole("link", { name: "Put it on the Shopping List" }).tap();
      await expect(page.getByRole("button", { name: /^Put \d+ Items on the list$/ })).toBeVisible();
      await expectPage(page, "What is at home?");
      await page.getByRole("link", { name: "Back to Recipe" }).tap();
      await page.getByRole("button", { name: "Change" }).tap();
      await expectPage(page, "Change a Recipe");
      await page.getByRole("button", { name: "Cancel" }).tap();
      await expect(page.getByRole("heading", { level: 2, name: "Steps" })).toBeVisible();
    });

    test("opens the form of a new Recipe and gives it a link that is none, also with text twice as large, and it does not scroll sideways", async ({ page }) => {
      await page.goto("/food/recipes");
      await page.getByRole("button", { name: "New Recipe" }).tap();
      const form = page.getByRole("form", { name: "New Recipe" });
      // It loads until the list says who may have a page read.
      await expect(form.getByRole("button", { name: "Read it" })).toBeVisible();
      await expectPage(page, "New Recipe");
      // Refused in the form, so no page is read.
      const link = form.getByLabel("Link (optional)");
      await link.fill(`http://example.com/${"a-long-name-".repeat(10)}`);
      await form.getByRole("button", { name: "Read it" }).tap();
      await expect(form.getByRole("alert")).toHaveText("A link begins with https:// and the name of a site");
      await expectPage(page, "New Recipe");
      await link.fill("");
      await form.getByRole("button", { name: "Cancel" }).tap();
      await expect(page.getByRole("button", { name: "New Recipe" })).toBeVisible();
    });

    test("opens a Note, what is not for everyone and the form of a new one, also with text twice as large, and none scrolls sideways", async ({ page }) => {
      await page.goto("/notes");
      await page.getByRole("button", { name: "Show: Not for everyone" }).tap();
      // Made-up Notes of the seed (convex/seedData.ts), which no test changes.
      await expect(page.getByRole("link", { name: who === "parent" ? /^What the plumber said/ : /^Books I want to read/ })).toBeVisible();
      await expectPage(page, "Notes");
      await page.getByRole("link", { name: /^For the sitter/ }).tap();
      await expect(page.getByText("The spare blankets are in the hall closet.")).toBeVisible();
      await expectPage(page, "For the sitter");
      await page.getByRole("link", { name: "Back to Notes" }).tap();
      await page.getByRole("button", { name: "New Note" }).tap();
      const form = page.getByRole("form", { name: "New Note" });
      await expect(form.getByRole("button", { name: "Add", exact: true })).toBeVisible();
      await expect(form.getByText(/^Alex Example.* can read it\. So can whoever joins the Family later\.$/)).toBeVisible();
      // The warning, which stops nothing, and a line with no place to break.
      await form.getByLabel("Text").fill(`Password: ${"example-".repeat(12)}7`);
      await expect(form.getByRole("status").filter({ hasText: "This looks like a password or a code." })).toBeVisible();
      await expectPage(page, "New Note");
      await form.getByLabel("Text").fill("");
      await form.getByRole("button", { name: "Cancel" }).tap();
      await expect(page.getByRole("button", { name: "New Note" })).toBeVisible();
    });

    test("opens a past Meeting and what was said in it, also with text twice as large, and it does not scroll sideways", async ({ page }) => {
      await page.goto("/meetings");
      await page.getByRole("button", { name: "Show: Past Meetings" }).tap();
      // The made-up one of the seed, which no test changes: others come and go before it.
      await page.locator("a[href^='/meetings/past/']").last().tap();
      await page.getByRole("button", { name: "Show: What we talked about" }).tap();
      await expect(page.getByText("We keep no words of this.")).toBeVisible();
      await expectPage(page, "Family Meeting");
      // What a Parent alone can do there, and the form of a line.
      if (who === "parent") {
        await page.getByRole("button", { name: "Change a line" }).first().tap();
        await page.getByRole("button", { name: "Change", exact: true }).first().tap();
        await expect(page.getByRole("textbox", { name: "The line" })).toBeVisible();
        await expectPage(page, "Family Meeting");
        await page.getByRole("button", { name: "Cancel" }).tap();
      }
    });

    test("opens the week ahead on the agenda, also with text twice as large, and it does not scroll sideways", async ({ page }) => {
      await page.goto("/meetings");
      await page.getByRole("button", { name: "Show: The week ahead" }).tap();
      // The made-up Shopping List always has something. Another test turns the Tasks off for a
      // moment.
      await expect(page.getByRole("heading", { level: 3, name: "Shopping List" })).toBeVisible();
      await expect(page.getByRole("list", { name: "Meals" }).getByText(new RegExp(MADE_UP_DINNER)).first()).toBeVisible();
      await expectPage(page, "Meetings");
    });

    if (who === "parent")
      test("opens the Parents' Meeting and what was said in the last one, also with text twice as large, and it does not scroll sideways", async ({ page }) => {
        await page.goto("/meetings");
        await page.getByRole("button", { name: "Show: For the Parents first" }).tap();
        await page.getByRole("link", { name: "Parents' Meeting" }).tap();
        await page.getByRole("button", { name: "Show it" }).tap();
        await expect(page.getByRole("heading", { level: 2, name: "What waits for it" })).toBeVisible();
        await expectPage(page, "Parents' Meeting");
        await page.getByRole("button", { name: "Show: Past Meetings" }).tap();
        // The made-up one of the seed, which no test changes: others come and go before it.
        await page.getByRole("list", { name: "Past Meetings" }).getByRole("link").last().tap();
        await page.getByRole("button", { name: "Show: What we talked about" }).tap();
        await expect(page.getByText("Pocket money from the new year on").first()).toBeVisible();
        await expectPage(page, "Parents' Meeting");
      });

    test.describe("on the Meal Plan", () => {
      // The made-up Meals are by the days of UTC.
      test.use({ timezoneId: "UTC" });

      test("opens a Meal, the days it can move to and who eats, also with text twice as large, and none scrolls sideways", async ({ page }) => {
        await page.goto("/food/plan");
        const planned = page.getByRole("link", { name: new RegExp(`^${MADE_UP_DINNER}`) }).first();
        const dish = await dinnerIn(planned);
        await planned.tap();
        const isDay = /^[A-Z][a-z]+day, [A-Z][a-z]+ \d+$/;
        await expect(page.getByRole("heading", { level: 2, name: dish })).toBeVisible();
        await expectPage(page, isDay);
        for (const [button, there] of [
          ["Move to another day", page.getByRole("list", { name: "Days" })],
          ["Choose something else", page.getByRole("list", { name: "What there is to choose from" }).getByRole("button", { name: /^Sheet-pan chicken/ })],
          ["Who eats", page.getByRole("checkbox", { name: "Sam Example" })],
        ] as const) {
          await page.getByRole("button", { name: button }).tap();
          await expect(there).toBeVisible();
          await expectPage(page, isDay);
          await page.getByRole("button", { name: "Cancel" }).tap();
        }
      });

      test("chooses the Meals that go on the Shopping List, also with text twice as large, and none scrolls sideways", async ({ page }) => {
        await page.goto("/food/plan");
        await page.getByRole("link", { name: "Add what we need to the list" }).tap();
        // A made-up Meal of the seed (convex/seedData.ts), which no test changes. The twin has
        // one more from each day that it ran.
        await expect(page.getByRole("list", { name: "The Meals" }).getByRole("listitem").filter({ hasText: "Sheet-pan chicken" }).first()).toContainText("For 7: 1 3/4 times the Recipe for 4");
        await page.getByRole("button", { name: "Show which Meal wants what" }).tap();
        await expectPage(page, "What is at home?");
        await page.getByRole("button", { name: "Choose the Meals" }).tap();
        await expect(page.getByRole("checkbox", { name: /Sheet-pan chicken/ }).first()).toBeChecked();
        await expectPage(page, "What is at home?");
      });
    });
  });
}

test.describe("with text twice as large", () => {
  test.use({ signedInAs: "parent" });

  test("a Parent adds an Item, gets it and takes it off", async ({ page }) => {
    const name = `Almonds ${Date.now()}`;
    await page.goto("/food/shopping");
    await textSize(page, "200%");
    const box = page.getByRole("checkbox", { name: `Got: ${name}` });
    await page.getByRole("textbox", { name: "Add an Item" }).fill(name);
    await page.getByRole("button", { name: "Add", exact: true }).tap();
    await expect(box).toBeVisible();
    await expectPhoneLayout(page);
    await tick(box);
    await expectPhoneLayout(page);
    await page.getByRole("button", { name: `Undo: ${name}` }).tap();
    await expect(box).not.toBeChecked();
    await page.getByRole("button", { name: `Change ${name}` }).tap();
    await page.getByRole("form", { name: `Change ${name}` }).getByRole("button", { name: "Take it off the list" }).tap();
    await expect(page.getByText(`“${name}” is off the list.`)).toBeVisible();
    await expect(box).toHaveCount(0);
  });

  test("a Parent writes a Note with a title and a link that have no place to break, changes it and deletes it", async ({ page }) => {
    const run = Date.now();
    // Without a capital letter: the twin keeps no data that looks like a token.
    const title = `${"dishwasherfilter".repeat(4)}${run}`;
    const link = `https://example.com/${"a-long-name-".repeat(15)}`;
    await page.goto("/notes");
    await textSize(page, "200%");
    await page.getByRole("button", { name: "New Note" }).tap();
    const form = page.getByRole("form", { name: "New Note" });
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("Text").fill(`The filter:\n- Under the lower rack\n${link}`);
    await expectPhoneLayout(page);
    await form.getByRole("button", { name: "Add", exact: true }).tap();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    // Text stays text: nothing in it can be pressed.
    await expect(page.getByText(link)).toBeVisible();
    await expect(page.getByRole("link", { name: link })).toHaveCount(0);
    await expectPhoneLayout(page);
    await page.getByRole("button", { name: "Change", exact: true }).tap();
    await expect(page.getByRole("form", { name: "Change a Note" })).toBeVisible();
    await expectPhoneLayout(page);
    await page.getByRole("button", { name: "Cancel" }).tap();
    await page.getByRole("button", { name: "Delete", exact: true }).tap();
    await expect(page.getByText(`You deleted “${title}”.`)).toBeVisible();
    await expectPhoneLayout(page);
    await expect(page.getByRole("link", { name: title })).toHaveCount(0);
  });

  test("a Parent writes something for the Family Meeting, opens its options and takes it off", async ({ page }) => {
    const text = `Who waters the plants in the summer ${Date.now()}`;
    await page.goto("/meetings");
    await textSize(page, "200%");
    await page.getByRole("textbox", { name: "What do you want to talk about?" }).fill(text);
    await page.getByRole("button", { name: "Add it for everyone" }).tap();
    const row = page.getByRole("list", { name: "On the agenda" }).getByRole("listitem").filter({ hasText: text });
    await expect(row).toBeVisible();
    await expectPhoneLayout(page);
    await row.getByRole("button", { name: "Options" }).tap();
    await expectPhoneLayout(page);
    await row.getByRole("button", { name: "Change it" }).tap();
    await expectPhoneLayout(page);
    await page.getByRole("form", { name: "Change what you wrote" }).getByRole("button", { name: "Cancel" }).tap();
    await row.getByRole("button", { name: "Take it off" }).tap();
    await expect(page.getByText("It is off the agenda.")).toBeVisible();
    await expect(row).toHaveCount(0);
  });
});
