import type { Page, WebSocketRoute } from "@playwright/test";
import { expect, test } from "./test";
import { expectPhoneLayout } from "./phone-layout";
import { tick } from "./tick";

// The Shopping List in a shop without a line, while somebody at home changes it.
// In Chromium only: WebKit's setOffline leaves an open WebSocket as it is.

const box = (page: Page, name: string) => page.getByRole("checkbox", { name: `Got: ${name}` });
const row = (page: Page, name: string) => page.getByRole("list", { name: "To buy" }).getByRole("listitem").filter({ hasText: name });

async function add(page: Page, name: string): Promise<void> {
  await page.getByRole("textbox", { name: "Add an Item" }).fill(name);
  await page.keyboard.press("Enter");
}

async function openList(page: Page): Promise<void> {
  await page.goto("/food/shopping");
  // One of the made-up Items of the seed (convex/seedData.ts).
  await expect(box(page, "Oranges")).toBeVisible();
}

async function takeOff(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: `Change ${name}` }).click();
  await page.getByRole("form", { name: `Change ${name}` }).getByRole("button", { name: "Take it off the list" }).click();
  // The row is gone as soon as its form is open, so only the words say that it is done.
  await expect(page.getByText(`“${name}” is off the list.`)).toBeVisible();
}

test("without a line a Child ticks and adds, and once it is back each change is there once, and a late tick loses to a newer change", async ({ signedIn }) => {
  const [parent, child] = [await signedIn("parent"), await signedIn("child")];
  const run = Date.now();
  const [ticked, changed, added] = [`Flour ${run}`, `Yeast ${run}`, `Honey ${run}`];
  await openList(parent);
  for (const name of [ticked, changed]) {
    await add(parent, name);
    await expect(box(parent, name)).toBeVisible();
  }
  await openList(child);

  await child.context().setOffline(true);
  await tick(box(child, ticked));
  await tick(box(child, changed));
  await add(child, added);
  for (const name of [ticked, changed, added]) await expect(row(child, name)).toContainText("not sent yet");
  await expectPhoneLayout(child);

  await parent.getByRole("button", { name: `Change ${changed}` }).click();
  const form = parent.getByRole("form", { name: `Change ${changed}` });
  await form.getByLabel("Amount (optional)").fill("two packets");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(row(parent, changed)).toContainText("two packets");
  // Nothing got through meanwhile, either way.
  await expect(row(child, changed)).not.toContainText("two packets");
  await expect(box(parent, ticked)).not.toBeChecked();
  await expect(row(parent, added)).toHaveCount(0);

  await child.context().setOffline(false);
  await expect(row(parent, ticked)).toContainText("Got by Sam Example");
  await expect(box(parent, added)).toBeVisible();
  await expect(child.getByRole("alert").filter({ hasText: `“${changed}” is still to buy: somebody changed it` })).toBeVisible();

  // As the list is for whoever opens it now.
  for (const page of [parent, child]) {
    await openList(page);
    await expect(row(page, ticked)).toHaveCount(0);
    await expect(row(page, changed)).toContainText("two packets");
    await expect(box(page, changed)).not.toBeChecked();
    await expect(row(page, added)).toHaveCount(1);
    await expect(page.getByText("not sent yet")).toHaveCount(0);
  }
  for (const name of [changed, added]) await takeOff(parent, name);
});

test("without a line what a Child writes for the Family Meeting stays in its field, and once it is back it is there once", async ({ signedIn }) => {
  const [parent, child] = [await signedIn("parent"), await signedIn("child")];
  const text = `A picnic ${Date.now()}`;
  for (const page of [parent, child]) await page.goto("/meetings");
  const field = child.getByRole("textbox", { name: "What do you want to talk about?" });
  const onAgenda = (page: Page) => page.getByRole("list", { name: "On the agenda" }).getByRole("listitem").filter({ hasText: text });
  await expect(child.getByRole("button", { name: "Add it for everyone" })).toBeVisible();

  await child.context().setOffline(true);
  await field.fill(text);
  await child.getByRole("button", { name: "Add it for everyone" }).click();
  await expect(child.getByRole("button", { name: "Saving…" })).toBeVisible();
  await expect(field).toHaveValue(text);
  await expectPhoneLayout(child);
  await expect(onAgenda(parent)).toHaveCount(0);

  await child.context().setOffline(false);
  await expect(onAgenda(parent)).toHaveCount(1);
  await expect(field).toHaveValue("");
  await child.getByRole("button", { name: "Take it off again" }).click();
  await expect(onAgenda(parent)).toHaveCount(0);
  // The words are in the field again, for the other button.
  await expect(field).toHaveValue(text);
  await field.fill("");
  await child.goto("/meetings");
  await expect(child.getByRole("heading", { level: 2, name: "On the agenda" })).toBeVisible();
  await expect(onAgenda(child)).toHaveCount(0);
});

