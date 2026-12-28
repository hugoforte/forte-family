// From the Meal Plan to the Shopping List, through the whole app, by the clock of New
// York. How amounts are added up is tested in src/lib/amounts.test.ts, and what a press
// does in the backend in convex/mealsToList.test.ts: here, what a person sees and presses.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_OPEN_ITEMS } from "../../convex/lib/shoppingRules";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { day, kitchen, meal, mealElsewhere, planElsewhere, recipeMeal, startKitchen, type StoredMark } from "../test/mealBackend";
import { edited, elsewhere, holdLine, item, recipe, recipeElsewhere, refresh, shop } from "../test/shoppingBackend";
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
const [WED, THU, FRI, SAT] = ["2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09"];
const NEXT_TUE = "2027-01-12";
const NEXT_THU = "2027-01-14";
const PATH = "/food/plan/list";

// The Family has four Members.
const soup = recipe("soup", "Lentil soup", { servings: "4", ingredients: "2 onions\n200 g red lentils\n1/2 cup milk\nsalt" });
const pasta = recipe("pasta", "Pasta with peas", { servings: "2", ingredients: "1 onion, chopped\n250 g peas\n4 tbsp milk\nsalt" });
const waffles = recipe("waffles", "Waffles", { servings: "12 waffles", ingredients: "3 eggs\n1 cup milk\nsalt" });
const RECIPES = [soup, pasta, waffles, recipe("toast", "Toast")];

const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const link = (name: string | RegExp) => screen.getByRole("link", { name });
const hasLink = (name: string | RegExp) => screen.queryByRole("link", { name }) !== null;
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const follow = (name: string | RegExp) => act(async () => void fireEvent.click(link(name)));
const tick = (name: string) => act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: `At home: ${name}` })));
const send = () => act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Put the Ingredients on the Shopping List" })));
const things = () =>
  within(screen.getByRole("list", { name: "Ingredients" }))
    .getAllByRole("listitem")
    .map((row) => `${row.querySelector("[role=checkbox]") ? (row.querySelector("[aria-checked=true]") ? "✓ " : "") : "– "}${[...row.querySelector(".item-text")!.children].map(text).join(": ")}`);
const meals = () => within(screen.getByRole("list", { name: "The Meals" })).getAllByRole("listitem").map((row) => [...row.children].map(text).join(" | "));
const choices = () => within(screen.getByRole("list", { name: "Which Meals" })).getAllByRole("checkbox").map((box) => `${(box as HTMLInputElement).checked ? "✓ " : ""}${text(box.closest("label"))}`);
const choose = (name: RegExp) => act(async () => void fireEvent.click(within(screen.getByRole("list", { name: "Which Meals" })).getByRole("checkbox", { name })));
const heading = () => text(screen.getByRole("heading", { level: 2 }));
const page = () => text(screen.getByRole("main"));
const statuses = () => screen.queryAllByRole("status").map(text).filter(Boolean);
const alerts = () => screen.queryAllByRole("alert").map(text);
const calls = (name: string) => shop.calls.filter(([called]) => called === `shopping:${name}`).map(([, args]) => args as { items: { name: string; amount?: string }[]; meals?: { mealId: string; listedAt?: number }[] });
const onIt = () => shop.items.filter(({ status }) => status === "open").map(({ name, amount }) => (amount ? `${name}: ${amount}` : name)).sort();
const listed = () => Object.keys(kitchen.marks).sort();
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

function show(address = PATH, viewer = dana) {
  shop.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  return router;
}
const where = (router: ReturnType<typeof show>) => router.state.location.pathname;

