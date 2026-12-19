import { expect, test as setup } from "@playwright/test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { signInAs } from "./auth";

setup("sign in as the test Parent", async ({ page }) => {
  await signInAs(page, TEST_ACCOUNTS.parent.email);
  await expect(page.getByRole("heading", { name: "Hi, Pat" })).toBeVisible();
  await page.context().storageState({ path: ".auth/parent.json" });
});
