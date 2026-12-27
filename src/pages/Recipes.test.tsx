import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_INGREDIENTS } from "../../convex/lib/recipeRules";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { holdLine, item, recipe, recipeElsewhere, refresh, shop, startShop } from "../test/shoppingBackend";
import { dana, theo } from "../test/taskBackend";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/shoppingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const follow = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("link", { name })));
const FIELDS = { name: "Name", servings: "For how many (optional)", ingredients: "Ingredients, one a line", steps: "Steps" };
const field = (which: keyof typeof FIELDS) => screen.getByRole("textbox", { name: FIELDS[which] }) as HTMLInputElement;
const type = (which: keyof typeof FIELDS, value: string) => fireEvent.change(field(which), { target: { value } });
const save = () => act(async () => void fireEvent.submit(screen.getByRole("form")));
const find = (value: string) => fireEvent.change(screen.getByRole("searchbox", { name: "Find a Recipe" }), { target: { value } });
const lines = (list: string) => within(screen.getByRole("list", { name: list })).getAllByRole("listitem").map((row) => row.textContent);
const rows = () => within(screen.getByRole("list", { name: "Recipes" })).getAllByRole("link").map((row) => row.textContent!.replace("›", ""));
const calls = (name: string) => shop.calls.filter(([called]) => called === `recipes:${name}`).map(([, args]) => args);
const statuses = () => screen.queryAllByRole("status").map((status) => status.textContent);
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

function show(at = "/food/recipes", viewer = dana) {
  shop.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

const soup = recipe("soup", "Lentil soup", { servings: "4", ingredients: "2 onions, chopped\n- 200 g red lentils\nFor the top:\nyogurt", steps: "1. Fry the onions.\n\n2. Do step 1 again.", addedBy: "dana" });
const waffles = recipe("waffles", "Waffles", { ingredients: "2 eggs", addedBy: "theo" });

let logged: ReturnType<typeof vi.spyOn>;
let answer: boolean;
let asked: string[];
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  [answer, asked] = [true, []];
  vi.spyOn(window, "confirm").mockImplementation((question) => {
    asked.push(question!);
    return answer;
  });
  signOut.mockReset();
  startShop([item("milk", "Milk")], [waffles, soup]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the list of the Recipes", () => {
  it("is one press from the Shopping List and back, and has all of them by name", async () => {
    const router = show("/food/shopping");
    await follow("Recipes");
    expect(router.state.location.pathname).toBe("/food/recipes");
    expect(rows()).toEqual(["Lentil soup For 4", "Waffles"]);
    expect(statuses()).toContain("2 Recipes");
    expect(screen.getByRole("link", { name: /Back to.*More/ })).toBeInTheDocument();
    await follow("Shopping List");
    expect(router.state.location.pathname).toBe("/food/shopping");
  });

  it("finds one by its name or an Ingredient, asks nobody for that, and remembers what was looked for", async () => {
    startShop([], [soup, waffles, recipe("pan", "Onion pancakes")]);
    show();
    find("onion");
    expect(rows()).toEqual(["Onion pancakes", "Lentil soup For 4 · In the Ingredients"]);
    expect(statuses()).toContain("2 Recipes found");
    await follow(/Lentil soup/);
    await follow(/Back to.*Recipes/);
    expect(rows()).toHaveLength(2);
    find("fish");
    expect(statuses()).toContain("No Recipe has these words.");
    expect(shop.calls).toEqual([]);
  });

  it("says what a Recipe needs while there is none, and that it loads", () => {
    startShop([]);
    shop.answers["recipes:list"] = "loading";
    show();
    expect(statuses()).toContain("Loading…");
    expect(has("New Recipe")).toBe(false);
    shop.answers = {};
    refresh();
    expect(screen.getByText(/^No Recipes yet\. A name is enough/)).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(has("New Recipe")).toBe(true);
  });

  it("offers no new one to whoever may only see Food, and nothing where it is Off", () => {
    shop.level = "see";
    show("/food/recipes", theo);
    expect(rows()).toHaveLength(2);
    expect(has("New Recipe")).toBe(false);
    cleanup();
    shop.level = "off";
    show("/food/recipes", theo);
    expect(alerts()).toEqual(["No Access to Food"]);
  });
});

