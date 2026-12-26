import { expect, test } from "./test";
import { expectOneLook, watchLook } from "./look";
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

for (const mode of ["light", "dark"] as const) {
  test(`a ${mode} device sees one look from the first frame, on a first load and a reload`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: mode });
    await watchLook(page);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expectOneLook(page, mode);
    await page.reload();
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await expectOneLook(page, mode);
  });
}

test("a device that kept a theme and dark sees them from the first frame, and asks for no other theme's fonts", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => {
    localStorage.setItem("forteFamily.theme", "rooms");
    localStorage.setItem("forteFamily.mode", "dark");
  });
  const fonts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "font" || request.url().endsWith(".woff2")) fonts.push(request.url());
  });
  await watchLook(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expectOneLook(page, "dark", "rooms");
  expect(fonts).toEqual([]);
});

test("the page can be read before its fonts are here, and stays where it is when they come", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let fonts = 0;
  await page.route(/\.woff2$/, async (route) => {
    fonts += 1;
    await held;
    await route.fallback();
  });
  const places = () =>
    page.evaluate(() => [...document.querySelectorAll("#root *")].map((el) => el.getBoundingClientRect()).map(({ top, height }) => [Math.round(top), Math.round(height)]));
  // The load event waits for the fonts.
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  const before = await places();
  release();
  await expect.poll(() => page.evaluate(() => [...document.fonts].filter((f) => /^\W?(Fraunces|Atkinson Hyperlegible Next)\W?$/.test(f.family)).map((f) => f.status))).toEqual(["loaded", "loaded"]);
  expect(fonts, "each font is fetched once").toBe(2);
  expect(await places()).toEqual(before);
});

test("Sign in goes to AuthKit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.hostname.endsWith("vercel.app") && url.hostname !== "localhost");
  expect(new URL(page.url()).hostname).toMatch(/authkit\.app$|workos\.com$/);
});
