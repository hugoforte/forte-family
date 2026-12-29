import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OLD_PAGE } from "../../convex/lib/shopping";
import { MAX_OPEN_ITEMS } from "../../convex/lib/shoppingRules";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { edited, elsewhere, holdLine, item, recipe, refresh, shop, startShop } from "../test/shoppingBackend";
import { dana, theo } from "../test/taskBackend";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/shoppingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));

const PATH = "/food/recipe/soup/list";
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const follow = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("link", { name })));
const tick = (name: string) => act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: `At home: ${name}` })));
const send = () => act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Put the Ingredients on the Shopping List" })));
const rows = () =>
  within(screen.getByRole("list", { name: "Ingredients" }))
    .getAllByRole("listitem")
    .map((row) => `${row.querySelector("[role=checkbox]") ? (row.querySelector("[aria-checked=true]") ? "✓ " : "") : "– "}${[...row.querySelector(".item-text")!.children].map((part) => part.textContent).join(": ")}`);
const calls = (name: string) => shop.calls.filter(([called]) => called === `shopping:${name}`).map(([, args]) => args);
const statuses = () => screen.queryAllByRole("status").map((status) => status.textContent);
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const onIt = () => shop.items.filter(({ status }) => status === "open").map(({ name, amount }) => (amount ? `${name}: ${amount}` : name));