const WEEK = [recipeMeal("wed", WED, "soup"), meal("thu", THU, "Tacos"), recipeMeal("fri", FRI, "pasta")];
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  signOut.mockReset();
  startKitchen({ recipes: RECIPES, meals: WEEK });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what the Meals need", () => {
  it("is one press away from the Meal Plan, added up, and nothing goes on the list by itself", async () => {
    show("/food/plan");
    await follow("Add what we need to the list");
    expect(link(/Back to.*Meal Plan/)).toHaveAttribute("href", "/food/plan");
    expect(heading()).toBe("For these 2 Meals");
    expect(meals()).toEqual(["Today: Lentil soup | As in the Recipe for 4", "Fri: Pasta with peas | For 4: 2 times the Recipe for 2"]);
    expect(things()).toEqual(["onions: 4 · Without “chopped”", "red lentils: 200 g", "milk: 1 cup", "salt", "peas: 500 g"]);
    expect(page()).toContain("Without a Recipe, so put on the list yourself what these need: Thu: Tacos.");
    expect(shop.calls).toEqual([]);
    expect(listed()).toEqual([]);
  });

  it("goes on the list at once, but for what is at home, and the Meals are done with", async () => {
    show();
    await tick("salt");
    expect(things()[3]).toBe("✓ salt: At home");
    await press("Put 4 Items on the list");
    expect(calls("bringIn").map(({ items }) => items)).toEqual([
      [
        { name: "onions", amount: "4" },
        { name: "red lentils", amount: "200 g" },
        { name: "milk", amount: "1 cup" },
        { name: "peas", amount: "500 g" },
      ],
    ]);
    expect(onIt()).toEqual(["milk: 1 cup", "onions: 4", "peas: 500 g", "red lentils: 200 g"]);
    expect(listed()).toEqual(["fri", "wed"]);
    expect(statuses()).toContain("These 2 Meals are done. 4 Items came on the list.");
    expect(heading()).toBe("No Meal is chosen");
    expect(page()).toContain("On the list already: Today: Lentil soup, Fri: Pasta with peas.");
    expect(screen.queryByRole("form", { name: "Put the Ingredients on the Shopping List" })).toBeNull();
    expect(link("Go to the Shopping List")).toHaveAttribute("href", "/food/shopping");
  });

  it("shows which Meal wants what once somebody asks, with what its Recipe says", async () => {
    show();
    expect(things()[0]).not.toContain("Today");
    await press("Show which Meal wants what");
    expect(things()).toEqual([
      "onions: 4 · Without “chopped”Today: Lentil soup: 2 · Fri: Pasta with peas: 2 (1 in the Recipe)",
      "red lentils: 200 gToday: Lentil soup: 200 g",
      "milk: 1 cupToday: Lentil soup: 1/2 cup · Fri: Pasta with peas: 8 tbsp (4 tbsp in the Recipe)",
      "salt: Today: Lentil soup · Fri: Pasta with peas",
      "peas: 500 gFri: Pasta with peas: 500 g (250 g in the Recipe)",
    ]);
    expect(screen.getByRole("checkbox", { name: "At home: salt" })).toHaveAccessibleDescription("Today: Lentil soup · Fri: Pasta with peas");
    await press("Hide which Meal wants what");
    expect(things()[3]).toBe("salt");
  });

  it("names a Meal once that wants a thing in two places", async () => {
    startKitchen({ recipes: [recipe("tart", "Tart", { servings: "4", ingredients: "1 onion\n2 onions, sliced" })], meals: [recipeMeal("thu", THU, "tart")] });
    show();
    await press("Show which Meal wants what");
    expect(things()).toEqual(["onions: 3 · Without “sliced”Thu: Tart: 3"]);
  });

  it("says the same thing of five Meals once", () => {
    const days = ["2027-01-07", "2027-01-08", "2027-01-09", "2027-01-10", "2027-01-11"];
    startKitchen({ recipes: RECIPES, meals: days.map((day, i) => recipeMeal(`m${i}`, day, "soup")) });
    show();
    expect(heading()).toBe("For these 5 Meals");
    expect(things()).toEqual(["onions: 10", "red lentils: 1 kg", "milk: 2 1/2 cups", "salt"]);
  });

  it("says for how many it is, up and down, and where the Recipe does not say so", () => {
    startKitchen({
      recipes: [soup, recipe("stew", "Stew", { servings: "4 to 6", ingredients: "3 carrots" }), waffles, pasta],
      meals: [
        recipeMeal("a", THU, "soup", { eaters: ["dana", "kim"] }),
        recipeMeal("b", FRI, "stew", { servings: 10 }),
        recipeMeal("c", SAT, "waffles", { slot: "breakfast" }),
        recipeMeal("d", SAT, "stew"),
        recipeMeal("e", "2027-01-10", "pasta", { servings: 7 }),
      ],
    });
    show();
    expect(meals()).toEqual([
      "Thu: Lentil soup | For 2: 1/2 of the Recipe for 4",
      "Fri: Stew | For 10: 2 1/2 times the Recipe for 4 to 6",
      "Sat breakfast: Waffles | As in the Recipe, which does not say for how many. Look whether that is enough for 4.",
      "Sat: Stew | As in the Recipe for 4 to 6",
      "Sun: Pasta with peas | For 7: 3 1/2 times the Recipe for 2",
    ]);
    // 1 and 3.5 onions, 7.5 and 3 carrots: nobody buys half of one.
    expect(things().filter((one) => /^(onions|carrots|eggs)/.test(one))).toEqual(["onions: 5 · Without “chopped”", "carrots: 11", "eggs: 3"]);
  });

  it("stands side by side where it cannot be added up", () => {
    startKitchen({ recipes: [recipe("a", "Chili", { servings: "4", ingredients: "1 can tomatoes\n2 cups rice" }), recipe("b", "Curry", { servings: "4", ingredients: "200 g tomatoes\n300 g rice" })], meals: [recipeMeal("a", THU, "a"), recipeMeal("b", FRI, "b")] });
    show();
    expect(things()).toEqual(["tomatoes: 1 can + 200 g", "rice: 2 cups + 300 g"]);
  });
});