test("without a line what a Child writes in a Note stays in its form, and once it is back the Note is there once, and Undo brings it back after the line was gone", async ({ signedIn }) => {
  const [parent, child] = [await signedIn("parent"), await signedIn("child")];
  const title = `The den in the yard ${Date.now()}`;
  const row = (page: Page) => page.getByRole("list", { name: "For everyone" }).getByRole("link", { name: new RegExp(`^${title}`) });
  for (const page of [parent, child]) {
    await page.goto("/notes");
    await expect(page.getByRole("link", { name: /^For the sitter/ })).toBeVisible();
  }
  await child.getByRole("button", { name: "New Note" }).click();
  const form = child.getByRole("form", { name: "New Note" });
  await expect(form.getByRole("button", { name: "Add", exact: true })).toBeVisible();

  await child.context().setOffline(true);
  await form.getByLabel("Title").fill(title);
  await form.getByLabel("Text").fill("Three long sticks\nThe old sheet");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form.getByRole("button", { name: "Saving…" })).toBeVisible();
  await expect(form.getByLabel("Text")).toHaveValue("Three long sticks\nThe old sheet");
  await expectPhoneLayout(child);
  await expect(row(parent)).toHaveCount(0);

  await child.context().setOffline(false);
  await expect(child.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(row(parent)).toHaveCount(1);

  // The Note goes from the other phone only once the line is back, and once.
  await child.context().setOffline(true);
  await child.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(child.getByText("Deleting…")).toBeVisible();
  await expect(row(parent)).toHaveCount(1);
  await child.context().setOffline(false);
  await expect(row(parent)).toHaveCount(0);
  await child.getByRole("button", { name: `Undo: bring “${title}” back` }).click();
  await expect(row(parent)).toHaveCount(1);
  await row(child).click();
  await expect(child.getByText("The old sheet")).toBeVisible();
  await child.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row(parent)).toHaveCount(0);
});

test("a connection that broke is made again, and what was done without it is sent once", async ({ signedIn }) => {
  const [parent, child] = [await signedIn("parent"), await signedIn("child")];
  const run = Date.now();
  const [ticked, added] = [`Pears ${run}`, `Plums ${run}`];
  const sockets: WebSocketRoute[] = [];
  let isLost = false;
  await child.routeWebSocket(/\/api\/[^/]+\/sync$/, (socket) => {
    if (isLost) return void socket.close();
    sockets.push(socket);
    socket.connectToServer();
  });
  await openList(parent);
  await add(parent, ticked);
  await expect(box(parent, ticked)).toBeVisible();
  await openList(child);
  await expect(box(child, ticked)).toBeVisible();

  isLost = true;
  await child.context().setOffline(true);
  const before = sockets.length;
  await sockets.at(-1)!.close();
  await tick(box(child, ticked));
  await add(child, added);
  await expect(child.getByText("No connection. What you did is sent as soon as there is one: keep this page open.")).toBeVisible();
  for (const name of [ticked, added]) await expect(row(child, name)).toContainText("not sent yet");
  await expect(box(parent, ticked)).not.toBeChecked();

  isLost = false;
  await child.context().setOffline(false);
  // The app waits longer after each try that failed.
  await expect(row(parent, ticked)).toContainText("Got by Sam Example", { timeout: 20_000 });
  // Its time for Undo begins only now. The Parent's row stays as Got for some seconds.
  await child.getByRole("button", { name: `Undo: ${ticked}` }).click();
  await expect(box(parent, ticked)).not.toBeChecked({ timeout: 20_000 });
  await expect(box(parent, added)).toBeVisible();
  await expect(child.getByText("not sent yet")).toHaveCount(0);
  await expect(child.getByText(/^No connection\./)).toHaveCount(0);
  expect(sockets.length, "connections made again").toBeGreaterThan(before);
  for (const page of [parent, child]) await expect(row(page, added)).toHaveCount(1);
  for (const name of [ticked, added]) await takeOff(parent, name);
});
