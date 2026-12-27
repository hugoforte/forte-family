// What a Meal may say, and for which days. All of it is made up.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { isForgotten, isOver, isSameEating, isSameFood, KEPT_DAYS, MAX_DAYS_AHEAD, MAX_MEAL_WORDS, MAX_SERVED, mayPlanOn, parseEating, parseFood, parsePlace, placeInWords, requirePlanDay } from "./mealRules";

const refused = (run: () => unknown): unknown => {
  try {
    run();
  } catch (err) {
    return err instanceof ConvexError ? err.data : err;
  }
  return "no refusal";
};
const DAY = 24 * 60 * 60_000;
const TODAY = 20_822;

describe("what there is to eat", () => {
  it("is a Recipe, words, leftovers or eating out, and nothing else of what was sent", () => {
    expect(parseFood({ kind: "recipe", recipeId: "abc", words: "Soup" })).toEqual({ kind: "recipe", recipeId: "abc" });
    expect(parseFood({ kind: "words", words: "  Soup \n and  bread ", recipeId: "abc" })).toEqual({ kind: "words", words: "Soup and bread" });
    expect(parseFood({ kind: "words", words: "Cre\u0301pes" })).toEqual({ kind: "words", words: "Cr\u00E9pes" });
    expect(parseFood({ kind: "leftovers", words: "Soup" })).toEqual({ kind: "leftovers" });
    expect(parseFood({ kind: "eatingOut" })).toEqual({ kind: "eatingOut" });
  });

  it("is refused without its words or its Recipe, and never repeated in the refusal", () => {
    for (const words of ["", "  ", 7, ["Soup"], undefined]) expect(refused(() => parseFood({ kind: "words", words }))).toBe("Write what there is to eat");
    const most = "s".repeat(MAX_MEAL_WORDS);
    expect(parseFood({ kind: "words", words: most })).toEqual({ kind: "words", words: most });
    expect(refused(() => parseFood({ kind: "words", words: `${most}s` }))).toBe("A Meal is at most 120 characters");
    expect(refused(() => parseFood({ kind: "recipe" }))).toBe("recipeId must be an id");
    for (const kind of [undefined, "soup", 7]) expect(refused(() => parseFood({ kind, words: "Soup" }))).toBe("A Meal is a Recipe, leftovers, eating out or words");
    expect(refused(() => parseFood("Soup"))).toBe("Expected an object");
  });

  it("is the same with other capitals, and another with another word, Recipe or kind", () => {
    const soup = { kind: "words", words: "Soup" };
    expect(isSameFood(soup, { kind: "words", words: "soup" })).toBe(true);
    expect(isSameFood({ kind: "leftovers" }, { kind: "leftovers" })).toBe(true);
    expect(isSameFood({ kind: "recipe", recipeId: "a" }, { kind: "recipe", recipeId: "a" })).toBe(true);
    for (const other of [{ kind: "words", words: "Soups" }, { kind: "leftovers" }, { kind: "recipe", recipeId: "a" }]) expect(isSameFood(soup, other)).toBe(false);
    expect(isSameFood({ kind: "recipe", recipeId: "a" }, { kind: "recipe", recipeId: "b" })).toBe(false);
    expect(isSameFood({ kind: "leftovers" }, { kind: "eatingOut" })).toBe(false);
  });
});

describe("who eats", () => {
  it("is everyone unless some are named, each once, and for so many as somebody said", () => {
    for (const raw of [undefined, null, {}, { eaters: [], servings: null }]) expect(parseEating(raw)).toEqual({});
    expect(parseEating({ eaters: ["a", "b", "a"], servings: MAX_SERVED })).toEqual({ eaters: ["a", "b"], servings: MAX_SERVED });
    expect(parseEating({ servings: 1 })).toEqual({ servings: 1 });
  });

  it("is refused when it is no Member or no number of people", () => {
    for (const servings of [0, -1, 1.5, MAX_SERVED + 1, "4", Number.NaN]) expect([servings, refused(() => parseEating({ servings }))]).toEqual([servings, "A Meal is for 1 to 99"]);
    for (const eaters of ["a", { a: true }, Array.from({ length: 51 }, String)]) expect(refused(() => parseEating({ eaters }))).toBe("Expected the ids of Members");
    expect(refused(() => parseEating({ eaters: [7] }))).toBe("eater must be an id");
  });

  it("is the same in another order", () => {
    expect(isSameEating({ eaters: ["a", "b"], servings: 2 }, { eaters: ["b", "a"], servings: 2 })).toBe(true);
    for (const other of [{ eaters: ["a"], servings: 2 }, { eaters: ["a", "b"] }, { servings: 2 }]) expect(isSameEating({ eaters: ["a", "b"], servings: 2 }, other)).toBe(false);
  });
});

describe("the day of a Meal", () => {
  it("is a day and one of its three Meals", () => {
    expect(parsePlace({ day: TODAY, slot: "lunch", more: 1 })).toEqual({ day: TODAY, slot: "lunch" });
    for (const day of ["2027-01-04", 1.5, -1, undefined]) expect(refused(() => parsePlace({ day, slot: "lunch" }))).toBe("A Meal is on a day, by its number");
    for (const slot of ["brunch", undefined, 1]) expect(refused(() => parsePlace({ day: TODAY, slot }))).toBe("A Meal is breakfast, lunch or dinner");
  });

  // It is the day after in Kiritimati and the day before in Honolulu for a part of
  // each day in UTC.
  it.each([["the first", 0], ["the last", DAY - 1]])("may be today wherever the Member is, in %s moment of a day in UTC", (_name, at) => {
    const now = TODAY * DAY + at;
    for (const day of [TODAY - 1, TODAY, TODAY + 1, TODAY + 1 + MAX_DAYS_AHEAD]) expect([day, refused(() => requirePlanDay(day, now))]).toEqual([day, "no refusal"]);
    expect(refused(() => requirePlanDay(TODAY - 2, now))).toBe("That day is over");
    expect(refused(() => requirePlanDay(TODAY + 2 + MAX_DAYS_AHEAD, now))).toBe("A Meal is planned at most 60 days ahead");
    expect([TODAY - 2, TODAY - 1].map((day) => isOver(day, now))).toEqual([true, false]);
    expect([TODAY - KEPT_DAYS - 1, TODAY - KEPT_DAYS].map((day) => isForgotten(day, now))).toEqual([true, false]);
  });

  it("is offered on a page from today on, as far as the backend takes it everywhere", () => {
    expect([TODAY - 1, TODAY, TODAY + MAX_DAYS_AHEAD, TODAY + MAX_DAYS_AHEAD + 1].map((day) => mayPlanOn(day, TODAY))).toEqual([false, true, true, false]);
  });

  it("is in words for a Parent, the same wherever the backend runs", () => {
    expect(placeInWords({ day: Date.UTC(2027, 0, 8) / DAY, slot: "dinner" })).toBe("dinner on Fri, Jan 8");
  });
});
