import { expect, type Page } from "@playwright/test";

// The phone rules every screen keeps: nothing scrolls sideways, and every
// button and link is at least 44px tall.
export async function expectPhoneLayout(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, "page scrolls sideways").toBeLessThanOrEqual(0);
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, a")]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .filter((el) => el.getBoundingClientRect().height < 44)
      .map((el) => el.textContent?.trim()),
  );
  expect(small, "targets under 44px").toEqual([]);
}
