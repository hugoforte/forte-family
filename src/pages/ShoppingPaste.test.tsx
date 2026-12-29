import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OLD_PAGE } from "../../convex/lib/shopping";
import { MAX_OPEN_ITEMS } from "../../convex/lib/shoppingRules";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { doneBy, edited, holdLine, item, refresh, shop, startShop } from "../test/shoppingBackend";
import { dana, kim, theo } from "../test/taskBackend";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/shoppingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const box = () => screen.getByRole("textbox", { name: "Your list, one Item a line" }) as HTMLTextAreaElement;
const paste = (...lines: string[]) => fireEvent.change(box(), { target: { value: lines.join("\n") } });
const send = () => act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Paste a list" })));
const texts = (list: string) => screen.queryAllByRole("list", { name: list }).flatMap((ul) => within(ul).getAllByRole("listitem").map((row) => [...(row.querySelector(".task-text") ?? row).childNodes].map((part) => part.textContent).join(list === "Left out" ? "" : ": ")));
const comes = () => texts("What comes on the list");
const calls = (name: string) => shop.calls.filter(([called]) => called === `shopping:${name}`).map(([, args]) => args);
const statuses = () => screen.queryAllByRole("status").map((status) => status.textContent);
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const onIt = () => shop.items.filter(({ status }) => status === "open").map(({ name, amount }) => (amount ? `${name}: ${amount}` : name));

