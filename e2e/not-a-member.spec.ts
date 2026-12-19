import { expect, test } from "@playwright/test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { signInAs } from "./auth";

test("a sign-in that matches no Member sees nothing of the Family", async ({ page }) => {
  await signInAs(page, TEST_ACCOUNTS.stranger.email);
  await expect(page.getByRole("heading", { name: "You're not a Member of this Family" })).toBeVisible();
  await expect(page.getByText("Pat Example")).toHaveCount(0);
  await page.goto("/family");
  await expect(page.getByRole("heading", { name: "You're not a Member of this Family" })).toBeVisible();
});
