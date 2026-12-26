import { expect, test as setup } from "./test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { signInAs } from "./auth";

// One session for the parent project and one for the family project, which
// starts long after it: too late for a session others have used (test.ts).
for (const path of [".auth/parent.json", ".auth/family-parent.json"]) {
  setup(`sign in as the test Parent, for ${path}`, async ({ page }) => {
    await signInAs(page, TEST_ACCOUNTS.parent.email);
    await expect(page.getByRole("heading", { name: "Hi, Pat" })).toBeVisible();
    await page.context().storageState({ path });
  });
}
