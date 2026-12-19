import { expect, test as setup } from "@playwright/test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { signInAs } from "./auth";

setup("sign in as the test Child", async ({ page }) => {
  await signInAs(page, TEST_ACCOUNTS.child.email);
  await expect(page.getByRole("heading", { name: "Hi, Sam" })).toBeVisible();
  await page.context().storageState({ path: ".auth/child.json" });
});