describe("which Meals", () => {
  const MORE = [...WEEK, recipeMeal("tue", NEXT_TUE, "waffles"), recipeMeal("late", NEXT_THU, "soup"), recipeMeal("dry", SAT, "toast")];

  it("are those of the next seven days, and the others are said", async () => {
    startKitchen({ recipes: RECIPES, meals: MORE });
    show();
    expect(heading()).toBe("For these 3 Meals");
    expect(page()).toContain("Later, and not in this: Thu 14: Lentil soup.");
    expect(page()).toContain("The Recipe has no Ingredients yet: Sat: Toast.");
    await press("Choose the Meals");
    expect(choices()).toEqual(["✓ Today: Lentil soup", "✓ Fri: Pasta with peas", "✓ Tue: Waffles", "Thu 14: Lentil soup"]);
    await choose(/^Thu 14/);
    await choose(/^Fri/);
    expect(things()[0]).toBe("onions: 4");
    await press("Done choosing");
    expect(heading()).toBe("For these 3 Meals");
    expect(page()).toContain("Not in this: Fri: Pasta with peas.");
    await tick("onions");
    await send();
    expect(listed()).toEqual(["late", "tue", "wed"]);
    expect(calls("bringIn")[0].meals).toEqual(["wed", "tue", "late"].map((mealId) => ({ mealId, print: expect.any(String) })));
  });

  it("stay chosen, as what is at home does, for whoever looks at a Recipe meanwhile", async () => {
    const router = show();
    await press("Choose the Meals");
    await choose(/^Fri/);
    await tick("salt");
    await act(async () => void (await router.navigate("/food/recipe/soup")));
    await act(async () => void (await router.navigate(PATH)));
    expect(heading()).toBe("For this Meal");
    expect(things().at(-1)).toBe("✓ salt: At home");
  });

  it("can all be left out, and then there is nothing to send", async () => {
    show();
    await press("Choose the Meals");
    await choose(/^Fri/);
    await choose(/^Today/);
    expect(heading()).toBe("No Meal is chosen");
    expect(has(/on the list$/)).toBe(false);
  });

  it("are not those that are over", () => {
    startKitchen({ recipes: RECIPES, meals: [recipeMeal("b", WED, "waffles", { slot: "breakfast" }), recipeMeal("l", WED, "pasta", { slot: "lunch" }), recipeMeal("d", WED, "soup")] });
    show();
    expect(meals()).toEqual(["Today: Lentil soup | As in the Recipe for 4"]);
    expect(page()).not.toContain("Waffles");
    cleanup();
    vi.setSystemTime(at(WED, "21:00"));
    show();
    expect(page()).toContain("No Meal is planned that needs anything.");
    expect(link("Go to the Meal Plan")).toHaveAttribute("href", "/food/plan");
    cleanup();
    show("/food/plan");
    expect(hasLink("Add what we need to the list")).toBe(false);
  });
});

describe("what is on the list already", () => {
  it("is said where the amount is not added, and gets one where it has none", async () => {
    startKitchen({ recipes: RECIPES, meals: WEEK, items: [item("milk", "Milk", { amount: "1 l" }), item("onions", "Onions"), item("peas", "Peas", { amount: "500 g" }), item("salt", "Salt")] });
    show();
    expect(things()).toEqual([
      "Onions: 4 · On the list already, gets this amount · Without “chopped”",
      "red lentils: 200 g",
      "– Milk: 1 cup · On the list already: 1 l. This amount is not added",
      "– Salt: On the list already",
      // As much as these Meals need can be there for something else.
      "– Peas: 500 g · On the list already: 500 g. This amount is not added",
    ]);
    await press("Put 1 Item on the list");
    expect(onIt()).toEqual(["Milk: 1 l", "Onions: 4", "Peas: 500 g", "Salt", "red lentils: 200 g"]);
    expect(statuses()).toContain("These 2 Meals are done. 1 Item came on the list. 1 that was there got its amount. Not added to what the list has already: Milk (1 l there, 1 cup here), Peas (500 g there, 500 g here). Change it there if that is too little.");
  });

  it("is said by a Meal that goes there again for more people, and brings nothing", async () => {
    startKitchen({ recipes: [recipe("rice", "Rice", { servings: "4", ingredients: "2 cups rice" })], meals: [recipeMeal("thu", THU, "rice")] });
    show();
    await send();
    await act(async () => mealElsewhere("thu", { servings: 8 }));
    await press("Choose the Meals");
    await choose(/^Tomorrow|^Thu/);
    await press("Nothing to add: this Meal is done");
    expect(onIt()).toEqual(["rice: 2 cups"]);
    expect(statuses()).toContain("That Meal is done. No Item came on the list. Not added to what the list has already: rice (2 cups there, 4 cups here). Change it there if that is too little.");
  });

  it("says what a Meal planned later needs of the same thing", async () => {
    show();
    await send();
    await act(async () => planElsewhere((all) => [...all, recipeMeal("sat", SAT, "soup")]));
    expect(meals()).toEqual(["Sat: Lentil soup | As in the Recipe for 4"]);
    expect(things()[0]).toBe("– onions: 2 · On the list already: 4. This amount is not added");
  });
});

