import { expect, type Locator } from "@playwright/test";

// Ticks a Task by its box. A tap just after another one, or on a row that came
// to its place less than a moment ago, does not count, and a test is quicker
// than a hand, so it taps again until one did.
export async function tick(box: Locator): Promise<void> {
  await expect(async () => {
    await box.click();
    await expect(box).toBeChecked({ timeout: 500 });
  }).toPass({ timeout: 15_000 });
}
