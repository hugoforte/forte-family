// From the Meal Plan to the Shopping List: what the Meals need, and which of them are on
// the list. Who may call the functions is in meals.test.ts and shopping.test.ts. All of it
// is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Caller } from "./lib/access";
import type { AccessLevel } from "./lib/accessRules";
import { MAX_SERVED, MAX_TO_LIST, SLOTS, type Eating, type Food, type ToList } from "./lib/mealRules";
import { LOOK_AGAIN, readNeeds, readPlan } from "./lib/meals";
import { MAX_INGREDIENTS, MAX_STEPS } from "./lib/recipeRules";
import { bringIn, HOME_CHANGED, LIST_CHANGED } from "./lib/shopping";
import { MAX_ITEMS, MAX_OPEN_ITEMS, type ItemFields } from "./lib/shoppingRules";
import { everybody, NOW, refusal, TODAY, type Family, type Person } from "./test.tasks";

const [MON, TUE, WED] = [TODAY, TODAY + 1, TODAY + 2];
const DAY = 24 * 60 * 60_000;

const SOUP = { name: "Soup-word", servings: "4", ingredients: "2 onions-word\n1 cup lentils-word", steps: "Boil.-word" };
// Pat and Alex, Sam and Robin: a Family of four. Soup is on Monday, and on Tuesday for six.
async function family() {
  const f = await everybody();
  const { recipeId } = await f.as.pat.mutation(api.recipes.add, SOUP);
  const soup = await plan(f, MON, { kind: "recipe", recipeId: recipeId! });
  const more = await plan(f, TUE, { kind: "recipe", recipeId: recipeId! }, { servings: 6 });
  return { ...f, recipeId: recipeId!, soup, more };
}
type Kitchen = Awaited<ReturnType<typeof family>>;

const plan = async (f: Family, day: number, food: Food, who?: Eating, was?: string) => (await f.as.pat.mutation(api.meals.plan, { day, slot: "dinner", food, ...(who && { who }), ...(was && { was }) })).meal!.mealId as Id<"meals">;
const needsOf = async (f: Family, who: Person = "pat") => await f.as[who].query(api.meals.needs, { first: MON });
const mealOf = async (f: Family, mealId: string) => (await needsOf(f)).meals.find(({ _id }) => _id === mealId)!;
// What a page sends for Meals that it shows as they are now.
const shown = async (f: Family, ...mealIds: string[]): Promise<ToList[]> =>
  (await Promise.all(mealIds.map(async (id) => await mealOf(f, id)))).map(({ _id, needs, listed }) => ({ mealId: _id, print: needs!.print, ...(listed && { listedAt: listed.at }) }));
const bring = async (f: Family, meals: ToList[], items: ItemFields[] = [{ name: "Onions-word", amount: "2" }], who: Person = "pat") => await f.as[who].mutation(api.shopping.bringIn, { items, meals });
const listedOf = async (f: Family) => (await needsOf(f)).meals.map(({ listed }) => (listed ? (listed.isSame ? "listed" : "changed") : "new"));
const onList = async (f: Family) => (await f.as.pat.query(api.shopping.list, {})).open.map(({ name, amount }) => (amount === undefined ? name : `${name}: ${amount}`));
const marks = async (f: Family) => await f.t.run(async (ctx) => await ctx.db.query("mealsListed").collect());
const setAccess = async (f: Family, level: AccessLevel) => await f.as.pat.mutation(api.access.set, { subject: { kind: "member", memberId: f.ids.sam }, area: "food", level });
const versionOf = async (f: Family, mealId: string) => (await f.as.pat.query(api.meals.days, { first: MON })).meals.find(({ _id }) => _id === mealId)!.version;

const logs = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const log of logs) log.mockClear();
});
afterEach(() => {
  expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toMatch(/-word/i);
  vi.useRealTimers();
});

