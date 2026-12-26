import { expect, test as setup } from "./test";
import { TEST_ACCOUNTS } from "../convex/seedData";
import { signInAs } from "./auth";

// One session for the child project and one for the family project, which
// starts long after it: too late for a session others have used (test.ts).
for (const path of [".auth/child.json", ".auth/family-child.json"]) {
  setup(`sign in as the test Child, for ${path}`, async ({ page }) => {
    await signInAs(page, TEST_ACCOUNTS.child.email);
    await expect(page.getByRole("heading", { name: "Hi, Sam" })).toBeVisible();
    await page.context().storageState({ path });
  });
}
