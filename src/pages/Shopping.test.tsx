import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_ORDER } from "../../convex/lib/aisles";
import { OLD_PAGE } from "../../convex/lib/shopping";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { doneBy, edited, elsewhere, holdLine, item, listNow, refresh, shop, startShop } from "../test/shoppingBackend";
import { dana, kim, theo } from "../test/taskBackend";
import { SETTLES_MS } from "./hasMoved";
import { LATE_MS } from "./shoppingChanges";
import { UNDO_MS } from "./taskTicks";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/shoppingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));

const NOW = Date.UTC(2027, 0, 9, 15);
const HOUR = 3_600_000;

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
// The two fields to add with.
const FIELDS = { name: "Add an Item", amount: "Amount of the new Item (optional)" };
const field = (which: keyof typeof FIELDS) => screen.getByRole("textbox", { name: FIELDS[which] }) as HTMLInputElement;
const type = (which: keyof typeof FIELDS, value: string) => fireEvent.change(field(which), { target: { value } });
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const box = (name: string) => screen.getByRole("checkbox", { name: `Got: ${name}` });
// A tap or a click, which the browser counts; one by a key has 0.
const tick = (name: string) => act(async () => void fireEvent.click(box(name), { detail: 1 }));
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const add = async (name: string, amount = "") => {
  type("name", name);
  if (amount) type("amount", amount);
  await act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Add an Item" })));
};
// What the rows of a list say, and whether each is ticked.
const rows = (list = "To buy") =>
  within(screen.getByRole("main"))
    .queryAllByRole("list", { name: list })
    .flatMap((ul) => within(ul).getAllByRole("listitem").filter((row) => !row.matches(".aisle-head")).map((row) => `${row.querySelector("[aria-checked=true]") ? "✓ " : ""}${[...row.querySelectorAll(".item-text")].map((text) => [...text.children].map((part) => part.textContent).join(": ")).join("")}`));
const calls = (name: string) => shop.calls.filter(([called]) => called === `shopping:${name}`).map(([, args]) => args);
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
const statuses = () => screen.queryAllByRole("status").map((status) => status.textContent);