describe("what the Meals need", () => {
  it("is the Ingredients of each Recipe, and how many times for whoever eats", async () => {
    const f = await family();
    await plan(f, WED, { kind: "words", words: "Stew-word" });
    await plan(f, WED + 1, { kind: "leftovers" });
    await plan(f, WED + 2, { kind: "eatingOut" });
    const { meals, mayList } = await needsOf(f);
    const needs = { recipeId: f.recipeId, servings: "4", ingredients: SOUP.ingredients, print: expect.stringMatching(/^[0-9a-f]{64}$/) };
    expect(mayList).toBe(true);
    // Leftovers and eating out need nothing. What is only words says so on the page.
    expect(meals.map(({ listed, needs, ...meal }) => ({ ...meal, listed, needs }))).toEqual([
      { _id: f.soup, day: MON, slot: "dinner", name: "Soup-word", listed: undefined, needs: { ...needs, people: 4, times: 1 } },
      { _id: f.more, day: TUE, slot: "dinner", name: "Soup-word", listed: undefined, needs: { ...needs, people: 6, times: 1.5 } },
      { _id: expect.any(String), day: WED, slot: "dinner", name: "Stew-word", listed: undefined, needs: undefined },
    ]);
    expect(meals[0].needs!.print).not.toBe(meals[1].needs!.print);
  });

  it("goes by the Members who eat, and by everyone where nobody was chosen", async () => {
    const f = await family();
    const change = async (who: Eating) => await f.as.pat.mutation(api.meals.change, { mealId: f.soup, version: await versionOf(f, f.soup), who });
    const scaled = async () => {
      const { people, times } = (await mealOf(f, f.soup)).needs!;
      return [people, times];
    };
    await change({ eaters: [f.ids.pat, f.ids.sam] });
    expect(await scaled()).toEqual([2, 0.5]);
    await f.t.run(async (ctx) => await ctx.db.delete("members", f.ids.sam));
    // Somebody whom older code removed does not eat.
    expect(await scaled()).toEqual([1, 0.25]);
    await change({});
    expect(await scaled()).toEqual([3, 1]);
    for (const name of ["Ash", "Bo", "Cy"]) await f.t.run(async (ctx) => await ctx.db.insert("members", { name, email: `${name}@example.org`, role: "child" }));
    expect(await scaled()).toEqual([6, 1.5]);
    await f.as.pat.mutation(api.recipes.change, { recipeId: f.recipeId, version: 1, ...SOUP, servings: "one big pot" });
    expect(await scaled()).toEqual([6, null]);
  });

  it("is nothing of a Recipe that older code deleted", async () => {
    const f = await family();
    await f.t.run(async (ctx) => await ctx.db.delete("recipes", f.recipeId));
    expect((await needsOf(f)).meals.map(({ name, needs }) => [name, needs])).toEqual([["A deleted Recipe", undefined], ["A deleted Recipe", undefined]]);
  });

  it("is for a Member at Act to put on the list", async () => {
    const f = await family();
    expect((await needsOf(f, "sam")).mayList).toBe(true);
    for (const level of ["suggest", "see"] as const) {
      await setAccess(f, level);
      expect((await needsOf(f, "sam")).mayList).toBe(false);
    }
  });
});

