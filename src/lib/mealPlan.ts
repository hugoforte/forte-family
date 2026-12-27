// The Meal Plan on this device: its addresses, which dinner comes next, and the plan as
// it is once what is on its way is saved. A day is a number (convex/lib/repeat.ts), and
// what today is the device's clock says.
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { Food, MealPlace, Slot } from "../../convex/lib/mealRules";
import { dayOf, minutesOfDay } from "../../convex/lib/repeat";
import { toDateInput } from "./time";

export const PLAN_PATH = "/food/plan";
export const RUN_PATH = "/food/plan/week";
export const PLAN_LIST_PATH = "/food/plan/list";
export const pathOfMeal = ({ day, slot }: MealPlace): string => `${PLAN_PATH}/${toDateInput(day)}/${slot}`;

export type Plan = FunctionReturnType<typeof api.meals.days>;
export type PlannedMeal = Plan["meals"][number];
export type MealNeeds = FunctionReturnType<typeof api.meals.needs>["meals"][number];
export type Wishes = FunctionReturnType<typeof api.meals.wishes>["wishes"];
// One that this page put there, and the server does not have yet, has no id.
export type ShownMeal = Pick<PlannedMeal, "version" | "day" | "slot" | "kind" | "name" | "recipeId" | "eaters" | "servings"> & Partial<Pick<PlannedMeal, "_id" | "wishedBy" | "plannedBy" | "byAgent" | "isListed">> & { isLate?: boolean };

export const SLOT_NAMES: Record<Slot, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" };

// When nobody cooks it any more. Dinner is over at nine in the evening: from then on the
// next one is tomorrow's.
const IS_OVER: Record<Slot, number> = { breakfast: 11 * 60, lunch: 15 * 60, dinner: 21 * 60 };
export function nextDinner(now: number, zone: string): { day: number; isTomorrow: boolean } {
  const isTomorrow = minutesOfDay(now, zone) >= IS_OVER.dinner;
  return { day: dayOf(now, zone) + (isTomorrow ? 1 : 0), isTomorrow };
}
export function isStillAhead({ day, slot }: { day: number; slot: string }, now: number, zone: string): boolean {
  const today = dayOf(now, zone);
  return day > today || (day === today && minutesOfDay(now, zone) < IS_OVER[slot as Slot]);
}

// What a Meal is made of, to put it on the plan again.
export const foodOf = ({ kind, recipeId, name }: Pick<ShownMeal, "kind" | "recipeId" | "name">): Food =>
  recipeId !== undefined ? { kind: "recipe", recipeId } : kind === "leftovers" || kind === "eatingOut" ? { kind } : { kind: "words", words: name };

// --- What is on its way. ---------------------------------------------------------

// A Meal by its version: once the server has the change, that is another one, and the
// page shows what the server says.
type Seen = Pick<PlannedMeal, "_id" | "version">;
export type OnItsWay =
  | { kind: "plan"; meal: ShownMeal }
  | { kind: "change"; seen: Seen; to: Partial<ShownMeal> }
  | { kind: "move"; seen: Seen; to: MealPlace; from: MealPlace; other?: Seen }
  | { kind: "takeOff"; seen: Seen };

const isSeen = (meal: ShownMeal, seen: Seen | undefined) => seen !== undefined && meal._id === seen._id && meal.version === seen.version;
const isAt = (meal: ShownMeal, { day, slot }: MealPlace) => meal.day === day && meal.slot === slot;

export function withOnItsWay(meals: readonly ShownMeal[], changes: readonly (OnItsWay & { isLate: boolean })[]): ShownMeal[] {
  return changes.reduce<ShownMeal[]>((now, change) => {
    const { isLate } = change;
    // Whoever planned it first has it, and the server says so in a moment.
    if (change.kind === "plan") return now.some((meal) => isAt(meal, change.meal as MealPlace)) ? now : [...now, { ...change.meal, isLate }];
    if (change.kind === "takeOff") return now.filter((meal) => !isSeen(meal, change.seen));
    if (change.kind === "change") return now.map((meal) => (isSeen(meal, change.seen) ? { ...meal, ...change.to, isLate } : meal));
    return now.map((meal) => (isSeen(meal, change.seen) ? { ...meal, ...change.to, isLate } : isSeen(meal, change.other) ? { ...meal, ...change.from, isLate } : meal));
  }, [...meals]);
}

const ORDER = ["breakfast", "lunch", "dinner"];
export const mealsOn = (meals: readonly ShownMeal[], day: number): ShownMeal[] => meals.filter((meal) => meal.day === day).sort((a, b) => ORDER.indexOf(a.slot) - ORDER.indexOf(b.slot));
export const mealIn = (meals: readonly ShownMeal[], { day, slot }: MealPlace): ShownMeal | undefined => meals.find((meal) => meal.day === day && meal.slot === slot);

// --- To plan one dinner after the other. -----------------------------------------

export const openDinners = (meals: readonly ShownMeal[], first: number, last: number, skipped: readonly number[]): number[] =>
  Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i).filter((day) => !skipped.includes(day) && !mealIn(meals, { day, slot: "dinner" }));

// The next one after this day, and once there is none the first of those that are left.
export const dinnerAfter = (open: readonly number[], day: number): number | null => open.find((one) => one > day) ?? open.find((one) => one !== day) ?? null;
