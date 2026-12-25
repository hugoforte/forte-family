import type { Page } from "@playwright/test";

// Opens a page that has no tab of its own the way a Member does: the More
// tab, then its row there.
export async function openFromMore(page: Page, name: string): Promise<void> {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "More" }).click();
  await page.getByRole("main").getByRole("link", { name: new RegExp(`^${name}\\b`) }).click();
}
