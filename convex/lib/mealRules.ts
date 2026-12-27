// The rules of the Meal Plan: what a Meal and a Wish may say, for which days, and who
// does what with one. Free of the database, so each rule is tested as a table
// (mealRules.test.ts, and meals.test.ts for who does what); meals.ts applies them.
//
// A day is a number (repeat.ts), and has no time zone: dinner on Friday is on Friday for
// a Member who travels too. What today is, the device says.
import { ConvexError } from "convex/values";
import { decide, type Change, type Decision } from "./accessRules";
import { isDay } from "./calendarRules";
import { asObject, parseId } from "./parse";
import { MAX_RECIPE_NAME } from "./recipeRules";
import type { Asker, Viewer } from "./shoppingRules";
import { wordsOf } from "./taskRules";

// In the order of a day.
export const SLOTS = ["breakfast", "lunch", "dinner"] as const;
export type Slot = (typeof SLOTS)[number];

// What one look at the plan shows: two weeks, so that the end of a week and the
// beginning of the next one are planned in one go.
export const PLAN_DAYS = 14;
export const MAX_DAYS_AHEAD = 60;
// How long the plan remembers what was eaten.
export const KEPT_DAYS = 400;
// As long as the name of a Recipe, which a Meal keeps once the Recipe is deleted.
export const MAX_MEAL_WORDS = MAX_RECIPE_NAME;
export const MAX_SERVED = 99;
// Of one Member at once.
export const MAX_WISHES = 20;

// --- What a Meal says. ---------------------------------------------------------

export type Food = { kind: "recipe"; recipeId: string } | { kind: "words"; words: string } | { kind: "leftovers" } | { kind: "eatingOut" };
export type FoodKind = Food["kind"];
// Who eats, and for how many it is cooked. Neither means everyone, once.
export type Eating = { eaters?: string[]; servings?: number };
export type MealPlace = { day: number; slot: Slot };

const cleaned = (raw: string) => raw.normalize("NFC").replace(/\s+/g, " ").trim();

export function parseFood(raw: unknown): Food {
  const args = asObject(raw);
  if (args.kind === "leftovers" || args.kind === "eatingOut") return { kind: args.kind };
  if (args.kind === "recipe") return { kind: "recipe", recipeId: parseId(args.recipeId, "recipeId") };
  if (args.kind !== "words") throw new ConvexError("A Meal is a Recipe, leftovers, eating out or words");
  const words = typeof args.words === "string" ? cleaned(args.words) : "";
  if (words === "") throw new ConvexError("Write what there is to eat");
  if (words.length > MAX_MEAL_WORDS) throw new ConvexError(`A Meal is at most ${MAX_MEAL_WORDS} characters`);
  return { kind: "words", words };
}

const MOST_EATERS = 50;
export function parseEating(raw: unknown): Eating {
  const { eaters = [], servings } = asObject(raw ?? {});
  if (!Array.isArray(eaters) || eaters.length > MOST_EATERS) throw new ConvexError("Expected the ids of Members");
  const ids = [...new Set(eaters.map((id) => parseId(id, "eater")))];
  if (servings !== undefined && servings !== null && !(Number.isInteger(servings) && (servings as number) >= 1 && (servings as number) <= MAX_SERVED)) {
    throw new ConvexError(`A Meal is for 1 to ${MAX_SERVED}`);
  }
  return { ...(ids.length > 0 && { eaters: ids }), ...(typeof servings === "number" && { servings }) };
}

export function parsePlace(raw: unknown): MealPlace {
  const { day, slot } = asObject(raw);
  if (typeof day !== "number" || !isDay(day)) throw new ConvexError("A Meal is on a day, by its number");
  if (!SLOTS.includes(slot as Slot)) throw new ConvexError("A Meal is breakfast, lunch or dinner");
  return { day, slot: slot as Slot };
}

type Kept = { kind: string; recipeId?: string; words?: string };
// By the words, whoever wrote them with a capital.
export const isSameFood = (a: Kept, b: Kept): boolean => a.kind === b.kind && a.recipeId === b.recipeId && wordsOf(a.words ?? "") === wordsOf(b.words ?? "");
export const isSameEating = (a: Eating, b: Eating): boolean => a.servings === b.servings && [...(a.eaters ?? [])].sort().join() === [...(b.eaters ?? [])].sort().join();

// --- Its days. -----------------------------------------------------------------

const DAY_MS = 24 * 60 * 60_000;
// The day somewhere on earth is at most one off the day in UTC.
const dayInUtc = (now: number) => Math.floor(now / DAY_MS);

// For a page, which knows its day.
export const mayPlanOn = (day: number, today: number): boolean => day >= today && day <= today + MAX_DAYS_AHEAD;

export function requirePlanDay(day: number, now: number): void {
  if (day < dayInUtc(now) - 1) throw new ConvexError("That day is over");
  if (day > dayInUtc(now) + 1 + MAX_DAYS_AHEAD) throw new ConvexError(`A Meal is planned at most ${MAX_DAYS_AHEAD} days ahead`);
}
export const isOver = (day: number, now: number): boolean => day < dayInUtc(now) - 1;
export const isForgotten = (day: number, now: number): boolean => day < dayInUtc(now) - KEPT_DAYS;

const dayFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
export const placeInWords = ({ day, slot }: { day: number; slot: string }): string => `${slot} on ${dayFormat.format(new Date(day * DAY_MS))}`;

// --- Who does what. ------------------------------------------------------------

// To fill an empty Meal can be undone, so an Agent at Act does it. A Meal that is
// planned is somebody's word: an Agent's change of it waits as a delete does. For a
// Child each of these waits, because only a Wish is their own part (askAs in
// shoppingRules.ts).
export type MealAsk = "plan" | "change" | "takeOff";
export const askAsMeal = (asker: Pick<Asker, "kind">, ask: MealAsk): Change => (ask === "plan" ? "add" : ask === "takeOff" || asker.kind !== "member" ? "delete" : "edit");

export const decideMeal = (viewer: Viewer, ask: MealAsk): Decision => decide(viewer.kind, viewer.level, askAsMeal(viewer, ask), { area: "food", child: viewer.role === "child" });