describe("a new Recipe", () => {
  it("is a name and two texts, sent as they were typed, and opens once it is there", async () => {
    const router = show();
    await press("New Recipe");
    expect(screen.getByText("Everyone with Access to Food sees it.")).toBeInTheDocument();
    type("name", "  Flat   bread ");
    type("ingredients", "- 300 g flour\r\nsalt\n");
    type("steps", "Mix.\nBake.");
    const go = holdLine();
    await save();
    await save();
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    expect(field("steps")).toHaveAttribute("readonly");
    await go();
    expect(calls("add")).toEqual([{ name: "Flat bread", ingredients: "- 300 g flour\nsalt", steps: "Mix.\nBake." }]);
    expect(heading()).toBe("Flat bread");
    expect(router.state.location.pathname).toMatch(/^\/food\/recipe\/recipe\d+$/);
    expect(statuses()).toContain("“Flat bread” was added.");
    expect(leaves()).toBe(true);
    // It is news on that page once.
    await follow(/Back to.*Recipes/);
    await follow(/Flat bread/);
    expect(statuses()).not.toContain("“Flat bread” was added.");
  });

  it("stays as it was typed after a refusal, and too much is refused before it is sent", async () => {
    show();
    await press("New Recipe");
    type("name", "lentil SOUP");
    type("steps", "Another one.");
    await save();
    expect(alerts()).toEqual(["A Recipe has that name already. Give this one another name"]);
    expect(field("steps").value).toBe("Another one.");
    type("name", "Another soup");
    type("ingredients", "x".repeat(MAX_INGREDIENTS + 1));
    await save();
    expect(alerts()).toEqual([`The Ingredients are at most ${MAX_INGREDIENTS} characters`]);
    expect(calls("add")).toHaveLength(1);
    type("ingredients", "2 leeks");
    shop.failure = new Error("Server Error");
    await save();
    expect(alerts()).toEqual(["Something went wrong. Try again."]);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/soup|leeks/i);
    await save();
    expect(heading()).toBe("Another soup");
  });

  it("waits for a Member who looks at another page or signs out, and leaves no word elsewhere", async () => {
    const router = show();
    await press("New Recipe");
    type("name", "Gran's stew");
    await act(() => router.navigate("/food/recipe/soup"));
    // One form at a time.
    expect(has("Change")).toBe(false);
    expect(has("Delete")).toBe(true);
    expect(screen.getByRole("link", { name: "Go back to it" })).toHaveAttribute("href", "/food/recipes");
    expect(leaves()).toBe(false);
    await press("Sign out");
    expect(screen.getByText(/What you wrote about a Recipe is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/food/recipes");
    expect(field("name").value).toBe("Gran's stew");
    expect(statuses()).toContain("You wrote this and did not save it yet.");
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/stew/);
    answer = false;
    await press("Cancel");
    expect(field("name").value).toBe("Gran's stew");
    answer = true;
    await press("Cancel");
    expect(heading()).toBe("Recipes");
    expect(document.activeElement).toBe(button("New Recipe"));
  });

  it("that is saved while its Member is elsewhere does not call them back", async () => {
    const router = show();
    await press("New Recipe");
    type("name", "Stew");
    const go = holdLine(true);
    await save();
    expect(statuses().join()).toMatch(/No connection/);
    await act(() => router.navigate("/food/shopping"));
    await go();
    expect(router.state.location.pathname).toBe("/food/shopping");
    expect(shop.recipes.map(({ name }) => name)).toContain("Stew");
    expect(leaves()).toBe(true);
  });

  it("is a question for a Parent from whoever may only suggest", async () => {
    shop.level = "suggest";
    show("/food/recipes", theo);
    await press("New Recipe");
    type("name", "Stew");
    expect(button("Send to a Parent")).toBeInTheDocument();
    expect(screen.getByText(/A Parent looks at it first/)).toBeInTheDocument();
    await save();
    expect(heading()).toBe("Recipes");
    expect(statuses()).toContain("Sent to a Parent as a Proposal.");
  });
});