describe("a Meal that is on the list", () => {
  const LISTED = { recipeId: "soup", at: 7, print: `1 of ${soup.ingredients}` };

  it("is left out the next time, and can go there again when somebody chooses it", async () => {
    kitchen.marks = { wed: LISTED };
    show();
    expect(meals()).toEqual(["Fri: Pasta with peas | For 4: 2 times the Recipe for 2"]);
    expect(page()).toContain("On the list already: Today: Lentil soup.");
    await press("Choose the Meals");
    expect(choices()).toEqual(["Today: Lentil soup · on the list already", "✓ Fri: Pasta with peas"]);
    await choose(/^Today/);
    await send();
    expect(calls("bringIn")[0].meals).toMatchObject([{ mealId: "wed", listedAt: 7 }, { mealId: "fri" }]);
    // What was chosen before the press counts for that press alone.
    expect(choices()).toEqual(["Today: Lentil soup · on the list already", "Fri: Pasta with peas · on the list already"]);
  });

  it("says that it changed since, whether its Recipe did or who eats", async () => {
    kitchen.marks = { wed: LISTED };
    show();
    await act(async () => mealElsewhere("wed", { servings: 8 }));
    expect(page()).toContain("Changed since they went on the list, and not in this: Today: Lentil soup.");
    await act(async () => mealElsewhere("wed", { servings: undefined }));
    expect(page()).not.toContain("Changed since");
    recipeElsewhere("soup", { ingredients: "3 onions" });
    expect(page()).toContain("Changed since they went on the list, and not in this: Today: Lentil soup.");
    await press("Choose the Meals");
    expect(choices()[0]).toBe("Today: Lentil soup · changed since it went on the list");
    // With another Recipe it is another Meal.
    await act(async () => mealElsewhere("wed", { recipeId: "waffles" }));
    expect(choices()[0]).toBe("✓ Today: Waffles");
  });

  it("is said on its page and by a change of it, and an undo brings that back", async () => {
    kitchen.marks = { wed: LISTED };
    show(`/food/plan/${WED}/dinner`);
    expect(page()).toContain("It was put on the Shopping List");
    await press("Take it off the plan");
    // Whether it is there still, or somebody bought it by now, is not for this page to say.
    expect(statuses().join()).toContain("Lentil soup is off the plan: dinner on Wednesday, January 6. This changes nothing on the Shopping List: look whether that still fits.");
    await press("Undo");
    expect(kitchen.meals.some(({ recipeId, _id }) => recipeId === "soup" && kitchen.marks[_id]?.at === 7)).toBe(true);
    cleanup();
    show(`/food/plan/${FRI}/dinner`);
    expect(page()).not.toContain("on the Shopping List");
  });

  it("says nothing of the list once it is over, or while other food is on its way", async () => {
    kitchen.marks = { wed: LISTED };
    const router = show(`/food/plan/${WED}/dinner`);
    const answer = holdLine();
    await press("Choose something else");
    await press(/^Leftovers/);
    await act(async () => void (await router.navigate(`/food/plan/${WED}/dinner`)));
    expect(heading()).toBe("Leftovers");
    expect(page()).not.toContain("It was put on the Shopping List");
    await answer();
    cleanup();
    startKitchen({ recipes: RECIPES, meals: WEEK });
    kitchen.marks = { wed: LISTED };
    vi.setSystemTime(at(THU, "08:00"));
    show(`/food/plan/${WED}/dinner`);
    expect(heading()).toBe("Lentil soup");
    expect(page()).not.toContain("It was put on the Shopping List");
  });

  it("says that the list stays as it is when it becomes another one, or feeds more", async () => {
    kitchen.marks = { wed: LISTED };
    show(`/food/plan/${WED}/dinner`);
    await press("Who eats");
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "8" } });
    await act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Who eats" })));
    expect(statuses()).toEqual(["Who eats Lentil soup is saved. This changes nothing on the Shopping List: look whether that still fits."]);
    cleanup();
    show(`/food/plan/${WED}/dinner`);
    await press("Choose something else");
    await press(/^Leftovers/);
    expect(statuses()).toEqual(["Dinner on Wednesday, January 6: Leftovers, and not Lentil soup. This changes nothing on the Shopping List: look whether that still fits."]);
  });
});