describe("a Meal on the Shopping List", () => {
  it("is remembered, and stays so when it moves", async () => {
    const f = await family();
    expect(await listedOf(f)).toEqual(["new", "new"]);
    const said = await bring(f, await shown(f, f.soup));
    expect(said).toMatchObject({ there: 0, over: 0, meals: [{ mealId: f.soup, at: expect.closeTo(NOW, -2) }] });
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    expect((await f.as.pat.query(api.meals.days, { first: MON })).meals.map(({ isListed }) => isListed)).toEqual([true, false]);
    await f.as.pat.mutation(api.meals.move, { mealId: f.soup, version: 1, day: WED, slot: "lunch" });
    expect(await listedOf(f)).toEqual(["new", "listed"]);
  });

  it("says so when it needs something else by now, and not when only the steps are others", async () => {
    const f = await family();
    await bring(f, await shown(f, f.soup, f.more));
    await f.as.pat.mutation(api.recipes.change, { recipeId: f.recipeId, version: 1, ...SOUP, name: "Red soup-word", steps: "Boil longer." });
    expect(await listedOf(f)).toEqual(["listed", "listed"]);
    await f.as.pat.mutation(api.meals.change, { mealId: f.more, version: 1, who: { servings: 8 } });
    expect(await listedOf(f)).toEqual(["listed", "changed"]);
    await f.as.pat.mutation(api.meals.change, { mealId: f.more, version: 2, who: { servings: 6 } });
    expect(await listedOf(f)).toEqual(["listed", "listed"]);
    await f.as.pat.mutation(api.recipes.change, { recipeId: f.recipeId, version: 2, ...SOUP, ingredients: "3 onions-word" });
    expect(await listedOf(f)).toEqual(["changed", "changed"]);
  });

  it("is a new one with another Recipe, and the old one again once that is taken back", async () => {
    const f = await family();
    const { recipeId } = await f.as.pat.mutation(api.recipes.add, { ...SOUP, name: "Pie-word" });
    await bring(f, await shown(f, f.soup));
    await f.as.pat.mutation(api.meals.change, { mealId: f.soup, version: 1, food: { kind: "recipe", recipeId: recipeId! } });
    expect(await listedOf(f)).toEqual(["new", "new"]);
    expect((await f.as.pat.query(api.meals.days, { first: MON })).meals[0].isListed).toBe(false);
    await f.as.pat.mutation(api.meals.change, { mealId: f.soup, version: 2, food: { kind: "recipe", recipeId: f.recipeId } });
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    // As words it needs nothing that anyone knows.
    await f.as.pat.mutation(api.recipes.remove, { recipeId: f.recipeId, version: 1 });
    expect((await f.as.pat.query(api.meals.days, { first: MON })).meals[0].isListed).toBe(false);
  });

  it("goes on the list with its other Recipe as one that was never there", async () => {
    const f = await family();
    const { recipeId } = await f.as.pat.mutation(api.recipes.add, { ...SOUP, name: "Pie-word" });
    await bring(f, await shown(f, f.soup));
    await f.as.pat.mutation(api.meals.change, { mealId: f.soup, version: 1, food: { kind: "recipe", recipeId: recipeId! } });
    const [pie] = await shown(f, f.soup);
    expect(pie.listedAt).toBeUndefined();
    await bring(f, [pie]);
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    expect(await marks(f)).toHaveLength(1);
  });

  it("is still on it when somebody takes it off the plan and brings it back", async () => {
    const f = await family();
    await bring(f, await shown(f, f.soup, f.more));
    await f.as.pat.mutation(api.meals.takeOff, { mealId: f.soup, version: 1 });
    // Another Meal that is there says nothing of its own.
    const other = await plan(f, WED, { kind: "recipe", recipeId: f.recipeId }, undefined, f.more);
    expect((await mealOf(f, other)).listed).toBeUndefined();
    const back = await plan(f, MON, { kind: "recipe", recipeId: f.recipeId }, undefined, f.soup);
    expect((await mealOf(f, back)).listed).toMatchObject({ isSame: true });
    expect(await listedOf(f)).toEqual(["listed", "listed", "new"]);
    expect(await marks(f)).toHaveLength(2);
    expect(await refusal(plan(f, WED + 1, { kind: "leftovers" }, undefined, "no such id"))).toBe("no refusal");
    expect(await refusal(f.as.pat.mutation(api.meals.plan, { day: WED + 2, slot: "dinner", food: { kind: "leftovers" }, was: { soup: "Soup-word" } } as never))).toBe("was must be an id");
  });

  it("may have nothing left to buy: all of it is at home", async () => {
    const f = await family();
    expect(await bring(f, await shown(f, f.soup), [])).toMatchObject({ came: [], meals: [{ mealId: f.soup }] });
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    expect(await refusal(bring(f, [], []))).toMatch(/^Expected 1 to \d+ Items$/);
  });

  it("can go there again after a change, for whoever saw that it was there", async () => {
    const f = await family();
    await bring(f, await shown(f, f.soup));
    await f.as.pat.mutation(api.meals.change, { mealId: f.soup, version: 1, who: { servings: 8 } });
    vi.setSystemTime(NOW + 60_000);
    const { meals } = await bring(f, await shown(f, f.soup), [{ name: "Lentils-word" }]);
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    expect(await marks(f)).toHaveLength(1);
    // Taken back, it is on the list as it was before that press.
    await f.as.pat.mutation(api.shopping.takeBack, { came: [], meals });
    expect(await listedOf(f)).toEqual(["changed", "new"]);
    expect((await marks(f))[0].was).toBeUndefined();
  });

  it("is forgotten once it is over, and off the plan once it would be", async () => {
    const f = await family();
    const last = await plan(f, MON + 13, { kind: "recipe", recipeId: f.recipeId });
    await bring(f, await shown(f, f.soup, last));
    vi.setSystemTime(NOW + 11 * DAY);
    await f.as.pat.mutation(api.meals.takeOff, { mealId: last, version: 1 });
    const third = await plan(f, MON + 13, { kind: "recipe", recipeId: f.recipeId });
    await bring(f, await shown(f, third));
    // It can come back: it was put on the list long ago, and is still ahead. The other one is
    // over, and of the press before this one.
    expect((await marks(f)).map(({ mealId }) => mealId)).toEqual([f.soup, last, third]);
    vi.setSystemTime(NOW + 17 * DAY);
    const fourth = await plan(f, MON + 18, { kind: "recipe", recipeId: f.recipeId });
    await bring(f, (await f.as.pat.query(api.meals.needs, { first: MON + 17 })).meals.map(({ _id, needs }) => ({ mealId: _id, print: needs!.print })));
    expect((await marks(f)).map(({ mealId }) => mealId)).toEqual([third, fourth]);
  });

  // Else a tick for "at home" from before that press counted again, for what it used up.
  it("is still the last press after a later one that cleared it away was taken back", async () => {
    const f = await family();
    await bring(f, await shown(f, f.soup));
    const { lastListed: first } = await needsOf(f);
    vi.setSystemTime(NOW + 3 * DAY);
    const later = await plan(f, MON + 5, { kind: "recipe", recipeId: f.recipeId });
    const { came, meals } = await bring(f, await shown(f, later));
    await f.as.pat.mutation(api.shopping.takeBack, { came, meals });
    expect((await needsOf(f)).lastListed).toBe(first);
    const again = await shown(f, later);
    expect(await refusal(f.as.pat.mutation(api.shopping.bringIn, { items: [], meals: again, listedLast: 0 }))).toBe(HOME_CHANGED);
    // Two presses later nobody needs it.
    await bring(f, again);
    const more = await plan(f, MON + 6, { kind: "recipe", recipeId: f.recipeId });
    await bring(f, await shown(f, more));
    expect((await marks(f)).map(({ mealId }) => mealId)).toEqual([later, more]);
  });

  it("says nothing of who put it there", async () => {
    const f = await family();
    await bring(f, await shown(f, f.soup), undefined, "sam");
    expect(JSON.stringify(await marks(f))).not.toContain(f.ids.sam);
  });
});

