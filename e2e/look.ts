import { expect, test, type Page } from "@playwright/test";

type Look = { mode: string | undefined; page: string };

// Each theme's page color on a phone, light and dark (--ff-page in its
// stylesheet). On a wider screen Family Binder shows the table it lies on.
const PAGE = {
  "sticker-chart": { light: "rgb(251, 245, 234)", dark: "rgb(22, 19, 15)" },
  rooms: { light: "rgb(247, 243, 236)", dark: "rgb(21, 19, 15)" },
  "family-binder": { light: "rgb(245, 239, 228)", dark: "rgb(21, 17, 13)" },
  "fridge-door": { light: "rgb(246, 241, 234)", dark: "rgb(29, 22, 16)" },
};

// Notes the look of every frame the browser paints, from the first one, and
// holds the app's scripts back so there are frames before they run. Call it
// before the page is opened.
export async function watchLook(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const looks: Look[] = [];
    (window as unknown as { looks: Look[] }).looks = looks;
    const note = () => {
      looks.push({ mode: document.documentElement.dataset.theme, page: getComputedStyle(document.documentElement).backgroundColor });
      requestAnimationFrame(note);
    };
    requestAnimationFrame(note);
  });
  await page.route(/\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    // On to the route in test.ts, which lets it through Vercel's login.
    await route.fallback();
  });
}

// Every frame since the page was opened had the one look.
export async function expectOneLook(page: Page, mode: "light" | "dark", theme: keyof typeof PAGE = "sticker-chart"): Promise<void> {
  // The development server adds the styles with the script, so it has no first
  // paint to check. CI tests builds only, so there it always runs.
  test.skip(!process.env.CI && (await page.locator('link[rel="stylesheet"]').count()) === 0, "This is not a build");
  const looks = await page.evaluate(() => (window as unknown as { looks: Look[] }).looks);
  expect(looks.length, "frames painted").toBeGreaterThan(5);
  expect([...new Set(looks.map((look) => `${look.mode} ${look.page}`))]).toEqual([`${mode} ${PAGE[theme][mode]}`]);
}
