import type { Locator } from "@playwright/test";

/**
 * A dinner of the made-up Meal Plan (convex/seedData.ts), which no test changes. Which of
 * them is tonight's depends on the day: the seed fills the days that are empty, and the
 * twin's Family has the dinners of earlier runs.
 */
export const MADE_UP_DINNER = "(Red lentil soup|Pasta with peas|Sheet-pan chicken)";

/** Which one a link to it says. */
export async function dinnerIn(link: Locator): Promise<string> {
  const text = (await link.textContent()) ?? "";
  const [found] = text.match(new RegExp(MADE_UP_DINNER)) ?? [];
  if (!found) throw new Error(`No made-up dinner in "${text}"`);
  return found;
}
