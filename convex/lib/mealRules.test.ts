// What a Meal may say, and for which days. All of it is made up.
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { isForgotten, isOver, isSameEating, isSameFood, KEPT_DAYS, MAX_DAYS_AHEAD, MAX_MEAL_WORDS, MAX_SERVED, MAX_TO_LIST, mayPlanOn, parseEating, parseFood, parsePlace, parseToList, placeInWords, requirePlanDay, scaleOf, servesOf } from "./mealRules";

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

describe("for how many a Recipe is", () => {
  it.each([
    ["4", 4, 4],
    ["4 people", 4, 4],
    ["For 4", 4, 4],
    ["Serves 4", 4, 4],
    ["serves about 6 people.", 6, 6],
    ["1 person", 1, 1],
    ["4 to 6", 4, 6],
    ["4-6 servings", 4, 6],
    ["4 – 6", 4, 6],
    ["2 or 3 portions", 2, 3],
    ["Makes 8 servings", 8, 8],
    ["Yield: 12 servings", 12, 12],
  ])("%s", (text, from, to) => expect(servesOf(text)).toEqual({ from, to }));

  // How many people eat 12 muffins, nobody knows.
  it.each([undefined, "", "a crowd", "12 muffins", "makes 12", "Makes 12 muffins", "1 loaf", "four", "0", "6 to 4", "4 (2 each)", "4 or more, if hungry", "1.5 l", "400"])("%s does not say", (text) => expect(servesOf(text)).toBeNull());
});

describe("how many times a Recipe is cooked", () => {
  const [four, some] = [{ from: 4, to: 4 }, { from: 4, to: 6 }];
  it("is as many times as whoever eats needs, once somebody chose that", () => {
    expect(scaleOf(four, { servings: 6 }, 4)).toEqual({ people: 6, times: 1.5 });
    expect(scaleOf(four, { servings: 2 }, 4)).toEqual({ people: 2, times: 0.5 });
    expect(scaleOf(four, { eaters: ["a", "b", "c"] }, 4)).toEqual({ people: 3, times: 0.75 });
    // The number says more than the names: Sam brings a friend.
    expect(scaleOf(four, { eaters: ["a", "b", "c"], servings: 4 }, 9)).toEqual({ people: 4, times: 1 });
  });

  it("is never less than the Recipe where nobody chose, and more for a big Family", () => {
    expect(scaleOf(four, {}, 4)).toEqual({ people: 4, times: 1 });
    expect(scaleOf(four, {}, 3)).toEqual({ people: 3, times: 1 });
    expect(scaleOf(four, { eaters: [] }, 5)).toEqual({ people: 5, times: 1.25 });
  });

  it("goes by the smallest number of “4 to 6”, so that it is enough", () => {
    for (const servings of [4, 5, 6]) expect(scaleOf(some, { servings }, 4)).toEqual({ people: servings, times: 1 });
    expect(scaleOf(some, { servings: 8 }, 4)).toEqual({ people: 8, times: 2 });
    expect(scaleOf(some, { servings: 3 }, 4)).toEqual({ people: 3, times: 0.75 });
    expect(scaleOf(some, {}, 3)).toEqual({ people: 3, times: 1 });
  });

  it("is not known where the Recipe does not say", () => {
    expect(scaleOf(null, { servings: 6 }, 4)).toEqual({ people: 6, times: null });
    expect(scaleOf(null, {}, 4)).toEqual({ people: 4, times: null });
  });
});

describe("the Meals that go on the Shopping List", () => {
  it("are what a page showed, and no more of what was sent", () => {
    expect(parseToList([{ mealId: "a", print: "p", listedAt: 7, name: "Soup" }, { mealId: "b", print: "q" }])).toEqual([{ mealId: "a", print: "p", listedAt: 7 }, { mealId: "b", print: "q" }]);
    expect(parseToList([])).toEqual([]);
    for (const [raw, said] of [
      ["Soup", "Expected at most 42 Meals"],
      [Array.from({ length: MAX_TO_LIST + 1 }, () => ({ mealId: "a", print: "p" })), "Expected at most 42 Meals"],
      [["Soup"], "Expected an object"],
      [[{ print: "Soup" }], "mealId must be an id"],
      [[{ mealId: "a", print: ["Soup"] }], "Expected what a Meal needs"],
      [[{ mealId: "a", print: "p", listedAt: "Soup" }], "Expected when a Meal was listed"],
    ] as const) expect(refused(() => parseToList(raw))).toBe(said);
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
