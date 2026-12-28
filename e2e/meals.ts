import { expect, type Page } from "@playwright/test";

export const inDays = (days: number): string => new Date(Date.now() + days * 24 * 60 * 60_000).toISOString().slice(0, 10);

// A Recipe that is dinner on each of these days, which no other test plans.
export async function planRecipe(page: Page, { name, servings, ingredients }: { name: string; servings: string; ingredients: string }, dates: readonly string[]): Promise<void> {
  await page.goto("/food/recipes");
  await page.getByRole("button", { name: "New Recipe" }).click();
  const form = page.getByRole("form", { name: "New Recipe" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("For how many (optional)").fill(servings);
  await form.getByLabel("Ingredients, one a line").fill(ingredients);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  for (const date of dates) {
    await page.goto(`/food/plan/${date}/dinner`);
    const words = page.getByRole("textbox", { name: "A Recipe, or your own words" });
    // A run that failed left its Meal there.
    const takeOff = page.getByRole("button", { name: "Take it off the plan" });
    await expect(words.or(takeOff)).toBeVisible();
    if (await takeOff.isVisible()) {
      await takeOff.click();
      await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
      await page.goto(`/food/plan/${date}/dinner`);
    }
    await words.fill(name);
    await page.getByRole("list", { name: "What there is to choose from" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await expect(page.getByRole("status").filter({ hasText: `: ${name}.` })).toBeVisible();
    // It is saved once there is a way back.
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  }
}

// Only the Meals of this name, on the page of what the Meals need. The others there are
// of the seed, or of a test that runs beside this one.
export async function chooseOnly(page: Page, name: string, count: number): Promise<void> {
  await page.getByRole("button", { name: "Choose the Meals" }).click();
  const all = page.getByRole("list", { name: "Which Meals" }).getByRole("listitem");
  const own = all.filter({ hasText: name });
  await expect(own).toHaveCount(count);
  for (const row of await own.all()) await row.getByRole("checkbox").check();
  const others = all.filter({ hasNotText: name }).getByRole("checkbox", { checked: true });
  await expect(async () => {
    if ((await others.count()) > 0) await others.first().uncheck({ timeout: 1000 });
    expect(await others.count()).toBe(0);
  }).toPass();
  await page.getByRole("button", { name: "Done choosing" }).click();
}

export async function takeOffAndDelete(page: Page, name: string, dates: readonly string[]): Promise<void> {
  for (const date of dates) {
    await page.goto(`/food/plan/${date}/dinner`);
    await page.getByRole("button", { name: "Take it off the plan" }).click();
    await expect(page.getByRole("status").filter({ hasText: `${name} is off the plan` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  }
  await page.goto("/food/recipes");
  await page.getByRole("link", { name: new RegExp(`^${name}`) }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status").filter({ hasText: `The Recipe “${name}” was deleted.` })).toBeVisible();
}
