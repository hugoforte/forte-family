import { expect, test } from "@playwright/test";

// Read-only and sign-in free: safe against production.
test("production serves the app and asks to sign in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  const response = await page.goto("/family");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
});