describe("one press", () => {
  it("puts the Items and the Meals on the list once, whoever else presses at the same moment", async () => {
    const f = await family();
    const meals = await shown(f, f.soup, f.more);
    const answers = await Promise.all([bring(f, meals), refusal(bring(f, meals, [{ name: "Onions-word", amount: "9" }, { name: "Leeks-word" }], "alex"))]);
    expect(answers).toEqual([expect.objectContaining({ came: [expect.anything()] }), LOOK_AGAIN]);
    expect(await onList(f)).toEqual(["Onions-word: 2"]);
    // Nor again for whoever pressed: their page shows by now that it is there.
    expect(await refusal(bring(f, meals))).toBe(LOOK_AGAIN);
  });

  it("leaves a Meal that came in between for the next one", async () => {
    const f = await family();
    const meals = await shown(f, f.soup, f.more);
    await plan(f, WED, { kind: "recipe", recipeId: f.recipeId });
    await bring(f, meals);
    expect(await listedOf(f)).toEqual(["listed", "listed", "new"]);
  });

  it.each([
    ["for more people", async (f: Kitchen) => await f.as.alex.mutation(api.meals.change, { mealId: f.more, version: 1, who: { servings: 8 } })],
    ["of another Recipe", async (f: Kitchen) => await f.as.alex.mutation(api.recipes.change, { recipeId: f.recipeId, version: 1, ...SOUP, ingredients: "3 onions-word" })],
    ["off the plan", async (f: Kitchen) => await f.as.alex.mutation(api.meals.takeOff, { mealId: f.more, version: 1 })],
    ["something else", async (f: Kitchen) => await f.as.alex.mutation(api.meals.change, { mealId: f.more, version: 1, food: { kind: "leftovers" } })],
    ["on the list for something else", async (f: Kitchen) => {
      await bring(f, await shown(f, f.more), [{ name: "Leeks-word" }], "alex");
      await f.as.alex.mutation(api.meals.change, { mealId: f.more, version: 1, who: { servings: 6 } });
    }],
  ])("puts nothing there when a Meal is %s by then", async (_name, elsewhere) => {
    const f = await family();
    const meals = await shown(f, f.soup, f.more);
    await elsewhere(f);
    const before = await onList(f);
    expect(await refusal(bring(f, meals))).toBe(LOOK_AGAIN);
    expect(await onList(f)).toEqual(before);
    expect((await listedOf(f))[0]).toBe("new");
  });

  it.each([
    ["got it", async (f: Kitchen, itemId: string) => await f.as.alex.mutation(api.shopping.tick, { itemId, version: 1, got: true })],
    ["took it off", async (f: Kitchen, itemId: string, listedAt: number) => await f.as.alex.mutation(api.shopping.takeOff, { itemId, version: 1, listedAt })],
    ["wants less of it", async (f: Kitchen, itemId: string) => await f.as.alex.mutation(api.shopping.change, { itemId, version: 1, name: "Lentils-word", amount: "1 spoon" })],
  ])("puts nothing there when an Item that the Meals count on was there, and somebody %s by then", async (_name, elsewhere) => {
    const f = await family();
    await f.as.pat.mutation(api.shopping.add, { name: "Lentils-word", amount: "1 cup" });
    const [lentils] = (await f.as.pat.query(api.shopping.list, {})).open;
    const counted = [{ itemId: lentils._id as string, version: lentils.version }];
    const meals = await shown(f, f.soup);
    await elsewhere(f, lentils._id, lentils.listedAt);
    expect(await refusal(f.as.pat.mutation(api.shopping.bringIn, { items: [{ name: "Onions-word" }], meals, onList: counted }))).toBe(LIST_CHANGED);
    expect(await onList(f)).not.toContain("Onions-word");
    expect(await listedOf(f)).toEqual(["new", "new"]);
  });

  it("counts on an Item that is as it was, also in another Aisle", async () => {
    const f = await family();
    await f.as.pat.mutation(api.shopping.add, { name: "Lentils-word", amount: "1 cup" });
    const [{ _id, version, name, amount }] = (await f.as.pat.query(api.shopping.list, {})).open;
    await f.as.alex.mutation(api.shopping.change, { itemId: _id, version, name, amount, aisle: "bakery" });
    const press = async (onList: unknown) => await f.as.pat.mutation(api.shopping.bringIn, { items: [], meals: await shown(f, f.soup), onList } as never);
    for (const onList of ["Soup-word", [{ itemId: ["Soup-word"], version: 1 }], [{ itemId: "x", version: "Soup-word" }], Array.from({ length: MAX_ITEMS + 1 }, () => ({ itemId: "x", version: 1 }))])
      expect(await refusal(press(onList))).not.toMatch(/soup|no refusal/i);
    expect(await refusal(press([{ itemId: "no such id", version: 1 }]))).toBe(LIST_CHANGED);
    await press([{ itemId: _id, version }]);
    expect(await listedOf(f)).toEqual(["listed", "new"]);
  });

  it("is the last one that anybody knows of until it is taken back, whatever becomes of its Meals", async () => {
    const f = await family();
    const last = async (first = MON) => (await f.as.pat.query(api.meals.needs, { first })).lastListed;
    expect(await last()).toBeUndefined();
    const [first] = (await bring(f, await shown(f, f.soup))).meals;
    expect(await last()).toBe(first.at);
    // In the same moment it is another one all the same.
    const second = await bring(f, await shown(f, f.more), []);
    expect(second.meals[0].at).toBeGreaterThan(first.at);
    expect(await last()).toBe(second.meals[0].at);
    expect(await last(MON + 2)).toBe(second.meals[0].at);
    await f.as.pat.mutation(api.meals.change, { mealId: f.more, version: 1, food: { kind: "leftovers" } });
    expect(await last()).toBe(second.meals[0].at);
    await f.as.pat.mutation(api.meals.takeOff, { mealId: f.more, version: 2 });
    expect(await last()).toBe(second.meals[0].at);
    await f.as.pat.mutation(api.shopping.takeBack, { came: [], meals: second.meals });
    expect(await last()).toBe(first.at);
  });

  it("puts nothing there when it counts on what is at home, and other Meals went on the list since", async () => {
    const f = await family();
    const [soup, more] = await shown(f, f.soup, f.more);
    const press = async (meals: ToList[], listedLast?: unknown) => await f.as.pat.mutation(api.shopping.bringIn, { items: [], meals, listedLast } as never);
    const { lastListed } = await needsOf(f);
    expect(lastListed).toBeUndefined();
    await press([soup], 0);
    expect(await refusal(press([more], 0))).toBe(HOME_CHANGED);
    expect(await refusal(press([more], "Soup-word"))).not.toMatch(/soup|no refusal/i);
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    await press([more], (await needsOf(f)).lastListed);
    expect(await listedOf(f)).toEqual(["listed", "listed"]);
  });

  it("answers which amounts the list did not take, because it has its own", async () => {
    const f = await family();
    await f.as.alex.mutation(api.shopping.add, { name: "Lentils-word", amount: "1 cup" });
    await f.as.alex.mutation(api.shopping.add, { name: "Salt-word" });
    await f.as.alex.mutation(api.shopping.add, { name: "Leeks-word", amount: "2" });
    const said = await bring(f, await shown(f, f.soup), [{ name: "Onions-word", amount: "2" }, { name: "lentils-word", amount: "3 cups" }, { name: "Salt-word" }, { name: "Leeks-word", amount: "2" }]);
    // The same amount is there for something else.
    expect(said).toMatchObject({ there: 3, amended: 0, kept: [{ name: "Lentils-word", there: "1 cup", amount: "3 cups" }, { name: "Leeks-word", there: "2", amount: "2" }] });
    // Sam may not change an Item of Alex.
    const other = await bring(f, await shown(f, f.more), [{ name: "Salt-word", amount: "1 bag" }], "sam");
    expect(other).toMatchObject({ there: 1, amended: 0, kept: [{ name: "Salt-word", amount: "1 bag" }] });
    expect(await onList(f)).toContain("Salt-word");
    // One that was off the list had no amount there to keep, also when it comes twice.
    const [salt] = (await f.as.pat.query(api.shopping.list, {})).open.filter(({ name }) => name === "Salt-word");
    await f.as.alex.mutation(api.shopping.tick, { itemId: salt._id, version: salt.version, got: true });
    const again = await bring(f, [], [{ name: "Salt-word", amount: "1 bag" }, { name: "salt-word", amount: "2 bags" }]);
    expect(again).toMatchObject({ came: [{ itemId: salt._id }], there: 1, kept: [] });
  });

  it("knows an id that is none, and one of another table", async () => {
    const f = await family();
    const [{ print }] = await shown(f, f.soup);
    for (const mealId of ["no such id", f.recipeId, f.ids.pat]) expect(await refusal(bring(f, [{ mealId, print }]))).toBe(LOOK_AGAIN);
    // Named twice it is one Meal.
    const twice = await shown(f, f.soup, f.soup);
    expect((await bring(f, twice)).meals).toHaveLength(1);
    expect(await marks(f)).toHaveLength(1);
  });

  it("leaves the Meals to be put there again when one Item has no room", async () => {
    const f = await family();
    await f.as.pat.mutation(api.shopping.bringIn, { items: Array.from({ length: MAX_OPEN_ITEMS - 1 }, (_, i) => ({ name: `Item ${i}` })) });
    const said = await bring(f, await shown(f, f.soup), [{ name: "Onions-word" }, { name: "Lentils-word" }]);
    expect(said).toMatchObject({ over: 1, meals: [] });
    expect(said.came).toHaveLength(1);
    expect(await listedOf(f)).toEqual(["new", "new"]);
  });

  it("is nobody's but a Member's at Act, with Meals too", async () => {
    const f = await family();
    const meals = await shown(f, f.soup);
    for (const level of ["suggest", "see", "off"] as const) {
      await setAccess(f, level);
      expect(await refusal(bring(f, meals, undefined, "sam"))).toMatch(/^(Only a Member with Act in Food can do that|Access to Food is See: no changes|No Access to Food)$/);
    }
    for (const kind of ["agent", "familyAgent"] as const) {
      await f.as.pat.mutation(api.access.set, { subject: kind === "agent" ? { kind, memberId: f.ids.pat } : { kind }, area: "food", level: "act" });
      const asked = f.t.run(async (ctx: MutationCtx) => {
        const caller: Caller = kind === "agent" ? { kind, member: (await ctx.db.get("members", f.ids.pat))! } : { kind };
        return await bringIn(ctx, caller, { items: [], meals });
      });
      expect(await refusal(asked)).toBe("Only a Member with Act in Food can do that");
    }
    expect(await listedOf(f)).toEqual(["new", "new"]);
  });

  it("never repeats what was sent, whatever is wrong with it", async () => {
    const f = await family();
    for (const meals of ["Soup-word", ["Soup-word"], [{ mealId: ["Soup-word"] }], [{ mealId: "Soup-word", print: "Soup-word" }], Array.from({ length: MAX_TO_LIST + 1 }, () => ({ mealId: "Soup-word", print: "" }))])
      expect(await refusal(f.as.pat.mutation(api.shopping.bringIn, { items: [], meals } as never))).not.toMatch(/soup|no refusal/i);
  });
});