function show(at = "/food/paste", viewer = dana) {
  shop.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  signOut.mockReset();
  startShop([item("milk", "Milk"), item("tea", "Tea", { status: "away", timesBought: 5, version: 4 })]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a pasted list", () => {
  it("is reached from the Shopping List, by a Child too, and leads back", async () => {
    const router = show("/food/shopping", theo);
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Paste a list" })));
    expect(router.state.location.pathname).toBe("/food/paste");
    expect(screen.getByRole("link", { name: /Back to.*Shopping List/ })).toHaveAttribute("href", "/food/shopping");
    paste("Eggs");
    await send();
    expect(onIt()).toEqual(["Milk", "Eggs"]);
  });

  it("shows what comes of each line before anything is sent, and which ones do not come", async () => {
    show();
    expect(button("Put them on the list")).toHaveAttribute("aria-disabled", "true");
    await send();
    paste("- 2 l oat drink", "", "MILK", "[x] Soap", "Bread, 2", "bread", "7 Up", "x".repeat(81));
    expect(comes()).toEqual(["oat drink: 2 l · Without “-”", "Bread: 2", "7 Up"]);
    expect(statuses()).toContain("3 Items");
    expect(screen.getByRole("heading", { name: "5 lines left out" })).toBeInTheDocument();
    expect(texts("Left out")).toEqual([
      "2 lines that are on the list already, or above: line 3 “MILK”, line 6 “bread”. What is there stays as it is.",
      "1 line ticked already: line 4 “Soap”.",
      expect.stringMatching(/^1 line with more than 80 characters: line 8 “x+…” \(81\)\. Make it shorter to bring it in\.$/),
      "1 line without a word.",
    ]);
    expect(shop.calls).toEqual([]);
    const answer = holdLine();
    await send();
    await send();
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    // What is written now would be gone with the answer.
    expect(box()).toHaveAttribute("readonly");
    await answer();
    // Milk too, by its name on the list: this Member counts on it now.
    expect(calls("bringIn")).toEqual([{ items: [{ name: "oat drink", amount: "2 l" }, { name: "Bread", amount: "2" }, { name: "7 Up" }, { name: "Milk" }] }]);
    expect(onIt().sort()).toEqual(["7 Up", "Bread: 2", "Milk", "oat drink: 2 l"]);
    expect(statuses()).toContain("3 Items came on the list. 1 was there already.");
    expect(box().value).toBe("");
    expect(leaves()).toBe(true);
  });

  it("brings its amount to what has none, on the list or further up in it, and says so before", async () => {
    startShop([item("milk", "Milk"), item("rice", "Rice", { addedBy: "theo" }), item("tea", "Tea", { amount: "a tin" })]);
    show();
    paste("Milk, 3", "Milk, 4", "Tea, 5", "Eggs", "eggs, 12");
    expect(comes()).toEqual(["Eggs: 12", "Milk: 3 · on the list already, gets this amount"]);
    expect(statuses()).toContain("1 Item, and an amount for 1 that is there already");
    expect(texts("Left out")).toEqual(["2 lines that are on the list already, or above: line 2 “Milk, 4”, line 3 “Tea, 5”. What is there stays as it is."]);
    await send();
    expect(calls("bringIn")).toEqual([{ items: [{ name: "Eggs", amount: "12" }, { name: "Milk", amount: "3" }, { name: "Tea", amount: "5" }] }]);
    expect(onIt().sort()).toEqual(["Eggs: 12", "Milk: 3", "Rice", "Tea: a tin"]);
    expect(statuses()).toContain("1 Item came on the list. 1 that was there got its amount. 1 was there already.");
    // What was there before stays, with it.
    await press("Take it back");
    expect(onIt().sort()).toEqual(["Milk: 3", "Rice", "Tea: a tin"]);
    // Nothing but an amount is something to send too.
    paste("rice, 2 bags");
    await press("Put the amount on the list");
    expect(onIt()).toContain("Rice: 2 bags");
    expect(statuses()).toContain("No Item came on the list. 1 that was there got its amount.");
  });

  it("brings its amount too for what somebody got while it was on its way", async () => {
    startShop([item("tea", "Tea", { amount: "a tin" }), item("milk", "Milk", { amount: "2 l" })]);
    show();
    paste("Eggs", "tea", "Tea, 5", "Tea, 6", "Milk");
    const answer = holdLine();
    await send();
    act(() => ["tea", "milk"].forEach((id) => edited(id, { status: "got", gotAt: Date.now(), gotBy: "kim" })));
    await answer();
    // As it is written there, and no amount for what has none there.
    expect(onIt().sort()).toEqual(["Eggs", "Milk", "Tea: 5"]);
    expect(statuses()).toContain("3 Items came on the list.");
    await press("Take them back");
    expect(onIt()).toEqual([]);
  });

  it("brings no amount to what a Child may not change", () => {
    show("/food/paste", theo);
    paste("milk, 3");
    expect(comes()).toEqual([]);
    expect(texts("Left out")).toHaveLength(1);
  });

  it("knows what was ticked on this page and is not sent yet as Got", async () => {
    const router = show("/food/shopping");
    holdLine(true);
    await act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: "Got: Milk" })));
    await act(() => router.navigate("/food/paste"));
    paste("Milk");
    expect(comes()).toEqual(["Milk"]);
  });

  it("waits until it is known what is on the list", async () => {
    shop.answers["shopping:list"] = "loading";
    show();
    paste("Milk", "Eggs");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await send();
    expect(calls("bringIn")).toEqual([]);
    shop.answers = {};
    refresh();
    expect(button("Put 1 Item on the list")).toHaveAttribute("aria-disabled", "false");
  });

  it("says for how many there is no room, and keeps the text for them", async () => {
    startShop(Array.from({ length: MAX_OPEN_ITEMS - 2 }, (_, i) => item(`i${i}`, `Item ${i}`)));
    show();
    paste("Eggs", "Tea", "Rice");
    expect(comes()).toEqual(["Eggs", "Tea"]);
    expect(texts("Left out")).toEqual([`1 line at the end, because the Shopping List has at most ${MAX_OPEN_ITEMS} Items: line 3 “Rice”.`]);
    // Somebody was quicker, and this page did not know it yet.
    const answer = holdLine();
    await send();
    shop.items = [...shop.items, item("eggs", "Eggs"), item("flour", "Flour")];
    await answer();
    expect(statuses()).toContain("No Item came on the list. 1 was there already. For 2 there was no room. Your list is still here.");
    expect(box().value).toBe("Eggs\nTea\nRice");
    expect(has(/back$/)).toBe(false);
  });

  it("is taken back by one press, but for what somebody got, changed or took off since", async () => {
    show();
    paste("Eggs", "Tea", "Rice");
    await send();
    const eggs = shop.items.find((one) => one.name === "Eggs")!;
    edited(eggs._id, { status: "got", gotAt: Date.now(), gotBy: "kim" });
    const answer = holdLine();
    await press("Take them back");
    await press("One moment…");
    expect(leaves()).toBe(false);
    await answer();
    expect(calls("takeBack")).toHaveLength(1);
    expect(onIt()).toEqual(["Milk"]);
    expect(shop.items.find((one) => one._id === "tea")).toMatchObject({ status: "away", timesBought: 5 });
    expect(statuses()).toContain("2 Items of your list are off the Shopping List again. Somebody got, changed or took off the other 1 since, or asked for it too.");
    expect(has("Take them back")).toBe(false);
  });

  it("leaves what somebody asked for since, whether they typed it or brought a list of their own", async () => {
    show();
    paste("Eggs", "Tea", "Rice");
    await send();
    act(() => {
      doneBy(kim, "add", { name: "eggs" });
      doneBy(theo, "bringIn", { items: [{ name: "Rice" }] });
    });
    await press("Take them back");
    expect(onIt().sort()).toEqual(["Eggs", "Milk", "Rice"]);
    expect(statuses()).toContain("1 Item of your list is off the Shopping List again. Somebody got, changed or took off the other 2 since, or asked for them too.");
  });

  it("can still be taken back after a look at the Shopping List", async () => {
    show();
    paste("Eggs");
    await send();
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Go to the Shopping List" })));
    expect(statuses()).toContain("1 Item came on the list.");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Paste a list" })));
    expect(statuses()).not.toContain("1 Item came on the list.");
    await press("Take it back");
    expect(statuses()).toContain("1 Item of your list is off the Shopping List again.");
    expect(onIt()).toEqual(["Milk"]);
  });

  it("that is refused stays, with the reason, and names nothing in the log", async () => {
    show();
    paste("Eggs");
    shop.failure = new ConvexError("Access to Food is See: no changes");
    await send();
    expect(alerts()).toEqual(["Your list is not on the Shopping List. Access to Food is See: no changes"]);
    expect(box().value).toBe("Eggs");
    shop.failure = new ConvexError(OLD_PAGE);
    await send();
    expect(screen.getByRole("button", { name: "Load the page again" })).toBeInTheDocument();
    await send();
    expect(alerts()).toEqual([]);
    shop.failure = new Error("Server Error");
    await press("Take it back");
    expect(alerts()).toEqual(["Your list is not taken back. Something went wrong. Try again."]);
    await press("Take it back");
    expect(onIt()).toEqual(["Milk"]);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Eggs/);
  });

  it("waits for a Member who looks at another page, and goes on being sent without a connection", async () => {
    const router = show();
    paste("Eggs", "Rice");
    await act(() => router.navigate("/more"));
    expect(leaves()).toBe(false);
    await press("Sign out");
    expect(screen.getByText(/What you wrote about a list of Items is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/food/paste");
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/Eggs|Rice/);
    const connect = holdLine(true);
    await send();
    expect(statuses()).toContain("No connection. Your list goes on the Shopping List as soon as there is one: keep this page open.");
    await act(() => router.navigate("/more"));
    await connect();
    expect(onIt()).toEqual(["Milk", "Eggs", "Rice"]);
    expect(leaves()).toBe(true);
  });

  it("is for a Member with Act", () => {
    shop.level = "suggest";
    show("/food/paste", theo);
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText("Only a Member with Act in Food brings in a list.")).toBeInTheDocument();
    cleanup();
    show("/food/shopping", theo);
    expect(screen.queryByRole("link", { name: "Paste a list" })).toBeNull();
    cleanup();
    shop.level = "off";
    show("/food/paste", theo);
    expect(alerts()).toEqual(["No Access to Food"]);
  });
});