function show(at = PATH, viewer = dana) {
  shop.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

const soup = recipe("soup", "Soup", { ingredients: "2 onions, chopped\n200 g red lentils\n1 l milk\nsalt\n1 lemon" });
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  signOut.mockReset();
  startShop([item("milk", "Milk", { amount: "2 l" }), item("lemon", "Lemons")], [soup]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the Ingredients of a Recipe", () => {
  it("are looked through before anything is sent, and what is at home stays off the list", async () => {
    show("/food/recipe/soup");
    await follow("Put it on the Shopping List");
    expect(screen.getByRole("link", { name: /Back to.*Recipe/ })).toHaveAttribute("href", "/food/recipe/soup");
    expect(rows()).toEqual(["onions: 2 · Without “chopped”", "red lentils: 200 g", "– Milk: 1 l · On the list already: 2 l. This amount is not added", "salt", "Lemons: 1 · On the list already, gets this amount"]);
    await tick("salt");
    expect(rows()[3]).toBe("✓ salt: At home");
    await tick("salt");
    await tick("salt");
    expect(shop.calls).toEqual([]);
    const answer = holdLine();
    await press("Put 2 Items on the list");
    await send();
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    // A tick would come too late.
    await tick("onions");
    expect(rows()[0]).toMatch(/^onions/);
    await answer();
    expect(calls("bringIn")).toEqual([
      {
        items: [
          { name: "onions", amount: "2" },
          { name: "red lentils", amount: "200 g" },
          { name: "Lemons", amount: "1" },
          // There already, and whoever put it there no longer takes it back alone.
          { name: "Milk", amount: "1 l" },
        ],
      },
    ]);
    expect(onIt().sort()).toEqual(["Lemons: 1", "Milk: 2 l", "onions: 2", "red lentils: 200 g"]);
    expect(statuses()).toContain("2 Items came on the list. 1 that was there got its amount. 1 was there already. Not added to what the list has already: Milk (2 l there, 1 l here). Change it there if that is too little.");
  });

  it("say what the list did not take of an amount that came there while they were on their way", async () => {
    show();
    const answer = holdLine();
    await send();
    await act(async () => elsewhere((items) => [...items, item("onions", "Onions", { amount: "1" }), item("lentils", "Red lentils", { amount: "200 g" })]));
    await answer();
    // Not of the lentils, which have as much as this Recipe needs.
    expect(statuses().join()).toContain("3 were there already. Not added to what the list has already: Onions (1 there, 2 here), Milk (2 l there, 1 l here). Change it there if that is too little.");
  });

  it("come with their amount when somebody got what was there while they were on their way", async () => {
    show();
    const answer = holdLine();
    await send();
    await act(async () => edited("milk", { status: "got", gotAt: Date.now(), gotBy: "kim" }));
    await answer();
    expect(onIt()).toContain("Milk: 1 l");
    // It has the amount now, so nothing is left out.
    expect(statuses().join()).toContain("4 Items came on the list. 1 that was there got its amount.");
    expect(statuses().join()).not.toMatch(/Not added/);
  });

  it("pressed once more add nothing, and are taken back by one press", async () => {
    show();
    await tick("salt");
    await press("Put 2 Items on the list");
    expect(rows()).toEqual(["– onions: 2 · On the list already · Without “chopped”", "– red lentils: 200 g · On the list already", "– Milk: 1 l · On the list already: 2 l. This amount is not added", "✓ salt: At home", "– Lemons: 1 · On the list already"]);
    expect(button("Nothing to put on the list")).toHaveAttribute("aria-disabled", "true");
    await send();
    expect(calls("bringIn")).toHaveLength(1);
    const answer = holdLine();
    await press("Take them back");
    await press("One moment…");
    await answer();
    expect(calls("takeBack")).toHaveLength(1);
    expect(onIt().sort()).toEqual(["Lemons: 1", "Milk: 2 l"]);
    expect(statuses()).toContain("2 Items of the Recipe are off the Shopping List again.");
    // What was ticked is still at home.
    expect(rows()[3]).toBe("✓ salt: At home");
    expect(has("Put 2 Items on the list")).toBe(true);
  });

  it("keep what is at home for a look at another page, and ask anew the next time they are cooked", async () => {
    show();
    await tick("salt");
    await follow(/Back to.*Recipe/);
    await follow("Put it on the Shopping List");
    expect(rows()[3]).toBe("✓ salt: At home");
    await send();
    await follow("Go to the Shopping List");
    expect(statuses().join()).toMatch(/2 Items came on the list\./);
    await follow("Recipes");
    await follow(/Soup/);
    await follow("Put it on the Shopping List");
    expect(rows()[3]).toBe("salt");
    // The last time can still be taken back, here and not on the page of a pasted list.
    expect(statuses().join()).not.toMatch(/came on the list/);
    expect(has("Take them back")).toBe(true);
    cleanup();
  });

  it("are not those of a pasted list to take back, and leave alone what is written there", async () => {
    const router = show("/food/paste");
    const pasted = () => screen.getByRole("textbox", { name: "Your list, one Item a line" }) as HTMLTextAreaElement;
    fireEvent.change(pasted(), { target: { value: "2 figs" } });
    await act(() => router.navigate(PATH));
    await send();
    expect(onIt()).toContain("onions: 2");
    await act(() => router.navigate("/food/paste"));
    expect(has(/back$/)).toBe(false);
    expect(pasted().value).toBe("2 figs");
  });

  it("are at home for one Recipe, and not for the next one", async () => {
    startShop([], [soup, recipe("stew", "Stew", { ingredients: "3 onions\nsalt" })]);
    const router = show();
    await tick("onions");
    await act(() => router.navigate("/food/recipe/stew/list"));
    expect(rows()).toEqual(["onions: 3", "salt"]);
    await tick("salt");
    expect(rows()).toEqual(["onions: 3", "✓ salt: At home"]);
  });

  it("that only bring an amount leave nothing to take back, and none for what is at home", async () => {
    startShop([item("lemon", "Lemons"), item("milk", "Milk")], [recipe("soup", "Soup", { ingredients: "1 lemon\n1 l milk" })]);
    show();
    await tick("Lemons");
    await press("Put the amount on the list");
    expect(calls("bringIn")).toEqual([{ items: [{ name: "Milk", amount: "1 l" }] }]);
    expect(statuses()).toContain("No Item came on the list. 1 that was there got its amount.");
    expect(has(/back$/)).toBe(false);
  });

  it("have nothing on the list yet where somebody just got it", async () => {
    const router = show("/food/shopping");
    holdLine();
    await act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: "Got: Milk" })));
    await act(() => router.navigate(PATH));
    expect(rows()[2]).toBe("milk: 1 l");
  });

  it("that are refused say why, and what is at home stays ticked", async () => {
    show();
    await tick("onions");
    shop.failure = new ConvexError("Access to Food is See: no changes");
    await send();
    expect(alerts()).toEqual(["The Ingredients are not on the Shopping List. Access to Food is See: no changes"]);
    expect(rows()[0]).toMatch(/^✓ onions/);
    shop.failure = new ConvexError(OLD_PAGE);
    await send();
    expect(screen.getByRole("button", { name: "Load the page again" })).toBeInTheDocument();
    await send();
    shop.failure = new Error("Server Error");
    await press("Take them back");
    expect(alerts()).toEqual(["The Ingredients are not taken back. Something went wrong. Try again."]);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/lentils/);
  });

  it("go on being sent without a connection, and whoever signs out is asked first", async () => {
    const router = show();
    const connect = holdLine(true);
    expect(statuses().join()).not.toMatch(/keep this page open/);
    await send();
    expect(statuses()).toContain("No connection. The Ingredients go on the Shopping List as soon as there is one: keep this page open.");
    await act(() => router.navigate("/more"));
    expect(leaves()).toBe(false);
    await press("Sign out");
    expect(screen.getByText(/The Ingredients of a Recipe are still on their way to the Shopping List or back\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/What you wrote/);
    await press("Go back to it");
    expect(router.state.location.pathname).toBe(PATH);
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/lentils|Soup/);
    await connect();
    expect(onIt()).toContain("red lentils: 200 g");
    expect(leaves()).toBe(true);
  });

  it("that have no room say so, and the first ones come", async () => {
    startShop(
      Array.from({ length: MAX_OPEN_ITEMS - 1 }, (_, i) => item(`i${i}`, `Item ${i}`)),
      [soup],
    );
    show();
    await tick("onions");
    expect(rows()).toEqual(["✓ onions: 2 · At home · Without “chopped”", "red lentils: 200 g", "milk: 1 l · No room on the list", "salt: No room on the list", "lemon: 1 · No room on the list"]);
    expect(screen.getByText(`The Shopping List has at most ${MAX_OPEN_ITEMS} Items: 3 of these do not fit.`)).toBeInTheDocument();
    await press("Put 1 Item on the list");
    expect(statuses()).toContain("1 Item came on the list. For 3 there was no room.");
  });

  it("follow what somebody else does to the list meanwhile, each in its place", () => {
    show();
    edited("milk", { status: "got", gotAt: Date.now(), gotBy: "kim" });
    expect(rows()[2]).toBe("milk: 1 l");
    // What is there without an amount, and is a Child's to leave as it is.
    cleanup();
    show(PATH, theo);
    expect(rows()[4]).toBe("– Lemons: 1 · On the list already. This amount is not added");
    // The Recipe says no amount, so none is missing.
    cleanup();
    startShop([item("salt", "Salt", { amount: "1 box" })], [recipe("soup", "Soup", { ingredients: "salt" })]);
    show();
    expect(rows()).toEqual(["– Salt: On the list already: 1 box"]);
  });

  it("wait until the list is known, and are for a Member with Act", () => {
    shop.answers["shopping:list"] = "loading";
    show();
    expect(statuses()).toContain("Loading…");
    expect(has(/on the list/)).toBe(false);
    shop.answers = {};
    refresh();
    expect(has("Put 3 Items on the list")).toBe(true);
    cleanup();
    shop.level = "suggest";
    show(PATH, theo);
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText("Only a Member with Act in Food puts the Ingredients on the list.")).toBeInTheDocument();
    cleanup();
    shop.level = "off";
    show(PATH, theo);
    expect(alerts()).toEqual(["No Access to Food"]);
  });

  it("of a Recipe without any, or that is gone, are nothing to put on the list", () => {
    startShop([], [recipe("soup", "Soup")]);
    show();
    expect(screen.getByText("This Recipe has no Ingredients yet.")).toBeInTheDocument();
    cleanup();
    show("/food/recipe/none/list");
    expect(alerts()).toEqual(["This Recipe is not there any more"]);
  });
});
