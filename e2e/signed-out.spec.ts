import { expect, test } from "@playwright/test";
import { expectPhoneLayout } from "./phone-layout";

test("a visitor with no session is asked to sign in", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expectPhoneLayout(page);
});

test("a deep link is served by the app and asks to sign in", async ({ page }) => {
  const response = await page.goto("/family");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText("Pat Example")).toHaveCount(0);
});

test("Sign in goes to AuthKit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.hostname.endsWith("vercel.app") && url.hostname !== "localhost");
  expect(new URL(page.url()).hostname).toMatch(/authkit\.app$|workos\.com$/);
});
