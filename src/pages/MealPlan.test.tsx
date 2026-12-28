// The pages of the Meal Plan, through the whole app, by the clock of New York. Which
// change is allowed is tested in convex/meals.test.ts: here, that the pages offer it, say
// what came of it and take it back.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_MEAL_WORDS } from "../../convex/lib/mealRules";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { day, kitchen, meal, mealElsewhere, planElsewhere, recipeDeletedElsewhere, recipeMeal, startKitchen, wantedBy } from "../test/mealBackend";
import { holdLine, recipe, recipeElsewhere, refresh, shop } from "../test/shoppingBackend";
import { dana, kim, theo } from "../test/taskBackend";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/shoppingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

// A Wednesday, in the afternoon.
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00-05:00`);
const NOW = at("2027-01-06", "15:10");
const MON = "2027-01-04";
const WED = "2027-01-06";
const THU = "2027-01-07";
const FRI = "2027-01-08";
const soup = recipe("soup", "Lentil soup", { ingredients: "2 onions\nred lentils" });
const pasta = recipe("pasta", "Pasta with peas", { ingredients: "peas" });
const waffles = recipe("waffles", "Waffles", { ingredients: "2 eggs" });

const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const link = (name: string | RegExp) => screen.getByRole("link", { name });
let presses = 0;
const count = () => void presses++;
const press = (name: string | RegExp) => (count(), act(async () => void fireEvent.click(button(name))));
const follow = (name: string | RegExp) => (count(), act(async () => void fireEvent.click(link(name))));
const field = () => screen.getByRole("textbox", { name: "A Recipe, or your own words" }) as HTMLInputElement;
const write = (value: string) => act(async () => void fireEvent.change(field(), { target: { value } }));
const enter = () => (count(), act(async () => void fireEvent.submit(field().form!)));
const options = () => within(screen.getByRole("list", { name: "What there is to choose from" })).getAllByRole("button").map(text);
const option = (name: string) => within(screen.getByRole("list", { name: "What there is to choose from" })).getByRole("button", { name: new RegExp(`^${name}`) });
const choose = (name: string) => (count(), act(async () => void fireEvent.click(option(name))));
const heading = (level: number) => screen.queryAllByRole("heading", { level }).map(text);
const alerts = () => screen.queryAllByRole("alert").map(text);
const statuses = () => screen.queryAllByRole("status").map(text).filter(Boolean);
const calls = (name: string) => shop.calls.filter(([called]) => called === `meals:${name}`).map(([, args]) => args);
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
// What each day of a week says beside its date.
const week = (which: 0 | 1) => {
  const list = screen.getAllByRole("list", { name: /^Meals, / })[which];
  return [...list.querySelectorAll(":scope > .day")].map((li) => text(li.querySelector(".day-items")));
};
const planned = () => kitchen.meals.map((one) => `${new Date(one.day * 86_400_000).toISOString().slice(5, 10)} ${one.slot} ${one.recipeId ?? one.words ?? one.kind}`).sort();
const rest = () => act(async () => void (await vi.advanceTimersByTimeAsync(800)));

function show(address = "/food/plan", viewer = dana) {
  shop.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  presses = 0;
  return router;
}
const where = (router: ReturnType<typeof show>) => `${router.state.location.pathname}${router.state.location.search}`;

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "confirm").mockReturnValue(true);
  signOut.mockReset();
  startKitchen({
    recipes: [soup, pasta, waffles],
    meals: [meal("tacos", MON, "Tacos"), recipeMeal("wed", WED, "soup", { plannedBy: "kim" }), recipeMeal("fri", FRI, "pasta", { eaters: ["dana", "kim"], servings: 5 })],
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the weeks", () => {
  it("shows this one and the next, with each dinner, who eats and what is still empty", () => {
    show();
    expect(heading(2).slice(0, 2)).toEqual(["This week, Jan 4 to Jan 10", "Next week, Jan 11 to Jan 17"]);
    expect(week(0)).toEqual(["Tacos", "No dinner planned", "Lentil soup", "Plan dinner", "Pasta with peas Dana, Kim · For 5", "Plan dinner", "Plan dinner"]);
    expect(week(1)).toEqual(Array(7).fill("Plan dinner"));
    expect(link(/^Pasta with peas/)).toHaveAttribute("href", `/food/plan/${FRI}/dinner`);
    expect(link("Plan dinner on Thursday, January 7")).toHaveAttribute("href", `/food/plan/${THU}/dinner`);
  });

  it("opens on a Sunday evening with the days that matter", () => {
    vi.setSystemTime(at("2027-01-10", "20:00"));
    show();
    expect(week(0).at(-1)).toBe("Plan dinner");
    expect(week(1)).toHaveLength(7);
    expect(link("Plan the week")).toHaveAttribute("href", "/food/plan/week?from=2027-01-10");
    // After dinner the next one is Monday's.
    cleanup();
    vi.setSystemTime(at("2027-01-10", "21:00"));
    show();
    expect(link("Plan the week")).toHaveAttribute("href", "/food/plan/week?from=2027-01-11");
  });

  it("shows breakfast and lunch where they are planned, in the order of the day", () => {
    startKitchen({ meals: [meal("d", THU, "Rice"), meal("b", THU, "Oatmeal", { slot: "breakfast" }), meal("l", FRI, "Salad", { slot: "lunch" })] });
    show();
    expect(week(0).slice(3, 5)).toEqual(["Oatmeal BreakfastRice", "Salad LunchPlan dinner"]);
  });

  it("goes to another week and comes back to it from a day", async () => {
    const router = show();
    await follow(/^Next week/);
    expect(where(router)).toBe("/food/plan?week=2027-01-11");
    expect(heading(2).slice(0, 2)).toEqual(["Jan 11 to Jan 17", "Jan 18 to Jan 24"]);
    await follow("Plan dinner on Tuesday, January 19");
    await choose("Waffles");
    expect(where(router)).toBe("/food/plan?week=2027-01-11");
    await follow(/^Waffles/);
    await follow(/Back to.*Meal Plan/);
    expect(where(router)).toBe("/food/plan?week=2027-01-11");
  });

  it("folds the days that are over, and shows them when asked", async () => {
    show();
    const box = screen.getAllByRole("list", { name: /^Meals, / })[0].parentElement!;
    expect(box).toHaveClass("folds-past");
    expect([...box.querySelectorAll(".day-past")]).toHaveLength(2);
    expect(button("Show the days that are over")).toHaveAttribute("aria-expanded", "false");
    await press("Show the days that are over");
    expect(box).not.toHaveClass("folds-past");
    expect(button("Hide the days that are over")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("button", { name: /that are over/ })).toHaveLength(1);
    cleanup();
    // Whoever goes back to a week that is over wants to see it.
    show("/food/plan?week=2026-12-28");
    const boxes = screen.getAllByRole("list", { name: /^Meals, / }).map((list) => list.parentElement!.classList.contains("folds-past"));
    expect(boxes).toEqual([false, true]);
    expect(screen.getAllByRole("button", { name: /that are over/ })).toHaveLength(1);
  });

  it("offers to plan the week while a dinner is missing, and comes back to the weeks it was opened from", async () => {
    const router = show("/food/plan?week=2027-01-11");
    await follow("Plan the week");
    expect(where(router)).toBe("/food/plan/week?from=2027-01-11");
    await follow(/Back to.*Meal Plan/);
    expect(where(router)).toBe("/food/plan?week=2027-01-11");
    act(() => planElsewhere(() => Array.from({ length: 14 }, (_, i) => meal(`m${i}`, new Date((day("2027-01-11") + i) * 86_400_000).toISOString().slice(0, 10), "Rice"))));
    expect(screen.queryByRole("link", { name: "Plan the week" })).toBeNull();
    cleanup();
    show("/food/plan?week=2026-12-21");
    expect(week(1)).toEqual(Array(7).fill("No dinner planned"));
    expect(screen.queryByRole("link", { name: "Plan the week" })).toBeNull();
  });

  it("says that it loads, and why not when there is no Access", () => {
    shop.answers["meals:days"] = "loading";
    show();
    expect(week(0)).toEqual(Array(7).fill("Loading…"));
    expect(screen.queryByRole("link", { name: /Plan/ })?.textContent).toBe("Meal Plan");
    cleanup();
    startKitchen();
    shop.level = "off";
    show("/food/plan", theo);
    expect(alerts()).toEqual(["No Access to Food"]);
  });

  it("offers nothing to whoever may only see it", () => {
    shop.level = "see";
    show("/food/plan", theo);
    expect(week(0)[3]).toBe("No dinner planned");
    expect(screen.queryByRole("link", { name: "Plan the week" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Wishes" })).toBeNull();
    cleanup();
    show(`/food/plan/${WED}/dinner`, theo);
    expect(heading(2)).toEqual(["Lentil soup"]);
    expect(screen.queryAllByRole("button").map(text)).toEqual(["Sign out"]);
    cleanup();
    show(`/food/plan/${THU}/dinner`, theo);
    expect(screen.getByText("Nothing is planned yet.")).toBeInTheDocument();
  });
});

describe("planning the week", () => {
  it("takes eight presses for seven dinners, three of them from Recipes", async () => {
    startKitchen({ recipes: [soup, pasta, waffles] });
    const router = show();
    await follow("Plan the week");
    expect(where(router)).toBe(`/food/plan/week?from=${WED}`);
    expect(heading(2)).toEqual(["Wednesday, January 6"]);
    const pressOn = async (next: string, choice: () => Promise<unknown>) => {
      await choice();
      await rest();
      expect(heading(2)).toEqual([next]);
    };
    await pressOn("Thursday, January 7", () => choose("Lentil soup"));
    await pressOn("Friday, January 8", () => choose("Waffles"));
    await pressOn("Saturday, January 9", () => choose("Pasta with peas"));
    await pressOn("Sunday, January 10", () => press("Leftovers"));
    await pressOn("Monday, January 11", () => press("Eating out"));
    await write("Tacos");
    await pressOn("Tuesday, January 12", enter);
    await write("Rice and beans");
    await pressOn("That is all", enter);
    expect(presses).toBe(8);
    expect(planned()).toEqual(["01-06 dinner soup", "01-07 dinner waffles", "01-08 dinner pasta", "01-09 dinner leftovers", "01-10 dinner eatingOut", "01-11 dinner Tacos", "01-12 dinner Rice and beans"]);
    expect(screen.getByText("7 of 7 dinners are planned, from Wednesday, January 6 to Tuesday, January 12.")).toBeInTheDocument();
    await press("Go on with the days after that");
    expect(heading(2)).toEqual(["Wednesday, January 13"]);
  });

  it("goes on at once while nothing is saved yet, and sends each once", async () => {
    show("/food/plan/week");
    const go = holdLine(true);
    expect(heading(2)).toEqual(["Thursday, January 7"]);
    await choose("Waffles");
    expect(heading(2)).toEqual(["Saturday, January 9"]);
    expect(statuses()).toContain("Dinner on Thursday, January 7: Waffles.");
    expect(statuses()).toContain("No connection. What you did is sent as soon as there is one: keep this page open.");
    expect(has("Undo")).toBe(false);
    await rest();
    await press("Leftovers");
    expect(leaves()).toBe(false);
    await go();
    expect(planned().slice(2)).toEqual(["01-07 dinner waffles", "01-08 dinner pasta", "01-09 dinner leftovers"]);
    expect(calls("plan")).toHaveLength(2);
    expect(leaves()).toBe(true);
    expect(has("Undo")).toBe(true);
  });

  it("goes on saying what was done last when an earlier answer comes", async () => {
    show("/food/plan/week");
    const goFirst = holdLine();
    await choose("Waffles");
    await rest();
    const goLast = holdLine();
    await press("Leftovers");
    await goFirst();
    expect(statuses()).toEqual(["Dinner on Saturday, January 9: Leftovers."]);
    expect(has("Undo")).toBe(false);
    await goLast();
    await press("Undo");
    expect(planned().slice(2)).toEqual(["01-07 dinner waffles", "01-08 dinner pasta"]);
  });

  it("stays at the top when it opens, once the plan is there", async () => {
    shop.answers["meals:days"] = "loading";
    show("/food/plan/week");
    vi.mocked(window.scrollTo).mockClear();
    delete shop.answers["meals:days"];
    refresh();
    expect(heading(2)).toEqual(["Thursday, January 7"]);
    expect(screen.getByRole("heading", { level: 2 })).not.toHaveFocus();
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it("does not take the second tap of two for the next day, but takes words at once", async () => {
    show("/food/plan/week");
    await choose("Waffles");
    await choose("Waffles");
    await press("Leftovers");
    await press("Skip this day");
    expect(heading(2)).toEqual(["Saturday, January 9"]);
    expect(option("Waffles")).toHaveAttribute("aria-disabled", "true");
    expect(calls("plan")).toHaveLength(1);
    await write("Tacos");
    await enter();
    expect(heading(2)).toEqual(["Sunday, January 10"]);
    await rest();
    expect(option("Waffles")).toHaveAttribute("aria-disabled", "false");
  });

  it("keeps the keyboard open for whoever types, and begins each other day at its top", async () => {
    show("/food/plan/week");
    field().focus();
    await write("Tacos");
    await enter();
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue("");
    await rest();
    option("Waffles").focus();
    vi.mocked(window.scrollTo).mockClear();
    await choose("Waffles");
    expect(screen.getByRole("heading", { level: 2 })).toHaveFocus();
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it("skips a day, and says how many are planned", async () => {
    show("/food/plan/week");
    for (const next of ["Saturday, January 9", "Sunday, January 10", "Monday, January 11", "Tuesday, January 12", "That is all"]) {
      await press("Skip this day");
      await rest();
      expect(heading(2)).toEqual([next]);
    }
    expect(screen.getByText(/^2 of 7 dinners are planned/)).toBeInTheDocument();
    expect(calls("plan")).toEqual([]);
  });

  it("takes the last one back and asks for that day again", async () => {
    show("/food/plan/week");
    await choose("Waffles");
    await rest();
    const go = holdLine();
    await press("Undo");
    expect(heading(2)).toEqual(["Thursday, January 7"]);
    expect(screen.queryByText(/meanwhile/)).toBeNull();
    // The second tap on "Undo" is not meant for what stands there now.
    await choose("Lentil soup");
    expect(calls("plan")).toHaveLength(1);
    await go();
    expect(statuses()).toContain("Taken back.");
    expect(planned()).toHaveLength(3);
    await rest();
    await choose("Lentil soup");
    expect(planned()).toContain("01-07 dinner soup");
  });

  it("says when somebody plans the day meanwhile, and overwrites nothing", async () => {
    show("/food/plan/week");
    await write("Tac");
    act(() => planElsewhere((meals) => [...meals, meal("hers", THU, "Curry", { plannedBy: "kim" })]));
    expect(screen.getByText(/^Kim Marlowe planned this day meanwhile/)).toHaveTextContent("Kim Marlowe planned this day meanwhile: Curry.");
    expect(screen.queryByRole("textbox")).toBeNull();
    await press("Go on");
    expect(heading(2)).toEqual(["Saturday, January 9"]);
    expect(field()).toHaveValue("Tac");
    expect(calls("plan")).toEqual([]);
  });

  it("says which day was not planned and what was lost, and asks for it again at the end", async () => {
    show("/food/plan/week");
    shop.failure = new ConvexError("Somebody planned something else there meanwhile. Look at it, then choose again");
    await write("Tacos");
    await enter();
    expect(alerts()).toEqual(["“Tacos” is not planned for dinner on Thursday, January 7. Somebody planned something else there meanwhile. Look at it, then choose again"]);
    expect([statuses(), has("Undo")]).toEqual([[], false]);
    // A refusal is no fault of the app.
    expect(logged).not.toHaveBeenCalled();
    for (const _ of [1, 2, 3, 4]) {
      await rest();
      await press("Leftovers");
    }
    expect(heading(2)).toEqual(["Thursday, January 7"]);
    expect(alerts()).toHaveLength(1);
  });

  it("says nothing of a Meal to the log when the server fails", async () => {
    show("/food/plan/week");
    shop.failure = new Error("boom");
    await write("Secret stew");
    await enter();
    expect(alerts()).toEqual(["“Secret stew” is not planned for dinner on Thursday, January 7. Something went wrong. Try again."]);
    expect(logged.mock.calls).toEqual([["A change of the Meal Plan was not saved"]]);
  });

  it.each([
    ["before dinner is over", "20:59", "Wednesday, January 6"],
    ["from nine in the evening on", "21:00", "Thursday, January 7"],
  ])("starts with the dinner that comes next, %s", (_, time, first) => {
    startKitchen();
    vi.setSystemTime(at(WED, time));
    show("/food/plan/week");
    expect(heading(2)).toEqual([first]);
  });

  it("starts with a later week when asked, and with today for a day that is over or none", () => {
    startKitchen();
    show("/food/plan/week?from=2027-01-18");
    expect(heading(2)).toEqual(["Monday, January 18"]);
    for (const from of ["2027-01-01", "2028-01-01", "soon"]) {
      cleanup();
      show(`/food/plan/week?from=${from}`);
      expect(heading(2)).toEqual(["Wednesday, January 6"]);
    }
  });

  it("does not ask for a day that is too far ahead", async () => {
    startKitchen();
    show("/food/plan/week?from=2027-03-06");
    await press("Leftovers");
    await rest();
    await press("Leftovers");
    expect(heading(2)).toEqual(["That is all"]);
    expect(has("Go on with the days after that")).toBe(false);
  });

  it("is not for a Child", () => {
    show("/food/plan/week", theo);
    expect(alerts()).toEqual(["You cannot plan here. You can wish for a Meal on the page of the Meal Plan."]);
  });
});

describe("what there is to choose from", () => {
  it("has the Wishes first, then every Recipe, and says what is on the plan already", () => {
    kitchen.wishes = [{ _id: "w1", memberId: "theo", kind: "recipe", recipeId: "waffles" }, { _id: "w2", memberId: "mia", kind: "words", words: "Sushi" }];
    show("/food/plan/week");
    expect(options()).toEqual(["Waffles Wish of Theo", "Sushi Wish of Mia", "Lentil soup On the plan: Wed", "Pasta with peas On the plan: Fri"]);
  });

  it("has a Wish of each Member before the second one of anybody, and says how many more there are", () => {
    kitchen.wishes = [...Array.from({ length: 7 }, (_, i) => ({ _id: `t${i}`, memberId: "theo", kind: "words", words: `Sushi ${i}` })), { _id: "m", memberId: "mia", kind: "words", words: "Pizza" }];
    show("/food/plan/week");
    expect(options().slice(0, 5)).toEqual(["Sushi 0 Wish of Theo", "Pizza Wish of Mia", "Sushi 1 Wish of Theo", "Sushi 2 Wish of Theo", "Sushi 3 Wish of Theo"]);
    expect(screen.getByText("3 more Wishes are on the page of the Meal Plan.")).toBeInTheDocument();
  });

  it("finds a Recipe by a part of its name or an Ingredient, with the own words first", async () => {
    show("/food/plan/week");
    await write("eggs");
    expect(options()).toEqual(["eggs In your own words", "Waffles In the Ingredients"]);
    await write("lentil SOUP");
    expect(options()).toEqual(["Lentil soup On the plan: Wed"]);
    await enter();
    expect(planned()).toContain("01-07 dinner soup");
  });

  it("takes own words while the Recipes load", async () => {
    shop.answers["recipes:list"] = "loading";
    show("/food/plan/week");
    expect(statuses()).toContain("Loading the Recipes…");
    await write("  Rice   and beans ");
    await enter();
    expect(calls("plan")).toEqual([{ day: day(THU), slot: "dinner", food: { kind: "words", words: "Rice and beans" } }]);
  });

  it("says why words are too many and keeps them, and does nothing with none", async () => {
    show("/food/plan/week");
    await enter();
    expect(alerts()).toEqual([]);
    await write("a".repeat(MAX_MEAL_WORDS + 1));
    await enter();
    expect(alerts()).toEqual([`A Meal is at most ${MAX_MEAL_WORDS} characters`]);
    expect(field().value).toHaveLength(MAX_MEAL_WORDS + 1);
    expect(calls("plan")).toEqual([]);
  });

  it("shows the first of many Recipes and says how to find the rest", async () => {
    startKitchen({ recipes: Array.from({ length: 33 }, (_, i) => recipe(`r${i}`, `Dish ${String(i).padStart(2, "0")}`)) });
    show("/food/plan/week");
    expect(options()).toHaveLength(30);
    expect(screen.getByText("3 more Recipes: type a part of the name.")).toBeInTheDocument();
    await write("Dish 32");
    expect(options()).toEqual(["Dish 32"]);
  });
});

describe("one Meal", () => {
  it("is planned in two presses from the week, which then says so and takes it back", async () => {
    const router = show();
    await follow("Plan dinner on Thursday, January 7");
    expect(heading(1)).toEqual(["Thursday, January 7"]);
    expect(heading(2)).toEqual(["Dinner"]);
    await choose("Waffles");
    expect(presses).toBe(2);
    expect(where(router)).toBe("/food/plan");
    expect(week(0)[3]).toBe("Waffles");
    expect(statuses()).toEqual(["Dinner on Thursday, January 7: Waffles."]);
    expect(screen.getByText("Dinner on Thursday, January 7: Waffles.")).toHaveFocus();
    await press("Undo");
    expect(week(0)[3]).toBe("Plan dinner");
    expect(statuses()).toEqual(["Taken back."]);
    expect(has("Undo")).toBe(false);
  });

  it.each([
    ["planned it from another phone", () => wantedBy(kim, "plan", { day: day(THU), slot: "dinner", food: { kind: "recipe", recipeId: "waffles" } })],
    ["chose it for the Meal that is there", () => wantedBy(kim, "change", { mealId: kitchen.meals.at(-1)!._id, version: 1, food: { kind: "words", words: "Waffles" } })],
  ])("stays when whoever planned it takes it back after somebody else %s too", async (_, want) => {
    show(`/food/plan/${THU}/dinner`);
    await choose("Waffles");
    act(want);
    expect([week(0)[3], has("Undo")]).toEqual(["Waffles", true]);
    await press("Undo");
    expect(week(0)[3]).toBe("Waffles");
    expect(alerts()).toEqual(["That is not taken back. This Meal changed since, or somebody else wants it too. Look at it again"]);
  });

  it("is a breakfast or a lunch as well", async () => {
    show(`/food/plan/${THU}/dinner`);
    await follow("Breakfast");
    expect(heading(2)).toEqual(["Breakfast"]);
    await write("Oatmeal");
    await enter();
    expect(week(0)[3]).toBe("Oatmeal BreakfastPlan dinner");
  });

  it("says what it is, who eats, who wished for it and who planned it, and leads to the Recipe", () => {
    kitchen.meals = [recipeMeal("fri", FRI, "pasta", { eaters: ["dana", "theo"], servings: 5, wishedBy: ["mia"], plannedBy: "kim", byAgent: true }), meal("one", THU, "Rice", { servings: 1 })];
    show(`/food/plan/${FRI}/dinner`);
    expect(heading(2)).toEqual(["Pasta with peas"]);
    expect(screen.getByText("Dinner · For Dana, Theo · 5 servings · Wish of Mia · Planned by Kim Marlowe's Agent")).toBeInTheDocument();
    expect(link("Open the Recipe")).toHaveAttribute("href", "/food/recipe/pasta");
    cleanup();
    show(`/food/plan/${THU}/dinner`);
    expect(screen.getByText("Dinner · For everyone · 1 serving")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the Recipe" })).toBeNull();
  });

  it("follows a Recipe that gets another name, and lives on when that is deleted", () => {
    show(`/food/plan/${WED}/dinner`);
    act(() => recipeElsewhere("soup", { name: "Red soup" }));
    expect(heading(2)).toEqual(["Red soup"]);
    act(() => recipeDeletedElsewhere("soup"));
    expect(heading(2)).toEqual(["Red soup"]);
    expect(screen.queryByRole("link", { name: "Open the Recipe" })).toBeNull();
  });

  it("says so when its Recipe is gone and left no name", () => {
    show(`/food/plan/${WED}/dinner`);
    act(() => recipeElsewhere("soup", null));
    expect(heading(2)).toEqual(["A deleted Recipe"]);
  });

  it("becomes another one, and what it was comes back", async () => {
    show(`/food/plan/${FRI}/dinner`);
    await press("Choose something else");
    expect(heading(3)).toEqual(["Instead of Pasta with peas"]);
    await choose("Waffles");
    expect(week(0)[4]).toBe("Waffles Dana, Kim · For 5");
    expect(statuses()).toEqual(["Dinner on Friday, January 8: Waffles, and not Pasta with peas."]);
    await press("Undo");
    expect(week(0)[4]).toBe("Pasta with peas Dana, Kim · For 5");
  });

  it("leaves the plan in one press, and comes back whole", async () => {
    show(`/food/plan/${FRI}/dinner`);
    await press("Take it off the plan");
    expect(week(0)[4]).toBe("Plan dinner");
    expect(statuses()).toEqual(["Pasta with peas is off the plan: dinner on Friday, January 8."]);
    await press("Undo");
    expect(week(0)[4]).toBe("Pasta with peas Dana, Kim · For 5");
  });

  it("is not changed when somebody else changed it: the page says so", async () => {
    show(`/food/plan/${FRI}/dinner`);
    const go = holdLine();
    await press("Take it off the plan");
    expect(week(0)[4]).toBe("Plan dinner");
    act(() => mealElsewhere("fri", { kind: "words", words: "Curry", recipeId: undefined }));
    expect(week(0)[4]).toBe("Curry Dana, Kim · For 5");
    await go();
    expect(alerts()).toEqual(["Pasta with peas is still on the plan: dinner on Friday, January 8. This Meal changed since, or somebody else wants it too. Look at it again"]);
    expect(planned()).toContain("01-08 dinner Curry");
  });

  it("does not become another one under the finger when somebody else chose meanwhile", async () => {
    show(`/food/plan/${FRI}/dinner`);
    await press("Choose something else");
    act(() => mealElsewhere("fri", { kind: "words", words: "Curry", recipeId: undefined }));
    expect(alerts()).toEqual(["Somebody changed this Meal meanwhile. Look at it, then choose again."]);
    expect(screen.queryByRole("list", { name: "What there is to choose from" })).toBeNull();
    expect(heading(2)).toEqual(["Curry"]);
    // The way on is there, and the keyboard is at what to read.
    expect(screen.getByRole("alert")).toHaveFocus();
    await press("Choose something else");
    await choose("Waffles");
    expect(statuses()).toEqual(["Dinner on Friday, January 8: Waffles, and not Curry."]);
  });

  it("that somebody else planned meanwhile is not taken back with the own press", async () => {
    show(`/food/plan/${THU}/dinner`);
    const go = holdLine();
    await choose("Waffles");
    act(() => planElsewhere((meals) => [...meals, recipeMeal("theirs", THU, "waffles", { plannedBy: "kim" })]));
    await go();
    expect(statuses()).toEqual(["Dinner on Thursday, January 7: Waffles."]);
    expect(has("Undo")).toBe(false);
    expect(planned()).toContain("01-07 dinner waffles");
  });

  it("says when its change takes long", async () => {
    show(`/food/plan/${THU}/dinner`);
    const go = holdLine();
    await choose("Waffles");
    expect(week(0)[3]).toBe("Waffles");
    await act(async () => void (await vi.advanceTimersByTimeAsync(1600)));
    expect(week(0)[3]).toBe("Waffles Not saved yet");
    await follow(/^Waffles/);
    expect(statuses()).toContain("Saving…");
    expect(has("Take it off the plan")).toBe(false);
    await go();
    expect(has("Take it off the plan")).toBe(true);
  });

  it("is what was chosen while that is on its way, and can be changed again after", async () => {
    show(`/food/plan/${FRI}/dinner`);
    let go = holdLine();
    await press("Choose something else");
    await choose("Waffles");
    const isOnItsWay = async (name: string, recipeId: string) => {
      await follow(new RegExp(`^${name}`));
      expect(heading(2)).toEqual([name]);
      expect(link("Open the Recipe")).toHaveAttribute("href", `/food/recipe/${recipeId}`);
      expect(statuses()).toContain("Saving…");
      expect([has("Choose something else"), has("Take it off the plan")]).toEqual([false, false]);
    };
    await isOnItsWay("Waffles", "waffles");
    await go();
    expect(has("Choose something else")).toBe(true);
    // The way back is one more change.
    await press("Take it off the plan");
    go = holdLine();
    await press("Undo");
    await isOnItsWay("Waffles", "waffles");
    await go();
    await press("Choose something else");
    await choose("Lentil soup");
    go = holdLine();
    await press("Undo");
    await isOnItsWay("Waffles", "waffles");
    await go();
    expect(alerts()).toEqual([]);
    expect(planned()).toContain("01-08 dinner waffles");
  });

  it("offers no way back from a change to what it was already, which would undo what somebody else did", async () => {
    kitchen.meals = [meal("curry", THU, "Curry")];
    show(`/food/plan/${THU}/dinner`);
    await press("Choose something else");
    await write("curry");
    await enter();
    expect(statuses()).toEqual(["Dinner on Thursday, January 7 is Curry already."]);
    act(() => mealElsewhere("curry", { words: "Tacos" }));
    expect(has("Undo")).toBe(false);
    await follow(/^Tacos/);
    await press("Who eats");
    await act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Who eats" })));
    expect(statuses()).toEqual(["Who eats Tacos is as it was."]);
    expect(has("Undo")).toBe(false);
  });

  it("offers no change of a day that is over but to use the Meal on another one", async () => {
    show(`/food/plan/${MON}/dinner`);
    expect(screen.getAllByRole("button").map(text)).toEqual(["Sign out", "Move to another day", "Take it off the plan"]);
    await press("Take it off the plan");
    // It cannot be planned there again.
    expect(has("Undo")).toBe(false);
    cleanup();
    show("/food/plan/2027-01-05/dinner");
    expect(screen.getByText("Nothing was planned.")).toBeInTheDocument();
    cleanup();
    show("/food/plan/2027-03-08/dinner");
    expect(screen.getByText("A Meal is planned at most 60 days ahead.")).toBeInTheDocument();
    cleanup();
    show("/food/plan/2027-03-07/dinner");
    expect(field()).toBeInTheDocument();
  });

  it.each(["/food/plan/2027-13-01/dinner", "/food/plan/tomorrow/dinner", "/food/plan/2027-01-07/snack", "/food/plan/2027-01-07"])("is not found at %s", (address) => {
    show(address);
    expect(heading(1)).toEqual(["Page not found"]);
  });
});

describe("moving a Meal", () => {
  const days = () => within(screen.getByRole("list", { name: "Days" })).getAllByRole("button");
  const to = (name: string) => (count(), act(async () => void fireEvent.click(days().find((one) => text(one).startsWith(name))!)));

  it("goes to an empty day in three presses, by buttons that a thumb and a keyboard can use, and back", async () => {
    show();
    await follow(/^Pasta/);
    await press("Move to another day");
    expect(heading(3)).toEqual(["Move Pasta with peas to"]);
    expect(screen.getByRole("heading", { level: 3 })).toHaveFocus();
    expect(days().slice(0, 3).map(text)).toEqual(["Wednesday, January 6, today Swaps with Lentil soup", "Thursday, January 7 Free", "Saturday, January 9 Free"]);
    await to("Thursday");
    expect(presses).toBe(3);
    expect(week(0).slice(3, 5)).toEqual(["Pasta with peas Dana, Kim · For 5", "Plan dinner"]);
    expect(statuses()).toEqual(["Pasta with peas moved to Thursday, January 7."]);
    await press("Undo");
    expect(week(0).slice(3, 5)).toEqual(["Plan dinner", "Pasta with peas Dana, Kim · For 5"]);
  });

  it("swaps with the Meal of a day that has one, and swaps back", async () => {
    show(`/food/plan/${FRI}/dinner`);
    await press("Move to another day");
    await to("Wednesday");
    expect(week(0).slice(2, 5)).toEqual(["Pasta with peas Dana, Kim · For 5", "Plan dinner", "Lentil soup"]);
    expect(statuses()).toEqual(["Pasta with peas moved to Wednesday, January 6, and Lentil soup to Friday, January 8."]);
    await press("Undo");
    expect(week(0).slice(2, 5)).toEqual(["Lentil soup", "Plan dinner", "Pasta with peas Dana, Kim · For 5"]);
  });

  it("does not swap with a Meal that has a change on its way", async () => {
    show(`/food/plan/${WED}/dinner`);
    const go = holdLine();
    await press("Choose something else");
    await choose("Waffles");
    await follow(/^Pasta/);
    await press("Move to another day");
    expect(text(days()[0])).toBe("Wednesday, January 6, today Has Waffles");
    await to("Wednesday");
    expect(calls("move")).toEqual([]);
    await go();
    await to("Wednesday");
    expect(week(0).slice(2, 5)).toEqual(["Pasta with peas Dana, Kim · For 5", "Plan dinner", "Waffles"]);
  });

  it("does not put a Meal over one that came meanwhile", async () => {
    show(`/food/plan/${FRI}/dinner`);
    await press("Move to another day");
    const go = holdLine();
    await to("Thursday");
    act(() => planElsewhere((meals) => [...meals, meal("hers", THU, "Curry", { plannedBy: "kim" })]));
    await go();
    expect(alerts()[0]).toMatch(/^Pasta with peas is still on Friday, January 8\. Somebody planned something else there meanwhile/);
    expect(week(0).slice(3, 5)).toEqual(["Curry", "Pasta with peas Dana, Kim · For 5"]);
  });

  it("offers no day that is too far ahead, and not the day it is on", async () => {
    startKitchen({ meals: [meal("far", "2027-03-05", "Tacos")] });
    show("/food/plan/2027-03-05/dinner");
    await press("Move to another day");
    expect(days().map(text)).toEqual(["Monday, March 1 Free", "Tuesday, March 2 Free", "Wednesday, March 3 Free", "Thursday, March 4 Free", "Saturday, March 6 Free", "Sunday, March 7 Free"]);
  });

  it("takes a Meal that was not cooked to an empty day only, for good", async () => {
    show(`/food/plan/${MON}/dinner`);
    await press("Move to another day");
    expect(text(days()[0])).toBe("Wednesday, January 6, today Has Lentil soup");
    expect(days()[0]).toHaveAttribute("aria-disabled", "true");
    await to("Wednesday");
    expect(calls("move")).toEqual([]);
    await to("Thursday");
    expect(planned()).toContain("01-07 dinner Tacos");
    expect(has("Undo")).toBe(false);
  });

  it("gives the keyboard back to its button when it is cancelled", async () => {
    show(`/food/plan/${FRI}/dinner`);
    await press("Move to another day");
    await press("Cancel");
    expect(button("Move to another day")).toHaveFocus();
  });
});

describe("who eats", () => {
  const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
  const tick = (name: string) => act(async () => void fireEvent.click(box(name)));
  const servings = () => screen.getByRole("spinbutton", { name: "For how many, with guests (optional)" }) as HTMLInputElement;
  const save = () => act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Who eats" })));

  it("is everyone unless some are away, with guests in a number", async () => {
    show(`/food/plan/${WED}/dinner`);
    await press("Who eats");
    expect(screen.getAllByRole("checkbox").map((one) => (one as HTMLInputElement).checked)).toEqual([true, true, true, true]);
    await tick("Theo Marlowe");
    fireEvent.change(servings(), { target: { value: "6" } });
    await save();
    expect(week(0)[2]).toBe("Lentil soup Dana, Kim, Mia · For 6");
    expect(calls("change")).toEqual([{ mealId: "wed", version: 1, who: { eaters: ["dana", "kim", "mia"], servings: 6 } }]);
    await press("Undo");
    expect(week(0)[2]).toBe("Lentil soup");
  });

  it("is everyone again once all of them are there", async () => {
    show(`/food/plan/${FRI}/dinner`);
    await press("Who eats");
    expect(box("Theo Marlowe").checked).toBe(false);
    await tick("Theo Marlowe");
    await tick("Mia Marlowe");
    fireEvent.change(servings(), { target: { value: "" } });
    await save();
    expect(calls("change")).toEqual([{ mealId: "fri", version: 1, who: {} }]);
    expect(week(0)[4]).toBe("Pasta with peas");
  });

  it("is asked again when somebody changed the Meal meanwhile, and writes over nothing", async () => {
    show(`/food/plan/${WED}/dinner`);
    await press("Who eats");
    await tick("Theo Marlowe");
    act(() => mealElsewhere("wed", { servings: 7 }));
    expect(screen.queryByRole("form", { name: "Who eats" })).toBeNull();
    expect(alerts()).toEqual(["Somebody changed this Meal meanwhile. Look at it, then choose again."]);
    expect(screen.getByText(/7 servings/)).toBeInTheDocument();
    await press("Who eats");
    expect(alerts()).toEqual([]);
    expect(servings().value).toBe("7");
    await tick("Theo Marlowe");
    await save();
    expect(week(0)[2]).toBe("Lentil soup Dana, Kim, Mia · For 7");
  });

  it("keeps what is chosen while the names of the Family do not load, and never becomes everyone", async () => {
    show(`/food/plan/${FRI}/dinner`);
    const family = shop.answers["members:list"];
    const turn = (answer: unknown) => {
      shop.answers["members:list"] = answer;
      refresh();
    };
    await press("Who eats");
    await tick("Mia Marlowe");
    fireEvent.change(servings(), { target: { value: "6" } });
    const ticked = () => screen.getAllByRole("checkbox").map((one) => (one as HTMLInputElement).checked);
    const was = ticked();
    expect(was).toContain(false);
    for (const answer of [new Error("Server Error"), "loading"]) {
      turn(answer);
      expect(servings().value).toBe("6");
      expect(alerts()).toEqual(answer === "loading" ? [] : ["The names of the Family could not load. Nothing is saved without them. What you wrote is still here. Try again in a moment."]);
      expect(button("Save")).toHaveAttribute("aria-disabled", "true");
      await save();
      expect(calls("change")).toEqual([]);
    }
    turn(family);
    expect(ticked()).toEqual(was);
    expect(alerts()).toEqual([]);
    await save();
    expect(calls("change")).toEqual([{ mealId: "fri", version: 1, who: { eaters: expect.any(Array), servings: 6 } }]);
  });

  it("is at least one, and at most what a kitchen can do", async () => {
    show(`/food/plan/${FRI}/dinner`);
    await press("Who eats");
    await tick("Dana Marlowe");
    await tick("Kim Marlowe");
    await save();
    expect(alerts()).toEqual(["Choose who eats, or take the Meal off the plan."]);
    await tick("Kim Marlowe");
    expect(alerts()).toEqual([]);
    fireEvent.change(servings(), { target: { value: "100" } });
    await save();
    expect(alerts()).toEqual(["A Meal is for 1 to 99"]);
    expect(calls("change")).toEqual([]);
  });
});

describe("the Wishes", () => {
  const wishField = () => screen.getByRole("textbox", { name: "A Meal that you wish for" }) as HTMLInputElement;
  const wishFor = async (words: string) => {
    fireEvent.change(wishField(), { target: { value: words } });
    await act(async () => void fireEvent.submit(wishField().form!));
  };
  const wishes = () => within(screen.getByRole("list", { name: "Wishes" })).getAllByRole("listitem").map(text);

  it("come from anyone in their own words, and go again", async () => {
    shop.level = "act";
    show("/food/plan", theo);
    await wishFor("  ");
    expect(calls("wish")).toEqual([]);
    await wishFor(" Sushi ");
    expect(wishes()).toEqual(["Sushi Your WishTake back"]);
    expect(statuses()).toEqual(["“Sushi” is among the Wishes now."]);
    expect(wishField()).toHaveValue("");
    await wishFor("sushi");
    expect(statuses()).toEqual(["“sushi” is among your Wishes already."]);
    await press("Take back the Wish for Sushi");
    expect(screen.queryByRole("list", { name: "Wishes" })).toBeNull();
    await press("Undo");
    expect(wishes()).toHaveLength(1);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("are still in the field when they are too long or are not saved, unless the next one is there", async () => {
    show("/food/plan", theo);
    const long = "s".repeat(MAX_MEAL_WORDS + 1);
    await wishFor(long);
    expect(wishField()).toHaveValue(long);
    expect(alerts()).toEqual([`A Meal is at most ${MAX_MEAL_WORDS} characters`]);
    expect(calls("wish")).toEqual([]);
    shop.failure = new ConvexError("A Member has at most 20 Wishes. Take one back first");
    await wishFor("Sushi");
    expect(wishField()).toHaveValue("Sushi");
    expect(alerts()).toEqual(["Your Wish for “Sushi” is not saved. A Member has at most 20 Wishes. Take one back first"]);
    const go = holdLine();
    shop.failure = new ConvexError("No");
    await act(async () => void fireEvent.submit(wishField().form!));
    expect(wishField()).toHaveValue("");
    fireEvent.change(wishField(), { target: { value: "Rice" } });
    await go();
    expect(wishField()).toHaveValue("Rice");
  });

  it("are there again when their Meal goes from the plan", async () => {
    kitchen.wishes = [{ _id: "w1", memberId: "theo", kind: "words", words: "waffles" }];
    show(`/food/plan/${THU}/dinner`);
    await choose("waffles");
    expect(week(0)[3]).toBe("Waffles");
    expect(screen.queryByRole("list", { name: "Wishes" })).toBeNull();
    await press("Undo");
    expect(wishes()).toEqual(["Waffles Wish of TheoDelete"]);
  });

  it("are above the weeks for a Child and under them for a Parent, who may delete one after a question", async () => {
    kitchen.wishes = [{ _id: "w1", memberId: "theo", kind: "words", words: "Sushi" }, { _id: "w2", memberId: "mia", kind: "words", words: "Pizza" }];
    show("/food/plan", theo);
    expect(heading(2)[0]).toBe("Wishes");
    // Only a Parent deletes the Wish of somebody else.
    expect(wishes()).toEqual(["Sushi Your WishTake back", "Pizza Wish of Mia"]);
    cleanup();
    kitchen.wishes = kitchen.wishes.slice(0, 1);
    show();
    expect(heading(2).at(-1)).toBe("Wishes");
    expect(wishes()).toEqual(["Sushi Wish of TheoDelete"]);
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await press("Delete the Wish for Sushi");
    expect(window.confirm).toHaveBeenLastCalledWith("Delete the Wish of Theo for “Sushi”?");
    expect(wishes()).toHaveLength(1);
    await press("Delete the Wish for Sushi");
    expect(kitchen.wishes).toEqual([]);
    // Nobody can wish in the name of somebody else.
    expect(has("Undo")).toBe(false);
  });

  it("come from the page of a Recipe in one press", async () => {
    shop.level = "act";
    show("/food/recipe/waffles", theo);
    await press("Wish for this");
    expect(kitchen.wishes).toMatchObject([{ memberId: "theo", recipeId: "waffles" }]);
    expect(statuses()).toContain("“Waffles” is among the Wishes now.");
    await follow(/Back to.*Recipes/);
    await follow("Meal Plan");
    expect(statuses()).toEqual([]);
    expect(wishes()).toEqual(["Waffles Your WishTake back"]);
    cleanup();
    shop.level = "see";
    show("/food/recipe/waffles", theo);
    expect(has("Wish for this")).toBe(false);
  });
});

describe("a Child", () => {
  it("asks for a Meal, a change and a move, and a Parent says yes", async () => {
    shop.level = "act";
    show("/food/plan", theo);
    expect(screen.queryByRole("link", { name: "Plan the week" })).toBeNull();
    await follow("Ask for a dinner on Thursday, January 7");
    expect(screen.getByText("A Parent looks at it first.")).toBeInTheDocument();
    await choose("Waffles");
    expect(week(0)[3]).toBe("Ask for a dinner");
    expect(statuses()).toEqual(["“Waffles” for dinner on Thursday, January 7 waits for a Parent's yes, as a Proposal."]);
    expect(has("Undo")).toBe(false);
    await follow(/^Pasta/);
    await press("Ask a Parent to take it off the plan");
    expect(statuses()).toEqual(["To take Pasta with peas off the plan waits for a Parent's yes, as a Proposal."]);
    await follow(/^Pasta/);
    await press("Move to another day");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Thursday, January 7/ })));
    expect(statuses()).toEqual(["The move of Pasta with peas to Thursday, January 7 waits for a Parent's yes, as a Proposal."]);
    await follow(/^Pasta/);
    await press("Who eats");
    await act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Who eats" })));
    expect(statuses()).toEqual(["Who eats Pasta with peas waits for a Parent's yes, as a Proposal."]);
    await follow(/^Pasta/);
    await press("Choose something else");
    await choose("Waffles");
    expect(statuses()).toEqual(["“Waffles” for dinner on Friday, January 8 waits for a Parent's yes, as a Proposal."]);
    expect(planned()).toEqual(["01-04 dinner Tacos", "01-06 dinner soup", "01-08 dinner pasta"]);
  });
});

describe("what is not saved", () => {
  it("waits for whoever comes back to it, and a sign-out asks first", async () => {
    const router = show("/food/plan/week");
    await write("Tacos");
    expect(leaves()).toBe(false);
    await follow(/Back to.*Meal Plan/);
    await press("Sign out");
    expect(screen.getByText(/What you wrote about a Meal is not saved/)).toBeInTheDocument();
    await press("Go back to it");
    expect(where(router)).toBe("/food/plan/week");
    expect(field()).toHaveValue("Tacos");
    await write("");
    expect(leaves()).toBe(true);
  });

  it.each([
    ["words", () => write("Tacos")],
    ["a change on its way", () => (holdLine(true), choose("Waffles"))],
  ])("is let go by whoever signs out all the same: %s", async (_, start) => {
    show("/food/plan/week");
    await start();
    await press("Sign out");
    await press("Sign out and lose it");
    expect(signOut).toHaveBeenCalled();
    shop.signedIn = false;
    refresh();
    // Nobody is told a second time that it is lost.
    expect(alerts()).toEqual([]);
  });

  it("says so of a change that is on its way", async () => {
    show(`/food/plan/${THU}/dinner`);
    const go = holdLine(true);
    await choose("Waffles");
    await press("Sign out");
    expect(screen.getByText(/A change of the Meal Plan or of a Wish is not saved/)).toBeInTheDocument();
    await press("Go back to it");
    await go();
    expect(planned()).toContain("01-07 dinner waffles");
  });

  it("leaves no name of a Meal in the address, the title or the storage", async () => {
    const router = show("/food/plan/week");
    await write("Secret stew");
    await enter();
    await follow(/Back to.*Meal Plan/);
    expect(leftBehind(router.state, document.title, { ...localStorage }, { ...sessionStorage }, window.history.state)).not.toContain("stew");
  });

  it("says what came of a change until the Member goes on elsewhere", async () => {
    show(`/food/plan/${THU}/dinner`);
    shop.failure = new ConvexError("That day is over");
    await choose("Waffles");
    expect(alerts()).toHaveLength(1);
    await follow("Recipes");
    await follow("Meal Plan");
    expect(alerts()).toEqual([]);
    cleanup();
    const router = show("/food/plan/week");
    await choose("Lentil soup");
    await act(() => router.navigate("/"));
    await act(() => router.navigate("/food/plan"));
    expect(statuses()).toEqual([]);
  });

  it("says nothing old on the page of another day, or where the week is planned", async () => {
    show(`/food/plan/${THU}/dinner`);
    await choose("Waffles");
    expect(statuses()).toEqual(["Dinner on Thursday, January 7: Waffles."]);
    await follow("Plan the week");
    expect([statuses(), has("Undo")]).toEqual([[], false]);
    // What is done there is told on the plan.
    await press("Leftovers");
    await follow(/Back to.*Meal Plan/);
    expect(statuses()[0]).toMatch(/: Leftovers\.$/);
    await follow(/^Waffles/);
    expect([statuses(), has("Undo")]).toEqual([[], false]);
  });

  it("tells whoever left before the answer came", async () => {
    show(`/food/plan/${THU}/dinner`);
    const go = holdLine();
    await choose("Waffles");
    shop.failure = new ConvexError("That day is over");
    await follow("Recipes");
    await go();
    await follow("Shopping List");
    await follow("Meal Plan");
    expect(alerts()).toEqual(["“Waffles” is not planned for dinner on Thursday, January 7. That day is over"]);
  });
});

describe("Home", () => {
  const line = () => screen.queryByRole("link", { name: /^(Tonight|Tomorrow):/ });
  it.each([
    ["in the afternoon", at(WED, "15:00"), "Tonight: Lentil soup", WED],
    ["just before nine", at(WED, "20:59"), "Tonight: Lentil soup", WED],
    ["at nine", at(WED, "21:00"), "Tomorrow: nothing planned yet", THU],
    ["after midnight", at(FRI, "00:30"), "Tonight: Pasta with peas", FRI],
  ])("has one line, %s", (_, now, words, date) => {
    vi.setSystemTime(now);
    show("/");
    expect(text(line()).replace(" ›", "").replace("›", "")).toBe(words);
    expect(line()).toHaveAttribute("href", `/food/plan/${date}/dinner`);
  });

  it("says nothing for a Family without a plan, without Access, while it loads and when it fails", () => {
    // One that was planned long ago does not count.
    for (const [date, isUsed] of [["2026-12-23", true], ["2026-12-22", false]] as const) {
      kitchen.meals = [meal("old", date, "Tacos")];
      show("/");
      expect(line() !== null).toBe(isUsed);
      cleanup();
    }
    kitchen.meals = [];
    show("/");
    expect(line()).toBeNull();
    expect(logged).not.toHaveBeenCalled();
    cleanup();
    for (const set of [() => void (shop.level = "off"), () => void (shop.answers["meals:dinner"] = "loading"), () => void (shop.answers["meals:dinner"] = new Error("Could not find public function"))]) {
      set();
      show("/", theo);
      expect(line()).toBeNull();
      expect(heading(1)).toEqual(["Hi, Theo"]);
      cleanup();
    }
  });

  it("is one press from the Shopping List, as before", async () => {
    const router = show("/");
    refresh();
    await follow(/^Food/);
    expect(where(router)).toBe("/food/shopping");
  });
});
