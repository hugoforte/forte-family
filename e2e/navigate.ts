import { expect, type Page } from "@playwright/test";

// Opens a page that has no tab of its own the way a Member does: the More
// tab, then its row there.
export async function openFromMore(page: Page, name: string): Promise<void> {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "More" }).click();
  await page.getByRole("main").getByRole("link", { name: new RegExp(`^${name}\\b`) }).click();
}

// Goes one week on in the Calendar, and gives the address of that week. The address
// changes before the page does: until then its links are for the week before.
export async function openNextWeek(page: Page): Promise<string> {
  const week = page.getByRole("heading", { level: 2 });
  const before = (await week.textContent())!;
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(week).not.toHaveText(before);
  return page.url();
}