describe("one press", () => {
  it("is taken back whole, with its Meals, but for what somebody did since", async () => {
    show();
    await tick("salt");
    await send();
    const [onions, lentils] = ["onions", "red lentils"].map((name) => shop.items.find((one) => one.name === name)!);
    edited(onions._id, { version: 2, amount: "5" });
    edited(lentils._id, { version: 2, status: "got" });
    await press("Take that back");
    expect(onIt()).toEqual(["onions: 5"]);
    expect(listed()).toEqual([]);
    expect(statuses()).toContain("2 Items of these Meals are off the Shopping List again. Somebody got, changed or took off the other 2 since, or needs them for other Meals.");
    // It is as before, with what is at home.
    expect(heading()).toBe("For these 2 Meals");
    expect(things().find((one) => one.includes("salt"))).toBe("✓ salt: At home");
    expect(has("Take that back")).toBe(false);
  });

  it("says so of one Meal too", async () => {
    startKitchen({ recipes: [recipe("rice", "Rice", { ingredients: "rice" })], meals: [recipeMeal("thu", THU, "rice")] });
    show();
    await press("Put 1 Item on the list");
    expect(statuses()).toContain("That Meal is done. 1 Item came on the list.");
    await press("Take that back");
    expect(statuses()).toContain("1 Item of that Meal is off the Shopping List again.");
  });

  it("adds nothing twice, however often somebody presses", async () => {
    show();
    const answer = holdLine();
    await send();
    await send();
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    // Too late for a tick, and for another Meal.
    await tick("salt");
    await press("Choose the Meals");
    await choose(/^Fri/);
    expect(choices()[1]).toBe("✓ Fri: Pasta with peas");
    await answer();
    expect(calls("bringIn")).toHaveLength(1);
    expect(onIt()).toContain("salt");
    expect(listed()).toEqual(["fri", "wed"]);
  });

  it("is refused as a whole when somebody else put a Meal there, or changed one, first", async () => {
    show();
    const answer = holdLine();
    await send();
    await act(async () => mealElsewhere("fri", { servings: 6 }));
    await answer();
    expect(alerts()).toEqual(["The Ingredients are not on the Shopping List. A Meal changed just now, or somebody else put it on the list. Look at it again, then press once more"]);
    expect([onIt(), listed()]).toEqual([[], []]);
    expect(meals()[1]).toBe("Fri: Pasta with peas | For 6: 3 times the Recipe for 2");
    await send();
    expect(alerts()).toEqual([]);
    expect(listed()).toEqual(["fri", "wed"]);
  });

  it("takes in a Meal that somebody plans while the page is open", async () => {
    show();
    await act(async () => planElsewhere((all) => [...all, recipeMeal("sat", SAT, "soup")]));
    expect(heading()).toBe("For these 3 Meals");
    expect(things()[0]).toMatch(/^onions: 6/);
  });

  it("asks again for what is at home once more of it is needed, and only then", async () => {
    show();
    for (const name of ["onions", "red lentils", "salt"]) await tick(name);
    await act(async () => planElsewhere((all) => [...all, recipeMeal("sat", SAT, "pasta")]));
    // Two onions more. The lentils are for today, and nobody counts salt.
    expect(things()).toEqual(["onions: 6 · More than when you ticked it · Without “chopped”", "✓ red lentils: 200 g · At home", "milk: 1 1/2 cups", "✓ salt: At home", "peas: 1 kg"]);
    // What is enough for more is enough for less.
    await press("Choose the Meals");
    await choose(/^Sat/);
    expect(things()[0]).toBe("✓ onions: 4 · At home · Without “chopped”");
    await choose(/^Fri/);
    expect(things()[0]).toBe("✓ onions: 2 · At home");
    await choose(/^Fri/);
    await choose(/^Sat/);
    await tick("onions");
    expect(things()[0]).toBe("✓ onions: 6 · At home · Without “chopped”");
    await tick("onions");
    expect(things()[0]).toBe("onions: 6 · Without “chopped”");
  });

  it("says where somebody else put the same thing there while it was on its way", async () => {
    show();
    const answer = holdLine(true);
    await send();
    await act(async () => elsewhere((items) => [...items, item("onions", "Onions", { amount: "1" })]));
    await answer();
    expect(onIt()).toContain("Onions: 1");
    expect(statuses()).toContain("These 2 Meals are done. 4 Items came on the list. 1 was there already. Not added to what the list has already: Onions (1 there, 4 here). Change it there if that is too little.");
  });

  it.each([
    ["got it", { status: "got", gotAt: NOW, version: 2 } as const, "onions: 4 · Without “chopped”", ["milk: 1 cup", "onions: 4", "peas: 500 g", "red lentils: 200 g", "salt"]],
    ["needs less of it", { amount: "1", version: 2 } as const, "– Onions: 4 · On the list already: 1. This amount is not added · Without “chopped”", ["Onions: 1", "milk: 1 cup", "peas: 500 g", "red lentils: 200 g", "salt"]],
  ])("is refused when it counts on an Item of the list, and somebody %s first", async (_name, change, now, all) => {
    startKitchen({ recipes: RECIPES, meals: WEEK, items: [item("onions", "Onions", { amount: "10" })] });
    show();
    expect(things()[0]).toBe("– Onions: 4 · On the list already: 10. This amount is not added · Without “chopped”");
    const answer = holdLine();
    await send();
    await act(async () => edited("onions", change));
    await answer();
    expect(alerts()).toEqual(["The Ingredients are not on the Shopping List. Something that these Meals need left the Shopping List or changed there just now. Look at it again, then press once more"]);
    expect(listed()).toEqual([]);
    expect(things()[0]).toBe(now);
    await send();
    expect(listed()).toEqual(["fri", "wed"]);
    expect(onIt()).toEqual(all);
  });

  it("asks anew what is at home for the Meals after these, and not when it is taken back", async () => {
    show();
    await tick("salt");
    await tick("onions");
    await send();
    await act(async () => planElsewhere((all) => [...all, recipeMeal("sat", SAT, "soup")]));
    expect(heading()).toBe("For this Meal");
    // Two onions are no more than the four of before, but those are for the other Meals.
    expect([things()[0], things().at(-1)]).toEqual(["onions: 2", "salt"]);
    await tick("salt");
    expect(things().at(-1)).toBe("✓ salt: At home");
    await act(async () => planElsewhere((all) => all.filter(({ _id }) => _id !== "sat")));
    await press("Take that back");
    expect(things().filter((one) => /salt|onions/.test(one))).toEqual(["✓ onions: 4 · At home · Without “chopped”", "✓ salt: At home"]);
  });

  describe("uses up what is at home", () => {
    const SOUPS = [recipeMeal("wed", WED, "soup"), recipeMeal("sat", SAT, "soup")];
    // Two onions at home, for the Meal of today alone.
    async function pressForToday() {
      startKitchen({ recipes: RECIPES, meals: SOUPS });
      show();
      await press("Choose the Meals");
      await choose(/^Sat/);
      await tick("onions");
      await send();
      expect(listed()).toEqual(["wed"]);
    }

    it.each([
      ["the next day came", () => (vi.setSystemTime(at(THU, "08:00")), void document.dispatchEvent(new Event("visibilitychange")))],
      ["somebody took it off the plan", () => planElsewhere((all) => all.filter(({ _id }) => _id !== "wed"))],
      ["it moved to a day that the page does not show", () => mealElsewhere("wed", { day: day("2027-01-25") })],
      ["it moved to another day", () => mealElsewhere("wed", { day: day(FRI) })],
      ["it became another one", () => mealElsewhere("wed", { recipeId: "waffles" })],
    ])("also once the Meal is not here any more, because %s, until the press is taken back", async (_name, leavesPage) => {
      await pressForToday();
      await act(async () => leavesPage());
      if (choices().some((one) => one.startsWith("✓"))) await choose(/Waffles/);
      await choose(/^Sat/);
      expect(things()[0]).toBe("onions: 2");
      await press("Take that back");
      // A Meal of the page that is not on the list any more wants its onions too.
      if (choices().some((one) => one.startsWith("✓ Fri"))) await choose(/^Fri/);
      expect(things()[0]).toBe("✓ onions: 2 · At home");
    });

    it("and a page that is loaded anew knows of nothing at home", async () => {
      await pressForToday();
      cleanup();
      show();
      expect(meals()).toEqual(["Sat: Lentil soup | As in the Recipe for 4"]);
      expect(things()).toEqual(["onions: 2", "– red lentils: 200 g · On the list already: 200 g. This amount is not added", "– milk: 1/2 cup · On the list already: 1/2 cup. This amount is not added", "– salt: On the list already"]);
    });

    it("for the Meals that somebody else put there meanwhile, so a press that counts on it is refused", async () => {
      startKitchen({ recipes: RECIPES, meals: SOUPS });
      show();
      await press("Choose the Meals");
      await choose(/^Today/);
      await tick("onions");
      const answer = holdLine();
      await send();
      await act(async () => void (kitchen.marks = { wed: { recipeId: "soup", at: 7, print: `1 of ${soup.ingredients}` } }));
      await answer();
      expect(alerts()).toEqual(["The Ingredients are not on the Shopping List. Somebody put other Meals on the list just now, which may need what is at home too. Look at it again, then press once more"]);
      expect([onIt(), listed()]).toEqual([[], ["wed"]]);
      expect(things()[0]).toBe("onions: 2");
      // Nothing is said to be at home now, so nobody can have used it.
      const again = holdLine();
      await send();
      await act(async () => void (kitchen.marks = { ...kitchen.marks, wed: { ...kitchen.marks.wed, at: 8 } }));
      await again();
      expect(listed()).toEqual(["sat", "wed"]);
      expect(onIt()).toContain("onions: 2");
    });
  });

  it("keeps what is at home where the Recipes say as much in other words", async () => {
    startKitchen({ recipes: [recipe("a", "Chili", { servings: "4", ingredients: "2 onions\n1 kg rice" }), recipe("b", "Curry", { servings: "4", ingredients: "1 onion\n500 g rice" })], meals: [recipeMeal("a", THU, "a"), recipeMeal("b", FRI, "b")] });
    show();
    await press("Choose the Meals");
    await choose(/^Fri/);
    await tick("onions");
    await tick("rice");
    await choose(/^Fri/);
    await choose(/^Thu|^Tomorrow/);
    expect(things()).toEqual(["✓ onion: 1 · At home", "✓ rice: 500 g · At home"]);
    await choose(/^Thu|^Tomorrow/);
    expect(things()).toEqual(["onions: 3 · More than when you ticked it", "rice: 1.5 kg · More than when you ticked it"]);
  });

  it("says where an Item does not hold all of an amount, before the press and after it", async () => {
    startKitchen({ recipes: [recipe("a", "Chili", { servings: "4", ingredients: `${Array.from({ length: 12 }, (_, i) => `1 can (${i + 1} oz) beans`).join("\n")}\n1 onion` })], meals: [recipeMeal("a", THU, "a")] });
    show();
    expect(things()[0]).toMatch(/^beans: 1 can \(1 oz\) \+ .*… · Not all of it fits here: add the rest to the list yourself$/);
    expect(things()[1]).toBe("onion: 1");
    await send();
    // Not done: somebody has to add the rest first, and to say so.
    expect(statuses()).toContain("2 Items came on the list. Not all of the amount fits for beans: add the rest there yourself, then press once more. The Meals stay here until then.");
    expect(listed()).toEqual([]);
    await press("Nothing to add: this Meal is done");
    expect(listed()).toEqual(["a"]);
    await press("Take that back");
    await act(async () => elsewhere(() => []));
    await tick("beans");
    expect(things()[0]).toMatch(/… · At home$/);
    await send();
    expect(statuses()).toContain("That Meal is done. 1 Item came on the list.");
  });

  it("marks the Meals when all is at home", async () => {
    show();
    for (const name of ["onions", "red lentils", "milk", "salt", "peas"]) await tick(name);
    await press("Nothing to add: these Meals are done");
    expect([onIt(), listed()]).toEqual([[], ["fri", "wed"]]);
    expect(statuses()).toContain("These 2 Meals are done. No Item came on the list.");
    await press("Take that back");
    expect(listed()).toEqual([]);
    expect(statuses()).toContain("Taken back.");
  });

  it("says which Meals somebody else put there again, so that these stay", async () => {
    show();
    for (const name of ["onions", "red lentils", "milk", "salt", "peas"]) await tick(name);
    await press("Nothing to add: these Meals are done");
    const later = (mark: StoredMark): StoredMark => ({ ...mark, at: mark.at + 1, was: mark });
    kitchen.marks = { ...kitchen.marks, wed: later(kitchen.marks.wed) };
    await press("Take that back");
    expect(listed()).toEqual(["wed"]);
    expect(statuses()).toContain("Taken back. 1 of these Meals stays on the list: somebody put it there again since.");
  });

  it("does not say that it took back what it did not", async () => {
    show();
    for (const name of ["onions", "red lentils", "milk", "salt", "peas"]) await tick(name);
    await press("Nothing to add: these Meals are done");
    kitchen.marks = Object.fromEntries(Object.entries(kitchen.marks).map(([id, mark]) => [id, { ...mark, at: mark.at + 1 }]));
    await press("Take that back");
    expect(statuses()).toContain("These Meals stay on the list: somebody put them there again since.");
  });

  it("leaves a Meal that was there before as it was then", async () => {
    kitchen.marks = { wed: { recipeId: "soup", at: 7, print: `1 of ${soup.ingredients}` } };
    show();
    await press("Choose the Meals");
    await choose(/^Today/);
    await send();
    await press("Take that back");
    expect(choices()).toEqual(["✓ Today: Lentil soup · on the list already", "✓ Fri: Pasta with peas"]);
    expect(kitchen.marks.wed.at).toBe(7);
  });

  it("keeps the Meals here when the list has no room for all of it", async () => {
    startKitchen({ recipes: RECIPES, meals: WEEK, items: Array.from({ length: MAX_OPEN_ITEMS - 2 }, (_, i) => item(`i${i}`, `Thing ${i}`)) });
    show();
    expect(page()).toContain(`The Shopping List has at most ${MAX_OPEN_ITEMS} Items: 3 of these do not fit.`);
    await press("Put 2 Items on the list");
    expect(listed()).toEqual([]);
    expect(statuses()).toContain("2 Items came on the list. For 3 there was no room. The Meals stay here until all of it is on the list.");
    expect(heading()).toBe("For these 2 Meals");
    await press("Take them back");
    expect(statuses()).toContain("2 Items of these Meals are off the Shopping List again.");
  });

  it("does not say that the list has an amount where a Child may not give it one", async () => {
    startKitchen({ recipes: [soup], meals: [recipeMeal("wed", WED, "soup")], items: [item("onions", "Onions")] });
    show(PATH, theo);
    await send();
    expect(statuses().join()).toContain("Not added to what the list has already: Onions (no amount there, 2 here). Change it there if that is too little.");
  });

  it("is not there to do while the list is full", async () => {
    startKitchen({ recipes: RECIPES, meals: WEEK, items: Array.from({ length: MAX_OPEN_ITEMS }, (_, i) => item(`i${i}`, `Thing ${i}`)) });
    show();
    expect(button("Nothing to put on the list")).toHaveAttribute("aria-disabled", "true");
    await send();
    expect(shop.calls).toEqual([]);
  });

  it("says so when it does not come off, and names no Item in the log", async () => {
    show();
    shop.failure = new Error("Server Error onions");
    await send();
    expect(alerts()[0]).toMatch(/^The Ingredients are not on the Shopping List\./);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("onions");
    await send();
    expect(listed()).toEqual(["fri", "wed"]);
  });

  it("brings what went wrong into view, which comes below the button at the end of the page", async () => {
    const seen: string[] = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      seen.push(text(this));
    };
    try {
      show();
      for (const _ of [1, 2]) {
        shop.failure = new ConvexError("No Access to Food");
        await send();
      }
      expect(seen).toEqual(Array(2).fill("The Ingredients are not on the Shopping List. No Access to Food"));
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  it("waits for a connection, also on another page, and says so there", async () => {
    const router = show();
    const answer = holdLine(true);
    await send();
    expect(statuses().join()).toContain("The Ingredients go on the Shopping List as soon as there is one: keep this page open.");
    expect(leaves()).toBe(false);
    await act(async () => void (await router.navigate("/more")));
    await press("Sign out");
    expect(page() + text(document.body)).toContain("The Ingredients of your Meals are still on their way to the Shopping List or back.");
    expect(signOut).not.toHaveBeenCalled();
    await answer();
    expect(listed()).toEqual(["fri", "wed"]);
    expect(leaves()).toBe(true);
  });
});

describe("who may", () => {
  it.each(["see", "suggest"] as const)("is not a Child with %s", async (level) => {
    shop.level = level;
    show("/food/plan", theo);
    expect(hasLink("Add what we need to the list")).toBe(false);
    cleanup();
    show(PATH, theo);
    expect(page()).toContain("Only a Member with Act in Food puts the Ingredients on the list.");
    expect(screen.queryByRole("list", { name: "Ingredients" })).toBeNull();
  });

  it("is a Child with Act, and the other Parent", async () => {
    show("/food/plan", theo);
    await follow("Add what we need to the list");
    await send();
    expect(listed()).toEqual(["fri", "wed"]);
    cleanup();
    show(PATH, kim);
    expect(page()).toContain("On the list already: Today: Lentil soup, Fri: Pasta with peas.");
  });

  it("is told that a Member without Access sees nothing of it", () => {
    shop.level = "off";
    show(PATH, theo);
    expect(alerts().join()).toContain("No Access to Food");
  });
});

describe("the page", () => {
  it("says that it is loading, and lets nobody press before both answers are there", () => {
    for (const name of ["meals:needs", "shopping:list"]) {
      shop.answers = { ...shop.answers, [name]: "loading" };
      show();
      expect(statuses()).toContain("Loading…");
      expect(screen.queryByRole("form")).toBeNull();
      delete shop.answers[name];
      cleanup();
    }
  });

  it("says so when its question fails", () => {
    shop.answers["meals:needs"] = new ConvexError("No Access to Food");
    show();
    expect(alerts().join()).toContain("No Access to Food");
  });

  it("offers no press when no planned Meal has a Recipe", () => {
    startKitchen({ recipes: RECIPES, meals: [meal("thu", THU, "Tacos"), meal("fri", FRI, "", { kind: "leftovers", words: undefined })] });
    show();
    expect(heading()).toBe("No Meal is chosen");
    expect(page()).toContain("Without a Recipe, so put on the list yourself what these need: Thu: Tacos.");
    expect(has("Choose the Meals")).toBe(false);
    cleanup();
    show("/food/plan");
    expect(hasLink("Add what we need to the list")).toBe(false);
  });

  it("follows the list and the Recipes while it is open", async () => {
    show();
    elsewhere((items) => [...items, item("salt", "Salt")]);
    expect(things()[3]).toBe("– Salt: On the list already");
    recipeElsewhere("soup", null);
    expect(meals()).toEqual(["Fri: Pasta with peas | For 4: 2 times the Recipe for 2"]);
  });

  it("is offered at the end of planning the week", async () => {
    startKitchen({ recipes: RECIPES, meals: [WED, THU, FRI, SAT, "2027-01-10", "2027-01-11", NEXT_TUE].map((date) => recipeMeal(date, date, "soup")) });
    const router = show(`/food/plan/week?from=${WED}`);
    await follow("Add what we need to the list");
    expect(where(router)).toBe(PATH);
    expect(heading()).toBe("For these 7 Meals");
    cleanup();
    startKitchen({ recipes: RECIPES, meals: [WED, THU, FRI, SAT, "2027-01-10", "2027-01-11", NEXT_TUE].map((date) => meal(date, date, "Tacos")) });
    show(`/food/plan/week?from=${WED}`);
    expect(link("See the Meal Plan")).toBeInTheDocument();
    expect(hasLink("Add what we need to the list")).toBe(false);
  });

  it.each([
    ["2027-01-13", "2027-01-19", true],
    // The page of the list goes two weeks from today.
    ["2027-01-20", "2027-01-20", false],
  ])("of a week from %s with a dinner on %s, is offered: %s", (from, date, isIt) => {
    const week = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${from}T00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
    startKitchen({ recipes: RECIPES, meals: week.map((one) => (one === date ? recipeMeal(one, one, "soup") : meal(one, one, "Tacos"))) });
    show(`/food/plan/week?from=${from}`);
    expect(link("See the Meal Plan")).toBeInTheDocument();
    expect(hasLink("Add what we need to the list")).toBe(isIt);
  });

  it("is offered beside this week alone, because it begins today", () => {
    startKitchen({ recipes: RECIPES, meals: [recipeMeal("tue", NEXT_TUE, "soup")] });
    show("/food/plan");
    expect(hasLink("Add what we need to the list")).toBe(true);
    cleanup();
    show("/food/plan?week=2027-01-11");
    expect(link(/^Lentil soup/)).toBeInTheDocument();
    expect(hasLink("Add what we need to the list")).toBe(false);
  });

  it("goes by the days that planning the week goes by, also once dinner is over", () => {
    vi.setSystemTime(at("2027-01-05", "21:30"));
    startKitchen({ recipes: RECIPES, meals: [recipeMeal("a", WED, "soup"), recipeMeal("b", NEXT_TUE, "soup"), recipeMeal("c", "2027-01-13", "soup")] });
    show();
    expect(meals().map((one) => one.split(" | ")[0])).toEqual(["Wed: Lentil soup", "Tue 12: Lentil soup"]);
    expect(page()).toContain("Later, and not in this: Wed 13: Lentil soup.");
  });

  it("goes on with the day when it stays open overnight", async () => {
    show();
    expect(meals()[0]).toMatch(/^Today: Lentil soup/);
    await act(async () => void vi.setSystemTime(at(FRI, "08:00")));
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(meals().map((one) => one.split(" | ")[0])).toEqual(["Today: Pasta with peas"]);
  });

  it("leaves nothing of the Meals behind on this device", async () => {
    const router = show();
    await tick("salt");
    await press("Choose the Meals");
    await send();
    refresh();
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/lentils|soup|Pasta/i);
  });
});
