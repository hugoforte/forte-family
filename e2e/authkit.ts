import type { Locator, Page } from "@playwright/test";
import { expect } from "./test";

// AuthKit's own pages. They ask for what the environment allows: a password, a
// code by email, or either, with a button to the other. WorkOS may change them
// and does not document their words, so a test says what it wants to type, and
// is taken there from whatever page AuthKit begins with.

export type Way = "password" | "code";

const visible = (locator: Locator) => locator.filter({ visible: true }).first();
export const emailField = (page: Page) => visible(page.locator('input[type="email"]:not([readonly]):not([disabled])'));
export const passwordField = (page: Page) => visible(page.locator('input[type="password"]'));
export const codeField = (page: Page) => visible(page.getByRole("textbox", { name: "One-time code" }).or(page.locator('input[autocomplete="one-time-code"]')));
const pressable = (page: Page, name: RegExp) => visible(page.getByRole("button", { name }).or(page.getByRole("link", { name })));

const WAYS = {
  password: { field: passwordField, offer: /^(?!.*\b(reset|forgot|show|hide|change|create|set)\b).*\bpassword\b/i },
  code: { field: codeField, offer: /^(?!.*\b(resend|change|country|backup)\b).*(\bcode\b|passcode|magic|email me|by email|^email$)/i },
};
const OTHER_WAYS = /\b(change|choose|other|another|different|more)\b.*\b(methods?|ways?|options?)\b/i;

// Goes through AuthKit's pages to where the password or the code is typed.
// Answers whether AuthKit asked for the email address, or knew whom to ask.
export async function reachField(page: Page, way: Way, email: string): Promise<{ askedWho: boolean }> {
  const field = WAYS[way].field(page);
  const toWay = pressable(page, WAYS[way].offer);
  const toOthers = pressable(page, OTHER_WAYS);
  // Waits for the page after it: a second press would email a second code.
  const press = async (pressed: Locator, act: () => Promise<void>) => {
    const from = page.url();
    const words = async () => (await pressed.allTextContents()).join();
    const before = await words();
    await act();
    const isNext = async () => page.url() !== from || (await field.isVisible()) || !(await pressed.isVisible()) || (await words()) !== before;
    await expect.poll(isNext, { message: "AuthKit should go on to its next page", timeout: 15_000 }).toBe(true);
  };
  let typedWho = false;
  let askedWho = false;
  for (let pages = 0; pages < 6; pages++) {
    const who = emailField(page);
    const next = typedWho ? field.or(toWay).or(toOthers) : field.or(toWay).or(toOthers).or(who);
    await expect(next.first(), `AuthKit should ask for a ${way}, or offer to`).toBeVisible({ timeout: 15_000 });
    if (await field.isVisible()) return { askedWho };
    if (!typedWho && (await who.isVisible())) {
      askedWho = (await who.inputValue()) === "";
      typedWho = true;
      await press(who, async () => {
        await who.fill(email);
        await who.press("Enter");
      });
    } else {
      const button = (await toWay.isVisible()) ? toWay : toOthers;
      await press(button, () => button.click());
    }
  }
  throw new Error(`AuthKit's pages did not lead to where a ${way} is typed`);
}