describe("one Recipe", () => {
  it("shows its Ingredients and its steps line by line, the steps with the numbers they have", () => {
    const router = show("/food/recipe/soup", theo);
    expect(heading()).toBe("Lentil soup");
    expect(screen.getByText("For 4 · Added by Dana Marlowe")).toBeInTheDocument();
    expect(lines("Ingredients")).toEqual(["2 onions, chopped", "200 g red lentils"]);
    expect(lines("Ingredients: For the top")).toEqual(["yogurt"]);
    expect(lines("Steps")).toEqual(["1. Fry the onions.", "2. Do step 1 again."]);
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage })).not.toMatch(/soup"?[^"]*Lentil|Lentil/);
  });

  it("keeps the screen on for whoever cooks", async () => {
    const request = vi.fn(async () => ({ release: async () => {}, addEventListener: () => {} }));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    show("/food/recipe/soup");
    await act(async () => void fireEvent.click(screen.getByLabelText("Keep the screen on")));
    expect(request).toHaveBeenCalledWith("screen");
    Reflect.deleteProperty(navigator, "wakeLock");
  });

  it("is changed by whoever added it, with the version they opened", async () => {
    show("/food/recipe/waffles", theo);
    await press("Change");
    expect(document.activeElement?.textContent).toBe("Change a Recipe");
    type("servings", "makes 8");
    await save();
    expect(calls("change")).toEqual([{ recipeId: "waffles", version: 1, name: "Waffles", servings: "makes 8", ingredients: "2 eggs", steps: "" }]);
    expect(statuses()).toContain("Saved.");
    expect(screen.getByText("makes 8")).toBeInTheDocument();
    expect(document.activeElement).toBe(button("Change"));
    // With nothing typed there is nothing to ask about.
    await press("Change");
    await press("Cancel");
    expect(asked).toEqual([]);
    expect(has("Change")).toBe(true);
  });

  it("keeps a change that waits for its Member in the place of the button for a new one, and says nothing late", async () => {
    show("/food/recipe/soup");
    await press("Change");
    type("name", "Red soup");
    await follow(/Back to.*Recipes/);
    expect(has("New Recipe")).toBe(false);
    await follow("Go back to it");
    const go = holdLine();
    await save();
    await follow(/Back to.*Recipes/);
    await go();
    expect(rows()[0]).toBe("Red soup For 4");
    await follow(/Red soup/);
    expect(statuses()).not.toContain("Saved.");
  });

  it("says who added it, also when that was an Agent", () => {
    startShop([], [recipe("a", "A", { byAgent: true }), recipe("b", "B", { byAgent: true, addedBy: undefined }), recipe("c", "C", { addedBy: undefined })]);
    const added = (id: string, viewer = dana) => {
      cleanup();
      show(`/food/recipe/${id}`, viewer);
      return screen.queryByText(/^Added by/)?.textContent;
    };
    expect([added("a"), added("a", theo), added("b"), added("c")]).toEqual(["Added by your Agent", "Added by Dana Marlowe's Agent", "Added by the Family Agent", undefined]);
  });

  it("asks a Parent where a Child changes or deletes that of somebody else", async () => {
    show("/food/recipe/soup", theo);
    await press("Change");
    type("steps", "Fry all.");
    expect(button("Send to a Parent")).toBeInTheDocument();
    await save();
    expect(statuses()).toContain("Sent to a Parent as a Proposal.");
    expect(lines("Steps")).toHaveLength(2);
    const go = holdLine();
    await press("Ask a Parent to delete it");
    await press("Ask a Parent to delete it");
    await go();
    expect(calls("remove")).toHaveLength(1);
    expect(asked).toEqual(["Ask a Parent to delete the Recipe “Lentil soup”?"]);
    expect(statuses()).toContain("Sent to a Parent as a Proposal.");
    expect(heading()).toBe("Lentil soup");
    cleanup();
    shop.level = "see";
    show("/food/recipe/soup", theo);
    expect(has("Change")).toBe(false);
    expect(has(/elete/)).toBe(false);
    expect(screen.queryByRole("link", { name: "Put it on the Shopping List" })).toBeNull();
  });

  it("that somebody else changes meanwhile keeps what was typed, and shows what is new", async () => {
    show("/food/recipe/soup");
    await press("Change");
    type("name", "Red soup");
    recipeElsewhere("soup", { steps: "" });
    const now = () => screen.getByRole("group", { name: "The Recipe as it is now" }).textContent;
    expect(now()).toBe("The Recipe as it is nowStepsNoneThe rest is as you opened it.");
    recipeElsewhere("soup", { steps: "Boil it." });
    expect(field("name").value).toBe("Red soup");
    expect(now()).toBe("The Recipe as it is nowStepsBoil it.The rest is as you opened it.");
    // A save goes with the version that was opened, so it writes over nothing.
    await save();
    expect(calls("change")).toMatchObject([{ version: 1 }]);
    expect(shop.recipes.find(({ _id }) => _id === "soup")).toMatchObject({ name: "Lentil soup", steps: "Boil it." });
    expect(field("name").value).toBe("Red soup");
    await press("Load the current version");
    expect(field("steps").value).toBe("Boil it.");
    expect(field("name").value).toBe("Red soup");
    await save();
    expect(shop.recipes.find(({ _id }) => _id === "soup")).toMatchObject({ name: "Red soup", steps: "Boil it." });
  });

  it("that two people fill in at the same time loses the words of neither, but for a part that both wrote", async () => {
    startShop([], [recipe("pie", "Pie")]);
    show("/food/recipe/pie");
    await press("Change");
    type("ingredients", "6 apples");
    type("steps", "Bake it for an hour.");
    type("servings", "4");
    recipeElsewhere("pie", { ingredients: "8 pears", servings: "6" });
    expect(alerts().join()).toMatch(/Loading the current version replaces what you typed in the parts below, and keeps the rest\./);
    await press("Load the current version");
    expect([field("ingredients").value, field("servings").value, field("steps").value]).toEqual(["8 pears", "6", "Bake it for an hour."]);
    expect(document.activeElement?.textContent).toMatch(/This is the current version, with what you typed in the other parts\./);
    // It is still nowhere but here.
    expect(leaves()).toBe(false);
    await save();
    expect(shop.recipes[0]).toMatchObject({ name: "Pie", ingredients: "8 pears", servings: "6", steps: "Bake it for an hour." });
  });

  it("that is deleted meanwhile can be a new one, with what was typed", async () => {
    show("/food/recipe/soup");
    await press("Change");
    type("name", "Red soup");
    // One that fails to load for a moment is not gone.
    shop.answers["recipes:recipe"] = new Error("Server Error");
    refresh();
    expect(alerts()).toEqual([]);
    shop.answers = {};
    const go = holdLine();
    await save();
    recipeElsewhere("soup", null);
    expect(alerts()).toEqual([]);
    await go();
    expect(alerts().join()).toMatch(/^You can no longer open this Recipe\. What you wrote is still here/);
    expect(has("Save")).toBe(false);
    await press("Make it a new Recipe");
    await save();
    expect(heading()).toBe("Red soup");
    expect(lines("Steps")).toHaveLength(2);
    expect(statuses()).toContain("“Red soup” was added.");
  });

  it("is deleted after a question, once, and the list says so", async () => {
    const router = show("/food/recipe/soup");
    answer = false;
    await press("Delete");
    expect(calls("remove")).toEqual([]);
    answer = true;
    const go = holdLine();
    await press("Delete");
    expect(statuses()).toContain("Deleting…");
    await go();
    expect(calls("remove")).toEqual([{ recipeId: "soup", version: 1 }]);
    expect(router.state.location.pathname).toBe("/food/recipes");
    expect(statuses()).toContain("The Recipe “Lentil soup” was deleted.");
    expect(rows()).toEqual(["Waffles"]);
    await follow("Shopping List");
    await follow("Recipes");
    expect(statuses().join()).not.toMatch(/was deleted/);
  });

  it("stays when it could not be deleted, and says why", async () => {
    show("/food/recipe/soup");
    shop.failure = new ConvexError("This Recipe changed since. Look at it again");
    await press("Delete");
    expect(statuses()).toContain("This Recipe changed since. Look at it again");
    expect(heading()).toBe("Lentil soup");
    await press("Delete");
    expect(heading()).toBe("Recipes");
  });

  it("that is not there says so, and one that fails is not shown as gone", () => {
    show("/food/recipe/none");
    expect(alerts()).toEqual(["This Recipe is not there any more"]);
    cleanup();
    shop.answers["recipes:recipe"] = new Error("Server Error");
    show("/food/recipe/soup");
    expect(alerts()).toEqual(["This Recipe could not load. Try again in a moment."]);
  });

  it("with a name alone says that the rest is to come", () => {
    startShop([], [recipe("stew", "Stew")]);
    show("/food/recipe/stew");
    expect(screen.getAllByText("None yet.")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Put it on the Shopping List" })).toBeNull();
  });
});