describe("a press that is taken back", () => {
  it("takes its Items off, and its Meals are new again; what others did since stays", async () => {
    const f = await family();
    const { came, meals } = await bring(f, await shown(f, f.soup, f.more), [{ name: "Onions-word" }, { name: "Lentils-word" }, { name: "Leeks-word" }]);
    await f.as.alex.mutation(api.shopping.tick, { itemId: came[0].itemId, version: 1, got: true });
    await f.as.alex.mutation(api.shopping.change, { itemId: came[1].itemId, version: 1, name: "Lentils-word", amount: "2 bags" });
    expect(await f.as.pat.mutation(api.shopping.takeBack, { came, meals })).toEqual({ gone: 1, stays: 2, mealsStay: 0 });
    expect(await onList(f)).toEqual(["Lentils-word: 2 bags"]);
    expect(await listedOf(f)).toEqual(["new", "new"]);
    expect(await marks(f)).toEqual([]);
  });

  it("finds a Meal that went off the plan and came back meanwhile, however often", async () => {
    const f = await family();
    const { came, meals } = await bring(f, await shown(f, f.soup));
    let mealId = f.soup;
    for (const _ of [1, 2]) {
      await f.as.alex.mutation(api.meals.takeOff, { mealId, version: 1 });
      mealId = await plan(f, MON, { kind: "recipe", recipeId: f.recipeId }, undefined, mealId);
    }
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    expect(await f.as.pat.mutation(api.shopping.takeBack, { came, meals })).toEqual({ gone: 1, stays: 0, mealsStay: 0 });
    expect(await onList(f)).toEqual([]);
    expect(await listedOf(f)).toEqual(["new", "new"]);
  });

  it("finds it too when a later press put that one on the list, and leaves it", async () => {
    const f = await family();
    const { meals } = await bring(f, await shown(f, f.soup));
    await f.as.alex.mutation(api.meals.takeOff, { mealId: f.soup, version: 1 });
    const back = await plan(f, MON, { kind: "recipe", recipeId: f.recipeId }, { servings: 8 }, f.soup);
    vi.setSystemTime(NOW + 60_000);
    const later = await bring(f, await shown(f, back), [], "alex");
    expect(await f.as.pat.mutation(api.shopping.takeBack, { came: [], meals })).toMatchObject({ mealsStay: 1 });
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    // Once that is taken back too, nothing is on the list for it.
    await f.as.alex.mutation(api.shopping.takeBack, { came: [], meals: later.meals });
    expect(await marks(f)).toEqual([]);
  });

  it("finds it by each id that it had, also when a press came between", async () => {
    const f = await family();
    const again = async (mealId: Id<"meals">) => {
      await f.as.alex.mutation(api.meals.takeOff, { mealId, version: 1 });
      return await plan(f, MON, { kind: "recipe", recipeId: f.recipeId }, undefined, mealId);
    };
    const first = await bring(f, await shown(f, f.soup), []);
    const second = await again(f.soup);
    const later = await bring(f, await shown(f, second), []);
    await again(second);
    expect(await f.as.pat.mutation(api.shopping.takeBack, { came: [], meals: later.meals })).toMatchObject({ mealsStay: 0 });
    expect((await marks(f)).map(({ at }) => at)).toEqual([first.meals[0].at]);
    await f.as.pat.mutation(api.shopping.takeBack, { came: [], meals: first.meals });
    expect(await marks(f)).toEqual([]);
  });

  it("leaves the Items that the Meals of a later press count on, whether they were seen there or came meanwhile", async () => {
    const f = await family();
    const { came, meals } = await bring(f, await shown(f, f.soup), [{ name: "Onions-word", amount: "2" }, { name: "Lentils-word" }, { name: "Leeks-word" }]);
    const onions = came[0];
    await f.as.alex.mutation(api.shopping.bringIn, { items: [{ name: "Lentils-word" }], meals: await shown(f, f.more), onList: [onions] });
    expect(await f.as.pat.mutation(api.shopping.takeBack, { came, meals })).toEqual({ gone: 1, stays: 2, mealsStay: 0 });
    expect(await onList(f)).toEqual(["Onions-word: 2", "Lentils-word"]);
    expect(await listedOf(f)).toEqual(["new", "listed"]);
  });

  it("leaves what somebody asked for since with a list or a Recipe of their own, without Meals", async () => {
    const f = await family();
    const { came, meals } = await bring(f, await shown(f, f.soup), [{ name: "Onions-word" }, { name: "Leeks-word" }]);
    await f.as.alex.mutation(api.shopping.bringIn, { items: [{ name: "Onions-word" }] });
    expect(await f.as.pat.mutation(api.shopping.takeBack, { came, meals })).toMatchObject({ gone: 1, stays: 1 });
    expect(await onList(f)).toEqual(["Onions-word"]);
  });

  it("leaves a Meal alone that a later press put on the list", async () => {
    const f = await family();
    const { meals } = await bring(f, await shown(f, f.soup, f.more));
    await f.as.pat.mutation(api.meals.change, { mealId: f.soup, version: 1, who: { servings: 8 } });
    vi.setSystemTime(NOW + 60_000);
    await bring(f, await shown(f, f.soup), [{ name: "Lentils-word" }], "alex");
    // And says so.
    expect(await f.as.pat.mutation(api.shopping.takeBack, { came: [], meals })).toEqual({ gone: 0, stays: 0, mealsStay: 1 });
    expect(await listedOf(f)).toEqual(["listed", "new"]);
    // Pressed twice, the second time finds nothing of its own.
    expect(await f.as.pat.mutation(api.shopping.takeBack, { came: [], meals: [meals[1]] })).toEqual({ gone: 0, stays: 0, mealsStay: 0 });
    for (const mealId of ["no such id", f.ids.pat]) expect(await f.as.pat.mutation(api.shopping.takeBack, { came: [], meals: [{ mealId, at: NOW }] })).toEqual({ gone: 0, stays: 0, mealsStay: 0 });
    expect(await refusal(f.as.pat.mutation(api.shopping.takeBack, { came: [], meals: Array.from({ length: MAX_TO_LIST + 1 }, () => meals[0]) }))).toBe("Expected the ids of Meals");
  });
});

