import { describe, expect, it } from "vitest";
import { dinnerAfter, foodOf, mealIn, mealsOn, nextDinner, openDinners, withOnItsWay, type PlannedMeal, type ShownMeal } from "./mealPlan";

const DAY_MS = 86_400_000;
const day = (date: string) => Date.parse(`${date}T00:00Z`) / DAY_MS;
const ZONE = "America/New_York";

describe("the dinner that comes next", () => {
  it.each([
    ["in the morning", "2027-01-06T08:00:00-05:00", "2027-01-06", false],
    ["at dinner", "2027-01-06T18:30:00-05:00", "2027-01-06", false],
    ["a minute before nine", "2027-01-06T20:59:00-05:00", "2027-01-06", false],
    ["at nine", "2027-01-06T21:00:00-05:00", "2027-01-07", true],
    ["a minute before midnight", "2027-01-06T23:59:00-05:00", "2027-01-07", true],
    ["a minute after it", "2027-01-07T00:01:00-05:00", "2027-01-07", false],
    // The clock shows 1:30 twice on this night.
    ["at 1:30 before the clock goes back", "2026-11-01T01:30:00-04:00", "2026-11-01", false],
    ["at 1:30 after it", "2026-11-01T01:30:00-05:00", "2026-11-01", false],
    ["on the evening of that day", "2026-11-01T21:00:00-05:00", "2026-11-02", true],
    ["on the evening of the day with 23 hours", "2027-03-14T20:59:00-04:00", "2027-03-14", false],
    ["a minute later", "2027-03-14T21:00:00-04:00", "2027-03-15", true],
  ])("%s", (_, at, date, isTomorrow) => {
    expect(nextDinner(Date.parse(at), ZONE)).toEqual({ day: day(date), isTomorrow });
  });

  it("is by the clock where the device is", () => {
    const at = Date.parse("2027-01-06T20:00:00-05:00");
    expect(nextDinner(at, "Europe/Paris").day).toBe(day("2027-01-07"));
    expect(nextDinner(at, "America/Los_Angeles").day).toBe(day("2027-01-06"));
  });
});

const meal = (_id: string, date: string, name: string, over: Partial<PlannedMeal> = {}) =>
  ({ _id, version: 1, day: day(date), slot: "dinner", kind: "words", name, recipeId: undefined, eaters: [], servings: undefined, wishedBy: [], plannedBy: undefined, byAgent: false, ...over }) as unknown as PlannedMeal;
const TACOS = meal("tacos", "2027-01-04", "Tacos");
const SOUP = meal("soup", "2027-01-05", "Soup");
const names = (meals: ShownMeal[]) => meals.map(({ name, day }) => `${name} ${new Date(day * DAY_MS).toISOString().slice(8, 10)}`).sort();

describe("the plan with what is on its way", () => {
  const isLate = false;
  const seen = ({ _id, version }: PlannedMeal) => ({ _id, version });

  it("has a new Meal at once, and leaves the place to whoever was first", () => {
    const { _id, ...pasta } = meal("", "2027-01-06", "Pasta");
    expect(names(withOnItsWay([TACOS], [{ kind: "plan", meal: pasta, isLate }]))).toEqual(["Pasta 06", "Tacos 04"]);
    expect(names(withOnItsWay([TACOS], [{ kind: "plan", meal: { ...pasta, day: TACOS.day }, isLate }]))).toEqual(["Tacos 04"]);
  });

  it("says of each whether it takes long", () => {
    const { _id, ...pasta } = meal("", "2027-01-06", "Pasta");
    expect(withOnItsWay([TACOS], [{ kind: "plan", meal: pasta, isLate: true }]).map((one) => one.isLate)).toEqual([undefined, true]);
  });

  it("moves one, and swaps two", () => {
    const to = { day: SOUP.day, slot: "dinner" as const };
    const from = { day: TACOS.day, slot: "dinner" as const };
    expect(names(withOnItsWay([TACOS], [{ kind: "move", seen: seen(TACOS), to, from, isLate }]))).toEqual(["Tacos 05"]);
    expect(names(withOnItsWay([TACOS, SOUP], [{ kind: "move", seen: seen(TACOS), to, from, other: seen(SOUP), isLate }]))).toEqual(["Soup 04", "Tacos 05"]);
  });

  it("changes one and takes one off, and nothing once the server has another version", () => {
    const changes = [
      { kind: "change" as const, seen: seen(TACOS), to: { name: "Fajitas" }, isLate },
      { kind: "takeOff" as const, seen: seen(SOUP), isLate },
    ];
    expect(names(withOnItsWay([TACOS, SOUP], changes))).toEqual(["Fajitas 04"]);
    expect(names(withOnItsWay([{ ...TACOS, version: 2, name: "Ramen" }, { ...SOUP, version: 2 }], changes))).toEqual(["Ramen 04", "Soup 05"]);
  });
});

describe("the Meals of a day", () => {
  it("come in the order of the day", () => {
    const meals = [TACOS, meal("eggs", "2027-01-04", "Eggs", { slot: "breakfast" }), meal("rice", "2027-01-04", "Rice", { slot: "lunch" }), SOUP];
    expect(mealsOn(meals, TACOS.day).map(({ name }) => name)).toEqual(["Eggs", "Rice", "Tacos"]);
    expect(mealIn(meals, { day: TACOS.day, slot: "lunch" })?.name).toBe("Rice");
    expect(mealIn(meals, { day: SOUP.day, slot: "lunch" })).toBeUndefined();
  });

  it("go back on the plan as what they were", () => {
    expect(foodOf(TACOS)).toEqual({ kind: "words", words: "Tacos" });
    expect(foodOf(meal("x", "2027-01-04", "Soup", { kind: "recipe", recipeId: "r1" as never }))).toEqual({ kind: "recipe", recipeId: "r1" });
    expect(foodOf(meal("x", "2027-01-04", "Leftovers", { kind: "leftovers" }))).toEqual({ kind: "leftovers" });
    expect(foodOf(meal("x", "2027-01-04", "Eating out", { kind: "eatingOut" }))).toEqual({ kind: "eatingOut" });
  });
});

describe("one dinner after the other", () => {
  it("goes through the empty ones, past those that were skipped, and back to one that is empty again", () => {
    const first = TACOS.day;
    const lunch = meal("rice", "2027-01-06", "Rice", { slot: "lunch" });
    expect(openDinners([TACOS, lunch], first, first + 3, [])).toEqual([first + 1, first + 2, first + 3]);
    expect(openDinners([TACOS], first, first + 3, [first + 2])).toEqual([first + 1, first + 3]);
    expect(openDinners([TACOS], first, first, [])).toEqual([]);
    expect(dinnerAfter([1, 3, 5], 3)).toBe(5);
    expect(dinnerAfter([1, 3, 5], 5)).toBe(1);
    expect(dinnerAfter([5], 5)).toBeNull();
    expect(dinnerAfter([], 5)).toBeNull();
  });
});
