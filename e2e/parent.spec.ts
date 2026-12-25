import { openFromMore } from "./navigate";
import { expect, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";

test("a Parent reaches every page without a tab from More, and comes back", async ({ page }) => {
  await page.goto("/");
  for (const name of ["Family", "Access", "Activity", "Notifications"]) {
    await openFromMore(page, name);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expectPhoneLayout(page);
  }
  await page.getByRole("link", { name: "Back to More" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "More" })).toBeVisible();
  await expectPhoneLayout(page);
});

test("on a laptop the navigation is a rail beside the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/chores");
  const nav = (await page.getByRole("navigation", { name: "Main" }).boundingBox())!;
  const main = (await page.getByRole("main").boundingBox())!;
  expect(nav.x + nav.width).toBeLessThanOrEqual(main.x);
  expect(nav.y).toBeLessThan(main.y);
  await expectPhoneLayout(page);
});

test("a Parent sees every Member with their email address", async ({ page }) => {
  await page.goto("/family");
  const members = page.getByRole("list", { name: "Members" });
  await expect(members.getByText("Pat Example")).toBeVisible();
  await expect(members.getByText("Robin Example")).toBeVisible();
  await expect(members.getByText("robin@example.org")).toBeVisible();
  await expectPhoneLayout(page);
});

test("a Parent adds a Child, sees it in Activity, and removes them", async ({ page }) => {
  // Previews keep their data between runs, so each run adds its own Member.
  const name = `Jordan ${Date.now()}`;
  const email = `jordan-${Date.now()}@example.org`;

  await page.goto("/family");
  const form = page.getByRole("form", { name: "Add a Member" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("Email address").fill(email);
  await form.getByLabel("Child").check();
  await form.getByRole("button", { name: "Add" }).click();
  // Previews only pretend to make the WorkOS user (convex/lib/workosUsers.ts).
  await expect(page.getByRole("status")).toHaveText(`${name} was added and can sign in now.`);
  await expect(page.getByRole("list", { name: "Members" }).getByText(name)).toBeVisible();
  // Not signed in yet, so there is no sign-in to reset, and none left to set up.
  const row = page.getByRole("listitem").filter({ hasText: name });
  await expect(row.getByText("not signed in yet")).toBeVisible();
  await expect(row.getByRole("button", { name: "Reset sign-in" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Set up sign-in" })).toHaveCount(0);

  await openFromMore(page, "Activity");
  await expect(page.getByRole("list", { name: "Activity" }).getByText(`Pat Example added ${name}`)).toBeVisible();
  await expectPhoneLayout(page);

  await openFromMore(page, "Family");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("listitem").filter({ hasText: name }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("list", { name: "Members" }).getByText(name)).toHaveCount(0);
});

test("a Parent sets an Agent's Access and sees it in Activity", async ({ page }) => {
  await page.goto("/family");
  await page.getByRole("link", { name: /^Access/ }).click();
  await page.getByLabel("Whose Access").selectOption({ label: "Robin Example's Agent" });
  const health = page.getByRole("list", { name: "Access of Robin Example's Agent" }).getByLabel("Health");
  // Previews keep their data between runs, so start from Off either way.
  if ((await health.inputValue()) !== "off") {
    await health.selectOption("off");
    await expect(health).toBeEnabled();
  }
  await health.selectOption("see");
  await expect(health).toBeEnabled();
  await expect(health).toHaveValue("see");
  await expectPhoneLayout(page);

  await openFromMore(page, "Activity");
  await expect(
    page.getByRole("list", { name: "Activity" }).getByText("Pat Example set the Access of Robin Example's Agent in Health to See").first(),
  ).toBeVisible();

  await page.goto("/access");
  await page.getByLabel("Whose Access").selectOption({ label: "Robin Example's Agent" });
  await page.getByRole("list", { name: "Access of Robin Example's Agent" }).getByLabel("Health").selectOption("off");
});

// These check the page; family.spec.ts makes and decides a real Proposal.
test("a Parent sees the Proposals waiting for a Parent", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Proposals" }).click();
  await expect(page.getByRole("heading", { name: "Waiting for a Parent" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Yours and your Agent's" })).toBeVisible();
  await expectPhoneLayout(page);
});

test("a Parent cannot add an email address already in the Family", async ({ page }) => {
  await page.goto("/family");
  const form = page.getByRole("form", { name: "Add a Member" });
  await form.getByLabel("Name").fill("Robin again");
  await form.getByLabel("Email address").fill("robin@example.org");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(form.getByRole("alert")).toContainText("already exists");
});

// Previews have no Worker, so the Family page says so and offers no check.
test("a Parent is told that no Worker is set up", async ({ page }) => {
  await page.goto("/family");
  await expect(page.getByText("No Worker is set up for this Family yet. docs/guides/worker.md says how.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Check the Worker" })).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: /AI Work (is|are) waiting/ })).toHaveCount(0);
  await expectPhoneLayout(page);
});