function show(at = "/food/shopping", viewer = dana) {
  shop.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  signOut.mockReset();
  // All in one Aisle, so that the list is as it is without any.
  startShop([
    item("milk", "Milk", { amount: "2 liters", addedBy: "kim", aisle: "other" }),
    item("bread", "Bread", { aisle: "other" }),
    item("pears", "Pears", { addedBy: "theo", aisle: "other" }),
    item("rice", "Rice", { byAgent: true, aisle: "other" }),
    item("soap", "Soap", { status: "got", gotAt: NOW - HOUR, gotBy: "kim", timesBought: 1, aisle: "other" }),
    item("salt", "Salt", { status: "got", gotAt: NOW - 25 * HOUR, gotBy: "kim", timesBought: 1 }),
    item("tea", "Tea", { status: "away", timesBought: 3 }),
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Shopping List", () => {
  it("shows what is to buy, with how much and who asked for it, and what was Got behind a button", async () => {
    show();
    expect(rows()).toEqual(["Milk: 2 liters · Kim Marlowe", "Bread", "Pears: Theo Marlowe", "Rice: Your Agent"]);
    expect(screen.getByText("4 to buy")).toBeInTheDocument();
    expect(rows("Got")).toEqual([]);
    expect(screen.getByRole("heading", { name: "Got: 1" })).toBeInTheDocument();
    await press("Show what is Got");
    expect(rows("Got")).toEqual(["✓ Soap: Got by Kim Marlowe, 1 h ago"]);
  });

  it("is found under More, and /food leads to it", async () => {
    const router = show("/food");
    expect(router.state.location.pathname).toBe("/food/shopping");
    expect(document.querySelector(".shell")).toHaveAttribute("data-area", "food");
    expect(screen.getByRole("link", { name: /Back to.*More/ })).toHaveAttribute("href", "/more");
  });

  it("says that nothing is to buy", () => {
    startShop([]);
    show();
    expect(screen.getByText("Nothing to buy.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d to buy|Got:/);
  });

  it("says Loading, also on its button, until it knows what this Member may do, and loses nothing typed by then", async () => {
    shop.answers["shopping:list"] = "loading";
    show();
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await add("Eggs");
    expect(calls("add")).toEqual([]);
    expect(field("name").value).toBe("Eggs");
    shop.answers = {};
    refresh();
    await add("Eggs");
    expect(rows().at(-1)).toBe("Eggs");
  });

  it("lets go of what is Got after a day, also on a page that stays open", async () => {
    edited("soap", { gotAt: NOW - 24 * HOUR + 60_000 });
    show();
    await press("Show what is Got");
    expect(rows("Got")).toHaveLength(1);
    // Nothing changes in the backend, so it sends no other list.
    shop.answers["shopping:list"] = listNow();
    await later(61_000);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(rows("Got")).toEqual([]);
  });

  it("says why there is nothing for a Member without Access", () => {
    shop.level = "off";
    show("/food/shopping", theo);
    expect(alerts()).toEqual(["No Access to Food"]);
  });

  it("offers a Child to change or take off only what they added, and to tick all", async () => {
    show("/food/shopping", theo);
    expect(screen.getAllByRole("button", { name: /^Change/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Change Pears"]);
    await tick("Milk");
    expect(shop.items.find((one) => one._id === "milk")).toMatchObject({ status: "got", gotBy: "theo" });
  });

  it("only shows it at See, and asks at Suggest", async () => {
    shop.level = "see";
    show("/food/shopping", theo);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(screen.queryByRole("form")).toBeNull();
    expect(rows()).toHaveLength(4);
    await press("Show what is Got");
    expect(has("Done shopping")).toBe(false);
    cleanup();
    shop.level = "suggest";
    show("/food/shopping", theo);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(button("Ask")).toBeInTheDocument();
    const answer = holdLine();
    await add("Eggs");
    expect(rows().at(-1)).toBe("Eggs: Asking a Parent…");
    expect(screen.getByText("4 to buy")).toBeInTheDocument();
    await answer();
    expect(statuses()).toContain("“Eggs” waits for a Parent's yes, as a Proposal.");
    expect(rows()).toHaveLength(4);
  });
});

describe("a tick", () => {
  it("shows at once and stays in its place with Undo for six seconds, then goes to what is Got", async () => {
    show();
    const answer = holdLine();
    await tick("Bread");
    expect(rows()).toEqual(["Milk: 2 liters · Kim Marlowe", "✓ Bread", "Pears: Theo Marlowe", "Rice: Your Agent"]);
    expect(screen.getByText("3 to buy")).toBeInTheDocument();
    // Whose tick it is, is known once it is saved. Until then its place is kept free.
    const place = () => box("Bread").closest("li")!.querySelector(".btn")!.className.replace(" invisible", "");
    const free = place();
    expect(has("Undo: Bread")).toBe(false);
    await answer();
    expect(has("Undo: Bread")).toBe(true);
    expect(place()).toBe(free);
    await later(UNDO_MS - 1);
    expect(rows()).toHaveLength(4);
    await later(1);
    expect(rows()).toEqual(["Milk: 2 liters · Kim Marlowe", "Pears: Theo Marlowe", "Rice: Your Agent"]);
    await press("Show what is Got");
    expect(rows("Got")).toEqual(["✓ Bread: Got, just now", "✓ Soap: Got by Kim Marlowe, 1 h ago"]);
    expect(calls("tick")).toEqual([{ itemId: "bread", version: 1, got: true }]);
  });

  it("holds all in their places while the next one is ticked", async () => {
    show();
    await tick("Bread");
    await later(UNDO_MS - 100);
    await tick("Milk");
    await later(UNDO_MS - 100);
    expect(rows()).toHaveLength(4);
    await later(100);
    expect(rows()).toHaveLength(2);
  });

  it("is taken back by Undo in the same place, and not by the second tap of two in a hurry", async () => {
    show();
    await tick("Bread");
    await tick("Bread");
    expect(calls("tick")).toHaveLength(1);
    button("Undo: Bread").focus();
    await press("Undo: Bread");
    expect(box("Bread")).toHaveFocus();
    expect(rows()[1]).toBe("Bread");
    await later(UNDO_MS);
    expect(shop.items.find((one) => one._id === "bread")).toMatchObject({ status: "open", timesBought: 0 });
    // A tap on the row itself takes it back too.
    await tick("Bread");
    await later(1000);
    await tick("Bread");
    expect(calls("tick").at(-1)).toMatchObject({ got: false });
  });

  it("that somebody else set at the same moment shows as Got, with no Undo of theirs and no word about it", async () => {
    show();
    const answer = holdLine();
    await tick("Bread");
    edited("bread", { status: "got", gotAt: NOW, gotBy: "kim", timesBought: 1 });
    await answer();
    expect(rows()[1]).toBe("✓ Bread");
    expect(has("Undo: Bread")).toBe(false);
    expect(alerts()).toEqual([]);
    await later(UNDO_MS);
    await press("Show what is Got");
    expect(rows("Got")[0]).toBe("✓ Bread: Got by Kim Marlowe, just now");
    expect(calls("tick")).toHaveLength(1);
  });

  it("is named by its Undo, which leaves alone what somebody else got again since, and says so", async () => {
    show();
    await tick("Bread");
    await later(1000);
    edited("bread", { gotAt: NOW + 900, gotBy: "kim" });
    await press("Undo: Bread");
    expect(calls("tick")[1]).toEqual({ itemId: "bread", version: 1, got: false, gotAt: NOW });
    expect(alerts()).toEqual(["“Bread” stays Got: somebody else got it since."]);
    expect(shop.items.find((one) => one._id === "bread")).toMatchObject({ status: "got", gotBy: "kim" });
  });

  it("of a backend from before has no Undo, and a tap on its row still takes it back", async () => {
    shop.isBefore = true;
    show();
    await tick("Bread");
    expect(rows()[1]).toBe("✓ Bread");
    expect(has("Undo: Bread")).toBe(false);
    await later(1000);
    await tick("Bread");
    expect(calls("tick")[1]).toEqual({ itemId: "bread", version: 1, got: false });
    expect(rows()[1]).toBe("Bread");
  });

  it("brings what is Got back to the list", async () => {
    show();
    await press("Show what is Got");
    await tick("Soap");
    await later(1000);
    expect(rows().at(-1)).toBe("Soap");
    expect(rows("Got")).toEqual([]);
  });

  it("says that it is not sent yet only when the line is slow or lost, and is sent once", async () => {
    show();
    const answer = holdLine();
    await tick("Milk");
    await later(LATE_MS - 1);
    expect(document.body.textContent).not.toMatch(/not sent yet/);
    await later(1);
    expect(rows()[0]).toBe("✓ Milk: 2 liters · not sent yet");
    await later(UNDO_MS);
    // Its time is up, but it is not saved: it stays in sight.
    expect(rows()[0]).toBe("✓ Milk: 2 liters · not sent yet");
    await answer();
    expect(rows()[0]).toBe("✓ Milk: 2 liters");
    expect(calls("tick")).toHaveLength(1);
    await later(UNDO_MS);
    expect(rows()).toEqual(["Bread", "Pears: Theo Marlowe", "Rice: Your Agent"]);
    const connect = holdLine(true);
    await tick("Bread");
    expect(rows()[0]).toBe("✓ Bread: not sent yet");
    expect(statuses()).toContain("No connection. What you did is sent as soon as there is one: keep this page open.");
    await connect();
    expect(rows()[0]).toBe("✓ Bread");
    expect(document.body.textContent).not.toMatch(/No connection/);
  });

  it.each([["just before the six seconds are up", UNDO_MS - 100], ["long after them", UNDO_MS * 3]])("that is saved %s has its six seconds for Undo from then on", async (_, wait) => {
    show();
    const connect = holdLine(true);
    await tick("Bread");
    await later(wait);
    expect(has("Undo: Bread")).toBe(false);
    await connect();
    await later(UNDO_MS - 1);
    expect(has("Undo: Bread")).toBe(true);
    await later(1);
    expect(rows()).toHaveLength(3);
  });

  it("that is saved after its time leaves at once when somebody else set it, or once shopping is done", async () => {
    show();
    const connect = holdLine(true);
    await tick("Bread");
    edited("bread", { status: "got", gotAt: NOW, gotBy: "kim", timesBought: 1 });
    await later(UNDO_MS * 3);
    expect(rows()[1]).toBe("✓ Bread: not sent yet");
    await connect();
    expect(rows()).toHaveLength(3);
    const answer = holdLine();
    await tick("Milk");
    await press("Show what is Got");
    await press("Done shopping");
    await answer();
    expect(rows()).toEqual(["Pears: Theo Marlowe", "Rice: Your Agent"]);
    expect(has(/Undo/)).toBe(false);
  });

  it("that comes late leaves what somebody wants again on the list, and says so", async () => {
    show();
    const connect = holdLine(true);
    await tick("Milk");
    edited("milk", { amount: "4 liters", version: 2 });
    // The page shows how it is now, not what was ticked.
    expect(rows()[0]).toBe("Milk: 4 liters · Kim Marlowe");
    await connect();
    expect(alerts()[0]).toMatch(/^“Milk” is still to buy: somebody changed it/);
    expect(shop.items.find((one) => one._id === "milk")).toMatchObject({ status: "open" });
  });

  it("that comes late counts all the same when somebody only asked for the thing again", async () => {
    show();
    const connect = holdLine(true);
    await tick("Milk");
    act(() => doneBy(kim, "add", { name: "milk" }));
    await connect();
    expect(alerts()).toEqual([]);
    expect(has(/^Undo/)).toBe(true);
    expect(shop.items.find((one) => one._id === "milk")).toMatchObject({ status: "got", gotBy: "dana" });
  });

  it("of what somebody took off the list says so", async () => {
    show();
    const connect = holdLine(true);
    await tick("Milk");
    elsewhere((items) => items.filter((one) => one._id !== "milk"));
    expect(rows()[0]).toMatch(/^✓ Milk/);
    await connect();
    expect(alerts()[0]).toMatch(/^“Milk” is not on the list any more/);
    expect(rows()[0]).toBe("Bread");
  });

  it("stays while the keyboard is on its row, and goes a moment after it left", async () => {
    // jsdom does not know which focus is that of a keyboard.
    vi.spyOn(HTMLElement.prototype, "matches").mockImplementation(function (this: HTMLElement, selector: string) {
      return selector === ":focus-visible" ? this === document.activeElement : Element.prototype.matches.call(this, selector);
    });
    show();
    box("Bread").focus();
    await act(async () => void fireEvent.click(box("Bread"), { detail: 0 }));
    await later(UNDO_MS * 2);
    expect(rows()[1]).toBe("✓ Bread");
    expect(box("Bread")).toHaveFocus();
    field("name").focus();
    await later(1000);
    expect(rows()).toHaveLength(3);
  });

  it("that was taken back before it was sent is not saved before the second change is", async () => {
    show();
    const answerTick = holdLine();
    await tick("Milk");
    await later(1000);
    const answerUndo = holdLine();
    await tick("Milk");
    await answerTick();
    expect(shop.items.find((one) => one._id === "milk")).toMatchObject({ status: "got" });
    await later(LATE_MS);
    expect(rows()[0]).toBe("Milk: 2 liters · not sent yet");
    expect(leaves()).toBe(false);
    await answerUndo();
    expect(rows()[0]).toBe("Milk: 2 liters · Kim Marlowe");
    expect(leaves()).toBe(true);
    expect(alerts()).toEqual([]);
  });

  it("that is refused goes, with the reason, and leaves no name in the log", async () => {
    show();
    shop.failure = new ConvexError("Access to Food is See: no changes");
    await tick("Milk");
    expect(alerts()).toEqual(["“Milk” is not saved as Got. Access to Food is See: no changes"]);
    expect(rows()[0]).toBe("Milk: 2 liters · Kim Marlowe");
    shop.failure = new Error("Server Error");
    await add("Eggs");
    expect(JSON.stringify(logged.mock.calls)).toMatch(/An Item could not be added/);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Milk|Eggs/);
  });

  it("that is refused on a page from before an update has the button that loads the page again", async () => {
    show();
    shop.failure = new ConvexError(OLD_PAGE);
    await tick("Milk");
    expect(screen.getByRole("button", { name: "Load the page again" })).toBeInTheDocument();
  });

  it("that is refused because the Access is See by now says so there too", async () => {
    show("/food/shopping", theo);
    const connect = holdLine(true);
    await tick("Milk");
    shop.level = "see";
    shop.failure = new ConvexError("Access to Food is See: no changes");
    refresh();
    expect(statuses()).toContain("No connection. What you did is sent as soon as there is one: keep this page open.");
    await connect();
    expect(alerts()).toEqual(["“Milk” is not saved as Got. Access to Food is See: no changes"]);
  });

  it("by somebody else keeps its row in its place too, so that nothing moves under the thumb", async () => {
    show();
    edited("bread", { status: "got", gotAt: NOW, gotBy: "kim", timesBought: 1 });
    expect(rows()).toEqual(["Milk: 2 liters · Kim Marlowe", "✓ Bread: Got by Kim Marlowe", "Pears: Theo Marlowe", "Rice: Your Agent"]);
    // The tap that was meant to get it does not take that back, nor one on what was "Change".
    expect(has("Undo: Bread")).toBe(false);
    await tick("Bread");
    expect(calls("tick")).toEqual([]);
    await later(UNDO_MS);
    expect(rows()).toEqual(["Milk: 2 liters · Kim Marlowe", "Pears: Theo Marlowe", "Rice: Your Agent"]);
  });

  it("does not count on a row that came under the finger that moment", async () => {
    show();
    // jsdom has no layout: each row is 60 pixels high.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { top: 60 * [...document.querySelectorAll("[data-item]")].indexOf(this) } as DOMRect;
    });
    refresh();
    await later(SETTLES_MS);
    elsewhere((items) => items.filter((one) => one._id !== "milk"));
    await tick("Pears");
    expect(calls("tick")).toEqual([]);
    expect(alerts()).toEqual(["The list changed just as you tapped, so that tap did not count. Look at it, then tap again."]);
    // By a key it does: the focus moves along.
    await act(async () => void fireEvent.click(box("Pears"), { detail: 0 }));
    expect(calls("tick")).toHaveLength(1);
    await later(SETTLES_MS);
    await tick("Bread");
    expect(calls("tick")).toHaveLength(2);
  });
});

describe("adding", () => {
  it("shows the Item at once, empties the field for the next one and keeps the keyboard", async () => {
    show();
    const answer = holdLine();
    field("amount").focus();
    await add(" Oat   milk ", "3");
    expect(rows().at(-1)).toBe("Oat milk: 3");
    expect(screen.getByText("5 to buy")).toBeInTheDocument();
    expect([field("name").value, field("amount").value]).toEqual(["", ""]);
    expect(field("name")).toHaveFocus();
    await add("Eggs");
    expect(rows().slice(-2)).toEqual(["Oat milk: 3", "Eggs"]);
    await answer();
    expect(rows().slice(-2)).toEqual(["Oat milk: 3", "Eggs"]);
    expect(statuses()).toContain("“Eggs” is on the list, under Dairy and eggs.");
    await add("Oat cakes");
    expect(statuses()).toContain("“Oat cakes” is on the list.");
    expect(shop.items.filter((one) => one.words === "eggs")).toHaveLength(1);
  });

  it("brings the new row into sight, from under the bar to add with, and only for whoever added it", async () => {
    const seen: HTMLElement[] = [];
    // As in Chromium, it answers with a promise.
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      seen.push(this);
      return Promise.resolve() as unknown as void;
    };
    show();
    const answer = holdLine();
    field("amount").focus();
    await add("Eggs");
    expect(seen.map((one) => one.textContent)).toEqual(["Eggs", ""]);
    // The field, which can be out of sight where the bar scrolls along.
    expect(seen[1]).toBe(field("name"));
    elsewhere((items) => [...items, item("flour", "Flour")]);
    await answer();
    expect(rows()).toHaveLength(6);
    expect(seen).toHaveLength(2);
    expect(logged).not.toHaveBeenCalled();
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it("makes no second line of what is there, and says that its amount was not added", async () => {
    show();
    await add("MILK", "9 liters");
    expect(rows()).toHaveLength(4);
    expect(statuses()).toContain("“MILK” is on the list already. The amount “9 liters” was not added to it.");
    // Not sent yet, and typed again.
    const connect = holdLine(true);
    await add("Eggs");
    await add("eggs");
    expect(calls("add")).toHaveLength(2);
    expect(rows().slice(-1)).toEqual(["Eggs: not sent yet"]);
    // Somebody else was quicker, and theirs is here before the answer is.
    elsewhere((items) => [...items, item("eggs", "Eggs", { addedBy: "kim", listedAt: NOW })]);
    expect(rows().slice(-2)).toEqual(["Rice: Your Agent", "Eggs: Kim Marlowe"]);
    await connect();
    expect(rows()).toHaveLength(5);
  });

  it("puts what was just ticked on the list again", async () => {
    show();
    await tick("Bread");
    await add("Bread", "one more");
    expect(rows().at(-1)).toBe("Bread: one more");
    expect(rows()).toHaveLength(4);
    await later(UNDO_MS);
    expect(rows().at(-1)).toBe("Bread: one more");
  });

  it("puts what was ticked with no connection on the list again, and does not say that it is there", async () => {
    show();
    const connect = holdLine(true);
    await tick("Bread");
    await add("Bread", "one more");
    expect(rows().filter((row) => row.includes("Bread"))).toEqual(["✓ Bread: not sent yet", "Bread: one more · not sent yet"]);
    expect(statuses().join()).not.toMatch(/on the list already/);
    await connect();
    expect(rows().filter((row) => row.includes("Bread"))).toEqual(["Bread: one more"]);
  });

  it("says that it is there when its tick was taken back, or somebody changed it since", async () => {
    show();
    await tick("Bread");
    await later(1000);
    holdLine(true);
    await press("Undo: Bread");
    edited("bread", { status: "open" });
    await add("Bread");
    expect(statuses()).toContain("“Bread” is on the list already.");
    await tick("Milk");
    edited("milk", { amount: "4 liters", version: 2 });
    await add("Milk");
    expect(statuses()).toContain("“Milk” is on the list already.");
    expect(rows()).toHaveLength(4);
  });

  it("gives the typed amount to an Item that has none, and says so once it is saved", async () => {
    show();
    const answer = holdLine();
    await add("bread", "2 loaves");
    expect(statuses()).toContain("“bread” is on the list already.");
    await answer();
    expect(rows()[1]).toBe("Bread: 2 loaves");
    expect(rows()).toHaveLength(4);
    expect(statuses()).toContain("“bread” is on the list already. The amount “2 loaves” was added to it.");
  });

  it("says at once that a Child's amount does not go to the Item of somebody else", async () => {
    show("/food/shopping", theo);
    holdLine();
    await add("bread", "2 loaves");
    expect(statuses()).toContain("“bread” is on the list already. The amount “2 loaves” was not added to it.");
  });

  it("keeps in sight what could not be added when somebody else adds it, to let go of", async () => {
    show();
    shop.failure = new Error("Server Error");
    await add("Eggs");
    elsewhere((items) => [...items, item("eggs", "Eggs", { addedBy: "kim", listedAt: NOW })]);
    expect(rows().slice(-2)).toEqual(["Eggs: Kim Marlowe", "Eggs: Not added"]);
    expect(screen.getByText("5 to buy")).toBeInTheDocument();
    await press("Discard Eggs");
    expect(leaves()).toBe(true);
  });

  it("keeps what could not be added in the list with its reason, to try again or let go", async () => {
    show();
    shop.failure = new ConvexError("The Shopping List has 200 Items, which is the most. Take some off first");
    await add("Eggs", "12");
    expect(rows().at(-1)).toBe("Eggs: 12 · Not added");
    expect(alerts()).toEqual(["“Eggs” was not added. The Shopping List has 200 Items, which is the most. Take some off first"]);
    expect(leaves()).toBe(false);
    await press("Try again: Eggs");
    expect(rows().at(-1)).toBe("Eggs: 12");
    expect(alerts()).toEqual([]);
    expect(leaves()).toBe(true);
    shop.failure = new Error("Server Error");
    await add("Flour");
    // Typed again, it is one line still.
    shop.failure = new Error("Server Error");
    await add("flour");
    expect(rows().slice(-2)).toEqual(["Eggs: 12", "flour: Not added"]);
    await press("Discard flour");
    expect(rows().at(-1)).toBe("Eggs: 12");
    expect(leaves()).toBe(true);
  });

  it("keeps what is typed when the backend would refuse it, and sends nothing", async () => {
    show();
    await add("   ");
    expect(alerts()).toEqual([]);
    await add("x".repeat(81));
    expect(alerts()).toEqual(["An Item's name is at most 80 characters"]);
    expect(field("name").value).toHaveLength(81);
    expect(calls("add")).toEqual([]);
  });
});

describe("the Aisles", () => {
  // The rows with the names of the Aisles between them.
  const lines = () =>
    within(screen.getByRole("list", { name: "To buy" }))
      .getAllByRole("listitem")
      .map((row) => (row.matches(".aisle-head") ? `# ${within(row).getByRole("heading").textContent}` : (row.querySelector(".row-title")?.textContent ?? "a form")));
  const PEARS_FIRST = ["# Fruit and vegetables", "Pears", "# Bread", "Bread", "# Dairy and eggs", "Milk", "# Other", "Rice"];
  const byItself = () => {
    for (const _id of ["milk", "bread", "pears"]) shop.items = shop.items.map((one) => (one._id === _id ? { ...one, aisle: undefined } : one));
  };
  const chip = (name: string) => within(screen.getByRole("group", { name: "Save it in another Aisle" })).getByRole("button", { name });
  const giveTo = (name: string) => act(async () => void fireEvent.click(chip(name)));

  it("stand in the order of the Family, each with its name, and what is in none at the end", () => {
    byItself();
    show();
    expect(lines()).toEqual(PEARS_FIRST);
    cleanup();
    shop.order = ["dairy", "bakery"];
    show();
    expect(lines().filter((line) => line.startsWith("#"))).toEqual(["# Dairy and eggs", "# Bread", "# Fruit and vegetables", "# Other"]);
  });

  it("have no name when all is in one", () => {
    show();
    expect(lines()).toEqual(["Milk", "Bread", "Pears", "Rice"]);
  });

  it("are waited for, so that no row stands elsewhere first", () => {
    byItself();
    shop.answers["shopping:aisles"] = "loading";
    show();
    expect(screen.queryByRole("list", { name: "To buy" })).toBeNull();
    expect(statuses()).toContain("Loading…");
    shop.answers = {};
    refresh();
    expect(lines()).toEqual(PEARS_FIRST);
  });

  it("get a new Item a moment after the last one was added, and it stands at the end until then", async () => {
    byItself();
    show();
    const answer = holdLine();
    await add("Eggs");
    expect(lines().slice(-3)).toEqual(["Rice", "# New on the list", "Eggs"]);
    await answer();
    await later(UNDO_MS - 100);
    // The next one is typed.
    type("name", "App");
    await later(UNDO_MS - 100);
    expect(lines().slice(-3)).toEqual(["Rice", "# New on the list", "Eggs"]);
    await add("Apples");
    expect(lines().slice(-3)).toEqual(["# New on the list", "Eggs", "Apples"]);
    await later(UNDO_MS);
    expect(lines()).toEqual(["# Fruit and vegetables", "Pears", "Apples", "# Bread", "Bread", "# Dairy and eggs", "Milk", "Eggs", "# Other", "Rice"]);
  });

  it("get a new Item that took long to be saved a moment after that, and what is new has one name", async () => {
    byItself();
    show();
    const answer = holdLine();
    elsewhere((items) => [...items, item("lemons", "Lemons", { addedBy: "kim", listedAt: NOW })]);
    await add("Eggs");
    expect(lines().slice(-4)).toEqual(["Rice", "# New on the list", "Lemons", "Eggs"]);
    await later(UNDO_MS * 2);
    await answer();
    await later(UNDO_MS - 100);
    expect(lines().slice(-3)).toEqual(["Rice", "# New on the list", "Eggs"]);
    await later(100);
    expect(lines()).toEqual(["# Fruit and vegetables", "Pears", "Lemons", "# Bread", "Bread", "# Dairy and eggs", "Milk", "Eggs", "# Other", "Rice"]);
  });

  it("keep every row where it is while somebody ticks, whatever the others at home do", async () => {
    byItself();
    show();
    await tick("Bread");
    elsewhere((items) => [...items.map((one) => (one._id === "milk" ? { ...one, aisle: "produce" } : one)), item("eggs", "Eggs", { addedBy: "kim", listedAt: NOW })]);
    shop.order = ["frozen", "dairy"];
    refresh();
    expect(lines()).toEqual([...PEARS_FIRST, "# New on the list", "Eggs"]);
    await later(UNDO_MS - 100);
    await tick("Eggs");
    await later(UNDO_MS - 100);
    expect(lines()).toEqual([...PEARS_FIRST, "# New on the list", "Eggs"]);
    // Bread and Eggs leave, and all comes to its place at that one moment.
    await later(100);
    expect(lines()).toEqual(["# Fruit and vegetables", "Milk", "Pears", "# Other", "Rice"]);
  });

  it("let nothing move by what others do on a phone that is only looked at, until it is looked at again", async () => {
    byItself();
    show();
    elsewhere((items) => [...items, item("eggs", "Eggs", { addedBy: "kim", listedAt: NOW })]);
    await later(UNDO_MS * 3);
    expect(lines()).toEqual([...PEARS_FIRST, "# New on the list", "Eggs"]);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(lines()).toEqual([...PEARS_FIRST.slice(0, 6), "Eggs", ...PEARS_FIRST.slice(6)]);
  });

  it("get what somebody took off and put on again as they get any new Item, and not between the rows", async () => {
    byItself();
    show();
    const pears = shop.items.find(({ _id }) => _id === "pears")!;
    elsewhere((items) => items.filter(({ _id }) => _id !== "pears"));
    expect(lines()).toEqual(PEARS_FIRST.slice(2));
    elsewhere((items) => [...items, { ...pears, version: 3, listedAt: NOW }]);
    expect(lines()).toEqual([...PEARS_FIRST.slice(2), "# New on the list", "Pears"]);
  });

  it("change by one press in the form of the Item, with what is typed there", async () => {
    byItself();
    show();
    await press("Change Rice");
    expect(chip("Other")).toHaveAttribute("aria-pressed", "true");
    const answer = holdLine();
    await giveTo("Cans and dry food");
    await giveTo("Frozen");
    expect(calls("change")).toEqual([{ itemId: "rice", version: 1, name: "Rice", amount: undefined, aisle: "dry" }]);
    await answer();
    expect(lines().slice(-2)).toEqual(["# Cans and dry food", "Rice"]);
    expect(statuses()).toContain("“Rice” is under Cans and dry food.");
    expect(button("Change Rice")).toHaveFocus();
    await press("Change Rice");
    fireEvent.change(screen.getByLabelText("Amount (optional)"), { target: { value: "2 bags" } });
    await giveTo("Frozen");
    expect(calls("change").at(-1)).toMatchObject({ amount: "2 bags", aisle: "frozen" });
    await press("Change Rice");
    fireEvent.change(screen.getByLabelText("Item"), { target: { value: " " } });
    await giveTo("Other");
    expect(calls("change")).toHaveLength(2);
    expect(alerts()).toHaveLength(1);
  });

  it("are put in order by a Parent, who sees it at once, and the list follows when they are done", async () => {
    byItself();
    show();
    await press("Show the order of the Aisles");
    const names = () => screen.getAllByRole("radio").map((radio) => radio.closest("label")!.textContent);
    expect(names()).toHaveLength(10);
    expect(button("Move Fruit and vegetables up")).toHaveAttribute("aria-disabled", "true");
    await press("Move Fruit and vegetables up");
    expect(calls("orderAisles")).toEqual([]);
    const answer = holdLine();
    await press("Move Fruit and vegetables down");
    await press("Move Fruit and vegetables down");
    expect(names().slice(0, 3)).toEqual(["Bread", "Meat and fish", "Fruit and vegetables"]);
    expect(statuses()).toContain("Fruit and vegetables is number 3 of 10.");
    // Somebody else moves another one meanwhile.
    shop.order = ["frozen", ...FIRST_ORDER.filter((aisle) => aisle !== "frozen")];
    refresh();
    await answer();
    expect(names().slice(0, 4)).toEqual(["Frozen", "Bread", "Meat and fish", "Fruit and vegetables"]);
    expect(calls("orderAisles")).toEqual([{ aisle: "produce", before: "meat" }, { aisle: "produce", before: "dairy" }]);
    expect(lines()).toEqual(PEARS_FIRST);
    await press("Hide the order of the Aisles");
    expect(lines().slice(0, 4)).toEqual(["# Bread", "Bread", "# Fruit and vegetables", "Pears"]);
  });

  it("say so when a move is refused, and go to the end as well", async () => {
    show();
    await press("Show the order of the Aisles");
    await act(async () => void fireEvent.click(screen.getByRole("radio", { name: "Bath and body" })));
    await press("Move Bath and body down");
    expect(calls("orderAisles")).toEqual([{ aisle: "care" }]);
    expect(button("Move Bath and body down")).toHaveAttribute("aria-disabled", "true");
    shop.failure = new Error("Server Error");
    await press("Move Bath and body up");
    expect(alerts()).toEqual(["Bath and body did not move. Something went wrong. Try again."]);
    expect(shop.order?.at(-1)).toBe("care");
    expect(screen.getAllByRole("radio").at(-1)).toBeChecked();
  });

  it("are put in order by no Child", () => {
    show("/food/shopping", theo);
    expect(has("Show the order of the Aisles")).toBe(false);
  });
});

describe("what is bought often", () => {
  const often = () => within(screen.getByRole("list", { name: "Buy again" })).queryAllByRole("listitem").map((row) => [...row.querySelectorAll(".item-text > *, button")].map((part) => part.textContent).join(" | "));
  beforeEach(() => {
    shop.items = [...shop.items, item("eggs", "Eggs", { status: "away", timesBought: 9, amount: "12", addedBy: "theo", aisle: "other", listedAt: NOW - 24 * HOUR })];
    edited("tea", { listedAt: NOW - 24 * HOUR });
  });

  it("is one press each, with the last amount, and moves none of its rows and no page", async () => {
    const seen = vi.fn();
    HTMLElement.prototype.scrollIntoView = seen;
    show();
    await later(0);
    await press("Buy again");
    expect(often()).toEqual(["Eggs | 12 | Leave out | Add", "Tea | Leave out | Add"]);
    type("name", "Flo");
    const answer = holdLine();
    button("Add Eggs").focus();
    await press("Add Eggs");
    expect(rows().at(-1)).toBe("Eggs: 12");
    expect(often()).toEqual(["Eggs | 12 | Leave out | On the list", "Tea | Leave out | Add"]);
    expect(button("On the list: Eggs")).toHaveFocus();
    await press("On the list: Eggs");
    await answer();
    await press("On the list: Eggs");
    expect(calls("add")).toEqual([{ name: "Eggs", amount: "12" }]);
    expect(rows().at(-1)).toBe("Eggs: 12");
    // What is typed waits for its own press.
    expect(field("name").value).toBe("Flo");
    expect(seen).not.toHaveBeenCalled();
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    // Opened again, it says how it is by then.
    await press("Buy again");
    await press("Buy again");
    expect(often()).toEqual(["Tea | Leave out | Add"]);
  });

  it("is offered only when there is any, and says when all of it is on the list", async () => {
    shop.items = shop.items.filter(({ _id }) => _id !== "eggs");
    show();
    await later(0);
    await press("Buy again");
    await press("Add Tea");
    await press("Buy again");
    await press("Buy again");
    expect(statuses()).toContain("All that you buy often is on the list.");
    cleanup();
    show();
    await later(0);
    expect(has("Buy again")).toBe(false);
  });

  it("can be added again when it could not be, or was taken off since", async () => {
    show();
    await later(0);
    await press("Buy again");
    shop.failure = new Error("Server Error");
    await press("Add Eggs");
    expect(rows().at(-1)).toBe("Eggs: 12 · Not added");
    await press("Add Eggs");
    expect(rows().filter((row) => row.startsWith("Eggs"))).toEqual(["Eggs: 12"]);
    edited("eggs", { status: "away" });
    expect(has("Add Eggs")).toBe(true);
  });

  it("that somebody left out is found again under it, also when nothing else is offered", async () => {
    edited("eggs", { isLeftOut: true });
    edited("tea", { isLeftOut: true, listedAt: NOW - 400 * 24 * HOUR });
    show();
    await later(0);
    await press("Buy again");
    expect(often()).toEqual([]);
    expect(screen.getByRole("heading", { name: "Left out: 2" })).toBeInTheDocument();
    expect(has("Offer Eggs again")).toBe(false);
    await press("Show what is left out");
    await press("Offer Eggs again");
    expect(calls("leaveOut")).toEqual([{ itemId: "eggs", isLeftOut: false }]);
    // It stays under the finger until this is opened anew.
    expect(button("Leave out Eggs")).toBeInTheDocument();
    await press("Buy again");
    await press("Buy again");
    expect(often()).toEqual(["Eggs | 12 | Leave out | Add"]);
    expect(screen.getByRole("heading", { name: "Left out: 1" })).toBeInTheDocument();
    cleanup();
    // It is Theo's to change, and the tea is not.
    edited("eggs", { isLeftOut: true });
    show("/food/shopping", theo);
    await later(0);
    await press("Buy again");
    expect(screen.getByRole("heading", { name: "Left out: 1" })).toBeInTheDocument();
  });

  it("is left out for good by one press, with the way back in its place", async () => {
    show();
    await later(0);
    await press("Buy again");
    const answer = holdLine();
    button("Leave out Eggs").focus();
    await press("Leave out Eggs");
    expect(often()[0]).toBe("Eggs | Not offered any more | Offer again | Add");
    expect(button("Offer Eggs again")).toHaveFocus();
    await answer();
    expect(calls("leaveOut")).toEqual([{ itemId: "eggs", isLeftOut: true }]);
    await press("Offer Eggs again");
    expect(often()[0]).toBe("Eggs | 12 | Leave out | Add");
    expect(calls("leaveOut").at(-1)).toEqual({ itemId: "eggs", isLeftOut: false });
    shop.failure = new Error("Server Error");
    await press("Leave out Eggs");
    expect(often()[0]).toBe("Eggs | 12 | Leave out | Add");
    expect(alerts()).toEqual(["“Eggs” is still offered. Something went wrong. Try again."]);
  });

  it("has no way back in its place where somebody else left it out before, but under what is left out", async () => {
    show();
    await later(0);
    await press("Buy again");
    act(() => doneBy(kim, "leaveOut", { itemId: "eggs", isLeftOut: true }));
    const answer = holdLine();
    button("Leave out Eggs").focus();
    await press("Leave out Eggs");
    // Whose it was is not known yet, so nothing is undone.
    expect(button("Offer Eggs again")).toHaveAttribute("aria-disabled", "true");
    await press("Offer Eggs again");
    await answer();
    expect(often()[0]).toBe("Eggs | Not offered any more | Left out | Add");
    expect(button("Left out: Eggs")).toHaveFocus();
    await press("Left out: Eggs");
    expect(calls("leaveOut")).toEqual([{ itemId: "eggs", isLeftOut: true }]);
    await press("Buy again");
    await press("Buy again");
    await press("Show what is left out");
    await press("Offer Eggs again");
    expect(shop.items.find(({ _id }) => _id === "eggs")).not.toHaveProperty("isLeftOut", true);
  });

  it("is offered again also when somebody else was quicker to want that", async () => {
    show();
    await later(0);
    await press("Buy again");
    await press("Leave out Eggs");
    act(() => doneBy(kim, "leaveOut", { itemId: "eggs", isLeftOut: false }));
    await press("Offer Eggs again");
    expect(often()[0]).toBe("Eggs | 12 | Leave out | Add");
    await press("Leave out Eggs");
    expect(calls("leaveOut").at(-1)).toEqual({ itemId: "eggs", isLeftOut: true });
  });

  it("lets a Child leave out what they put on the list last, and is asked for at Suggest", async () => {
    show("/food/shopping", theo);
    await later(0);
    await press("Buy again");
    expect(often()).toEqual(["Eggs | 12 | Leave out | Add", "Tea | Add"]);
    cleanup();
    shop.level = "suggest";
    show("/food/shopping", theo);
    await later(0);
    await press("Buy again");
    await press("Ask for Tea");
    expect(often()[1]).toBe("Tea | Asked");
    expect(statuses()).toContain("“Tea” waits for a Parent's yes, as a Proposal.");
    cleanup();
    shop.level = "see";
    show("/food/shopping", theo);
    await later(0);
    expect(has("Buy again")).toBe(false);
  });

  it("says why it did not load, and is asked for anew the next time", async () => {
    show();
    await later(0);
    shop.answers["shopping:again"] = new Error("Server Error");
    await press("Buy again");
    expect(alerts()).toEqual(["What you buy often could not load. Something went wrong. Try again."]);
    expect(button("Buy again")).toHaveAttribute("aria-expanded", "false");
    shop.answers = {};
    const answer = holdLine();
    await press("Buy again");
    expect(statuses()).toContain("Loading…");
    await answer();
    await later(0);
    expect(often()).toHaveLength(2);
    // Nor does it show the answer of the last time meanwhile.
    await press("Buy again");
    holdLine();
    await press("Buy again");
    expect(often()).toEqual([]);
    expect(statuses()).toContain("Loading…");
  });
});

describe("what an Agent put there in one go", () => {
  const byTheosAgent = (count: number, ago = 5.5 * 60_000) => Array.from({ length: count }, (_, i) => item(`agent-${i}`, `Thing ${i}`, { addedBy: "theo", byAgent: true, aisle: "other", listedAt: NOW - ago + i / 100 }));
  const AGENT = `${theo.name}'s Agent`;
  const PUT = `${AGENT} put 43 Items on the list, 5 min ago.`;

  it("leaves the list with one press, after a question, but for what somebody changed since", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    // Some were on the list before, so they are at a later version.
    shop.items = [...shop.items, ...byTheosAgent(43).map((one, i) => ({ ...one, version: 1 + (i % 3) }))];
    show();
    expect(screen.getByText(PUT)).toBeVisible();
    await press("Take these 43 off");
    expect(confirm).toHaveBeenCalledWith(`Take 43 Items of ${AGENT} off the Shopping List, for everyone? Also those that somebody changed or asked for since, or that Meals on the plan need.`);
    expect(calls("takeBack")).toEqual([]);
    const go = holdLine();
    await press("Take these 43 off");
    expect(button("Taking them off…")).toHaveAttribute("aria-disabled", "true");
    await press("Taking them off…");
    elsewhere((items) => items.map((one) => (one._id === "agent-7" ? { ...one, amount: "2", version: 9 } : one)));
    await go();
    expect(calls("takeBack")).toHaveLength(1);
    expect(statuses()).toContain(`42 Items of ${AGENT} left the list. Somebody got, changed or took off the other 1 since, or asked for it too.`);
    expect(rows()).toHaveLength(5);
    expect(screen.queryByText(/on the list, /)).toBeNull();
  });

  it("is still there when that is refused, with the reason", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    shop.items = byTheosAgent(12);
    show();
    shop.failure = new ConvexError("Only a Member with Act in Food can do that");
    await press("Take these 12 off");
    expect(alerts()).toEqual([`The Items of ${AGENT} are still on the list. Only a Member with Act in Food can do that`]);
    expect(rows()).toHaveLength(12);
  });

  it("is still on its way on another page and back, and is asked about at a sign-out and by the browser", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    shop.items = byTheosAgent(12);
    const router = show();
    expect(leaves()).toBe(true);
    const go = holdLine();
    await press("Take these 12 off");
    expect(leaves()).toBe(false);
    await act(async () => void router.navigate("/more"));
    await press("Sign out");
    expect(screen.getByRole("main")).toHaveTextContent("What an Agent put on the Shopping List is not off it yet.");
    expect(signOut).not.toHaveBeenCalled();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/food/shopping");
    expect(button("Taking them off…")).toHaveAttribute("aria-disabled", "true");
    await press("Taking them off…");
    await go();
    expect(calls("takeBack")).toHaveLength(1);
    expect(statuses()).toContain(`12 Items of ${AGENT} left the list.`);
    expect(leaves()).toBe(true);
  });

  it("is said to nobody who may not take it off, and not for a few", () => {
    shop.items = byTheosAgent(43).map((one) => ({ ...one, addedBy: "kim" }));
    show("/food/shopping", theo);
    expect(screen.queryByRole("button", { name: /off$/ })).toBeNull();
    cleanup();
    shop.items = byTheosAgent(9);
    show();
    expect(screen.queryByRole("button", { name: /off$/ })).toBeNull();
  });

  it("does not come above the rows while somebody ticks", async () => {
    show();
    await tick("Milk");
    elsewhere((items) => [...items, ...byTheosAgent(43)]);
    expect(screen.queryByText(PUT)).toBeNull();
    await later(UNDO_MS + 1000);
    expect(screen.getByText(PUT)).toBeVisible();
  });
});

describe("done shopping", () => {
  it("takes what is Got off the list, with what was ticked a moment ago, and says how many", async () => {
    show();
    await tick("Bread");
    await press("Show what is Got");
    const answer = holdLine();
    await press("Done shopping");
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    await press("Saving…");
    await answer();
    expect(calls("done")).toHaveLength(1);
    expect(calls("done")[0]).toEqual({ itemIds: expect.arrayContaining(["bread", "soap"]) });
    expect(statuses()).toContain("2 Items left the list.");
    expect(document.body.textContent).not.toMatch(/Got: /);
    expect(rows()).toHaveLength(3);
  });

  it("takes along what is ticked but not sent yet", async () => {
    show();
    await press("Show what is Got");
    const answer = holdLine();
    await tick("Bread");
    await press("Done shopping");
    await answer();
    expect(statuses()).toContain("2 Items left the list.");
    expect(rows()).toHaveLength(3);
    expect(shop.items.find((one) => one._id === "bread")).toMatchObject({ status: "away", timesBought: 1 });
  });

  it("that fails says so and leaves all there", async () => {
    show();
    await press("Show what is Got");
    shop.failure = new Error("Server Error");
    await press("Done shopping");
    expect(alerts()).toEqual(["What is Got did not leave the list. Something went wrong. Try again."]);
    expect(rows("Got")).toHaveLength(1);
    expect(has("Done shopping")).toBe(true);
  });
});

describe("changing an Item", () => {
  it("opens in the place of its row, saves, and gives the focus back", async () => {
    show();
    await press("Change Bread");
    const form = within(screen.getByRole("form", { name: "Change Bread" }));
    expect(form.getByLabelText("Item")).toHaveFocus();
    fireEvent.change(form.getByLabelText("Amount (optional)"), { target: { value: "2 loaves" } });
    expect(leaves()).toBe(false);
    const answer = holdLine();
    for (let i = 0; i < 2; i++) await act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Change Bread" })));
    await answer();
    expect(calls("change")).toEqual([{ itemId: "bread", version: 1, name: "Bread", amount: "2 loaves" }]);
    expect(rows()[1]).toBe("Bread: 2 loaves");
    expect(statuses()).toContain("“Bread” is saved.");
    expect(button("Change Bread")).toHaveFocus();
    expect(leaves()).toBe(true);
  });

  it("takes it off the list", async () => {
    show();
    await press("Change Bread");
    const answer = holdLine();
    await press("Take it off the list");
    expect(calls("takeOff")).toEqual([{ itemId: "bread", version: 1, listedAt: expect.any(Number) }]);
    // The list can have it before the answer is here: that is no news from somebody else.
    const { items } = shop;
    elsewhere((all) => all.filter((one) => one._id !== "bread"));
    expect(alerts()).toEqual([]);
    elsewhere(() => items);
    await answer();
    expect(rows()).toHaveLength(3);
    expect(statuses()).toContain("“Bread” is off the list.");
  });

  it("leaves it there when somebody asked for it while the form was open, until it is opened again", async () => {
    show();
    await press("Change Bread");
    act(() => doneBy(kim, "add", { name: "bread" }));
    await press("Take it off the list");
    expect(alerts()).toEqual(["Somebody asked for this Item since, so it stays on the list. Look at it again"]);
    await press("Cancel");
    expect(rows()).toHaveLength(4);
    await press("Change Bread");
    await press("Take it off the list");
    expect(rows()).toHaveLength(3);
  });

  it("holds what is typed when somebody changes the Item meanwhile, and starts again from that when asked", async () => {
    show();
    await press("Change Bread");
    const form = within(screen.getByRole("form", { name: "Change Bread" }));
    fireEvent.change(form.getByLabelText("Amount (optional)"), { target: { value: "2 loaves" } });
    edited("bread", { amount: "a big one", version: 2 });
    expect(alerts()[0]).toMatch(/^This Item was changed while you were editing it/);
    expect(form.getByLabelText("Amount (optional)")).toHaveValue("2 loaves");
    expect(form.getByRole("group", { name: "The Item as it is now" })).toHaveTextContent("Bread · a big one");
    await press("Load the current version");
    expect(form.getByLabelText("Amount (optional)")).toHaveValue("a big one");
  });

  it("stays when somebody got the Item meanwhile, and says so", async () => {
    show();
    await press("Change Bread");
    edited("bread", { status: "got", gotAt: NOW, gotBy: "kim" });
    expect(screen.getByRole("form", { name: "Change Bread" })).toHaveTextContent("“Bread” is not to buy any more");
    expect(has("Save")).toBe(false);
    await later(UNDO_MS * 2);
    expect(screen.getByRole("form", { name: "Change Bread" })).toBeInTheDocument();
    await press("Cancel");
    // Its row is there as Got for the moment that the focus takes to leave it.
    await later(1000);
    expect(rows()).toHaveLength(3);
  });

  it("stays when somebody took the Item off meanwhile, which leaves no row behind", async () => {
    show();
    await press("Change Bread");
    elsewhere((items) => items.filter((one) => one._id !== "bread"));
    expect(screen.getByRole("form", { name: "Change Bread" })).toHaveTextContent("What you wrote is not saved.");
    await press("Cancel");
    expect(rows()).toHaveLength(3);
  });

  it("is one at a time: what is typed about one stays when another is pressed", async () => {
    show();
    await press("Change Bread");
    await press("Change Milk");
    const form = within(screen.getByRole("form", { name: "Change Milk" }));
    fireEvent.change(form.getByLabelText("Amount (optional)"), { target: { value: "1 liter" } });
    await press("Change Bread");
    expect(alerts()).toEqual(["Save or cancel what you wrote about “Milk” first."]);
    expect(form.getByLabelText("Amount (optional)")).toHaveValue("1 liter");
  });
});

describe("what is not saved", () => {
  it("waits when the Member looks at another page, and goes on being sent", async () => {
    const router = show();
    type("name", "Flo");
    const connect = holdLine(true);
    await tick("Milk");
    await act(() => router.navigate("/more"));
    await act(() => router.navigate("/food/shopping"));
    expect(field("name").value).toBe("Flo");
    expect(rows()[0]).toBe("✓ Milk: 2 liters · not sent yet");
    await act(() => router.navigate("/more"));
    await connect();
    expect(shop.items.find((one) => one._id === "milk")).toMatchObject({ status: "got" });
  });

  it("is said to be on its way only while something is", async () => {
    show();
    type("name", "Flo");
    const connect = holdLine(true);
    const IDLE = "No connection. What you see here may be out of date.";
    const WAITS = "No connection. What you did is sent as soon as there is one: keep this page open.";
    expect(statuses()).toContain(IDLE);
    await press("Change Bread");
    fireEvent.change(screen.getByLabelText("Amount (optional)"), { target: { value: "2 loaves" } });
    expect(statuses()).toContain(IDLE);
    await press("Save");
    expect(statuses()).toContain(WAITS);
    await connect();
    shop.failure = new Error("Server Error");
    await add("Flour");
    holdLine(true);
    // It was not added, and is not sent by itself.
    expect(statuses()).toContain(IDLE);
    await press("Try again: Flour");
    expect(statuses()).toContain(WAITS);
  });

  it("is asked about at a sign-out, and is nothing that the page leaves behind", async () => {
    const router = show();
    const connect = holdLine(true);
    await tick("Milk");
    await add("Eggs");
    expect(leaves()).toBe(false);
    await press("Sign out");
    expect(screen.getByText(/What you wrote about a new Item is not saved\. A tick on the Shopping List is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/food/shopping");
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/Milk|Eggs/);
    await press("Sign out");
    await press("Sign out and lose it");
    expect(signOut).toHaveBeenCalled();
    // The browser does not ask once more, and a late answer says nothing to whoever
    // is at the device by then.
    expect(leaves()).toBe(true);
    await connect();
    expect(document.body.textContent).not.toMatch(/Milk|Eggs/);
  });
});

describe("in the shop", () => {
  it("keeps the screen on while the Member wants it, also after the page was out of sight", async () => {
    let release = () => {};
    const lock = { release: vi.fn(async () => {}), addEventListener: (_: string, heard: () => void) => (release = heard) };
    const request = vi.fn(async () => lock);
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    show();
    expect(request).not.toHaveBeenCalled();
    await act(async () => void fireEvent.click(screen.getByLabelText("Keep the screen on")));
    expect(request).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toMatch(/does not keep it on/);
    act(() => release());
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => void fireEvent.click(screen.getByLabelText("Keep the screen on")));
    expect(lock.release).toHaveBeenCalledTimes(1);
    // One that comes after the Member changed their mind is let go.
    let give = () => {};
    request.mockReturnValueOnce(new Promise((resolve) => (give = () => resolve(lock))));
    for (let i = 0; i < 2; i++) await act(async () => void fireEvent.click(screen.getByLabelText(/Keep the screen on/)));
    await act(async () => give());
    expect(lock.release).toHaveBeenCalledTimes(2);
    // One that the device refuses.
    request.mockRejectedValue(new Error("low battery"));
    await act(async () => void fireEvent.click(screen.getByLabelText(/Keep the screen on/)));
    expect(screen.getByText("This device does not keep it on now.")).toBeInTheDocument();
    Reflect.deleteProperty(navigator, "wakeLock");
  });

  it("offers no such thing where the browser cannot, and says that the page does not open without a connection", () => {
    show();
    expect(screen.queryByLabelText("Keep the screen on")).toBeNull();
    expect(screen.getByText(/without a connection it does not open yet/)).toBeInTheDocument();
  });
});