// Convex stops a function that reads more than 16 MiB or 32,000 documents.
describe("what a look costs", () => {
  const costOf = async (f: Family, read: (ctx: QueryCtx, caller: Caller) => Promise<unknown>) =>
    await f.t.run(async (ctx) => {
      const caller: Caller = { kind: "member", member: (await ctx.db.get("members", f.ids.pat))! };
      const before = await ctx.meta.getTransactionMetrics();
      await read(ctx, caller);
      const after = await ctx.meta.getTransactionMetrics();
      return { documents: after.documentsRead.used - before.documentsRead.used, bytes: after.bytesRead.used - before.bytesRead.used };
    });

  it("is far within Convex's limits when each Meal of two weeks is another long Recipe, and once for one in many Meals", async () => {
    const f = await everybody();
    const put = async (day: number, slot: string, recipeId: Id<"recipes">, over: Partial<Doc<"meals">> = {}) => await f.t.run(async (ctx) => void (await ctx.db.insert("meals", { day, slot, kind: "recipe", recipeId, version: 1, servings: MAX_SERVED, ...over })));
    // Three bytes a letter.
    const long = { ingredients: "\u20AC".repeat(MAX_INGREDIENTS), steps: "\u20AC".repeat(MAX_STEPS) };
    for (let i = 0; i < MAX_TO_LIST; i++) {
      const { recipeId } = await f.as.pat.mutation(api.recipes.add, { name: `Recipe ${i}`, servings: "4", ...long });
      await put(MON + Math.floor(i / 3), SLOTS[i % 3], recipeId!);
    }
    const all = await costOf(f, async (ctx, caller) => await readNeeds(ctx, caller, MON));
    // Each Recipe, its name once more, and the Members twice.
    expect(all.documents).toBe(4 * MAX_TO_LIST + 2 * 4);
    expect(all.bytes).toBeLessThan(6 * 1024 * 1024);
    // The plan itself, which phones have open all day, reads none of these texts.
    expect((await costOf(f, async (ctx, caller) => await readPlan(ctx, caller, MON))).bytes).toBeLessThan(100 * 1024);
  });
});
