import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { agenda, elsewhere, holdLine, set, startAgenda, stored } from "../test/meetingBackend";
import { dana, kim, mia, theo } from "../test/taskBackend";
import type { Days } from "./openAgenda";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/meetingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => device.timeZone }));
const device = vi.hoisted(() => ({ timeZone: "America/Chicago" }));

// Saturday, January 9, at 9 in the morning in Chicago.
const NOW = Date.UTC(2027, 0, 9, 15);
const SUNDAYS = { weekday: 0, minutes: 17 * 60, timeZone: "America/Chicago", leftOut: [], version: 3 } as unknown as Days;

const button = (name: string | RegExp, within_: HTMLElement = document.body) => within(within_).getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const press = (name: string | RegExp, within_?: HTMLElement) => act(async () => void fireEvent.click(button(name, within_)));
const field = () => screen.getByRole("textbox", { name: "What do you want to talk about?" }) as HTMLTextAreaElement;
const type = (value: string, into: HTMLElement = field()) => fireEvent.change(into, { target: { value } });
const FIRST_OF = { child: "Between you and the Parents", parent: "For the Parents first" };
// What the rows of a list say.
const rows = (list = "On the agenda") => screen.queryAllByRole("list", { name: list }).flatMap((ul) => [...ul.querySelectorAll(".item-text")].map((text) => [...text.children].map((part) => part.textContent).join(": ")));
const rowOf = (text: string) => screen.getByText(text).closest("li")!;
const options = async (text: string) => {
  await press("Options", rowOf(text));
  return within(within(rowOf(text)).getByRole("group", { name: "Options" })).getAllByRole("button").map((one) => one.textContent);
};
const calls = (name: string) => agenda.calls.filter(([called]) => called === `meetings:${name}`).map(([, args]) => args);
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
const statuses = () => screen.queryAllByRole("status").map((status) => status.textContent);

function show(viewer = theo, at = "/meetings") {
  agenda.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

const ITEMS = [
  stored("a", "A later bedtime", { addedBy: "mia" }),
  stored("b", "Who feeds the cat", { addedBy: "theo" }),
  stored("c", "The trip in June", { addedBy: "dana" }),
  stored("d", "Something at school", { addedBy: "theo", shownTo: "parents" }),
  stored("e", "About my sister", { addedBy: "mia", shownTo: "parents" }),
  stored("f", "The noise at night", { addedBy: "mia", shownTo: "parents", status: "apart" }),
  stored("g", "Pocket money", { addedBy: "theo", status: "talked" }),
];

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  signOut.mockReset();
  device.timeZone = "America/Chicago";
  startAgenda(ITEMS, { days: SUNDAYS });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the agenda", () => {
  it("shows what everyone wrote without a name, and only to the writer that it is theirs", () => {
    show();
    expect(rows()).toEqual(["A later bedtime", "Who feeds the cat: Yours: the others see no name", "The trip in June"]);
    expect(document.body.textContent).not.toMatch(/Mia|Dana|school|sister|noise|Pocket/);
  });

  it("is found under More", () => {
    show();
    expect(document.querySelector(".shell")).toHaveAttribute("data-area", "meetings");
    expect(screen.getByRole("link", { name: /Back to.*More/ })).toHaveAttribute("href", "/more");
  });

  it("says that it is empty", () => {
    startAgenda([]);
    show();
    expect(screen.getByText("Nothing yet.")).toBeInTheDocument();
  });

  it.each([
    ["a Child with something there", theo, FIRST_OF.child],
    ["a Child with nothing there", { ...theo, _id: "ivy" } as typeof theo, FIRST_OF.child],
    ["a Parent", dana, FIRST_OF.parent],
  ])("keeps what is between somebody and the Parents behind a button that says nothing of it, for %s", (_, viewer, name) => {
    show(viewer);
    const button_ = button(`Show: ${name}`);
    expect(button_.closest(".section")!.textContent).toBe(`${name}Show`);
    expect(document.body.textContent).not.toMatch(/school|sister|noise/);
  });

  it("shows a Child there only what they wrote themselves", async () => {
    show();
    await press(`Show: ${FIRST_OF.child}`);
    expect(rows("The Parents first")).toEqual(["Something at school: Yours: the Parents see that it is from you"]);
    expect(document.body.textContent).not.toMatch(/sister|noise/);
  });

  it("shows a Parent there who wrote it, and no name of what a Parent took out", async () => {
    show(dana);
    await press(`Show: ${FIRST_OF.parent}`);
    expect(rows("The Parents first")).toEqual(["Something at school: From Theo Marlowe", "About my sister: From Mia Marlowe", "The noise at night: Taken out of the Meeting, to talk about it first"]);
  });

  it("asks for what was talked about only when somebody opens it", async () => {
    show();
    expect(agenda.asked).toContain("meetings:agenda");
    expect(agenda.asked).not.toContain("meetings:talked");
    await press("Show: Talked about");
    expect(rows("Talked about")).toEqual(["Pocket money: Yours: the others see no name"]);
    await press("Hide: Talked about");
    expect(document.body.textContent).not.toMatch(/Pocket/);
  });

  it("says why it cannot be shown", () => {
    set({ level: "off" });
    show();
    expect(alerts()).toEqual(["No Access to Meetings"]);
  });
});

describe("to write something", () => {
  it("takes one line and one press, and shows it without a name", async () => {
    show();
    type("More  dogs\nin the park ");
    await press("Add it for everyone");
    expect(calls("add")).toEqual([{ text: "More dogs in the park", shownTo: "everyone" }]);
    expect(rows()).toContain("More dogs in the park: Yours: the others see no name");
    expect(statuses()).toEqual(["It is on the agenda. Everyone sees it, without your name."]);
    expect(field().value).toBe("");
  });

  it("for the Parents first says who sees it, and puts it nowhere else on the page", async () => {
    show();
    type("A word with you");
    await press("Add it for the Parents first");
    expect(calls("add")).toEqual([{ text: "A word with you", shownTo: "parents" }]);
    expect(rows()).not.toContain("A word with you");
    expect(statuses()).toEqual(["It is with the Parents. Nobody else sees it."]);
    // The next one who looks at this phone does not read it.
    expect(document.body.textContent).not.toMatch(/A word with you/);
  });

  it("says before, at each button, who sees it and what they may still guess", () => {
    show();
    expect(button("Add it for everyone")).toHaveAccessibleDescription(/no name\. They may still guess whose it is/);
    expect(button("Add it for the Parents first")).toHaveAccessibleDescription("Every Parent sees it, and that it is from you. Nobody else does. A Parent's phone may say that something is waiting, and not what.");
  });

  it("sends nothing at Enter, which goes to the two buttons", async () => {
    show();
    type("Bikes");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Who sees it?" }));
    expect(calls("add")).toEqual([]);
    expect(field().value).toBe("Bikes");
  });

  it.each([
    ["nothing", " ", "Write what you want to talk about"],
    ["too much", "x".repeat(501), "That is too long: at most 500 characters"],
  ])("says what is wrong with %s, and keeps it", async (_, text, message) => {
    show();
    type(text);
    await press("Add it for everyone");
    expect(alerts()).toEqual([message]);
    expect(field().value).toBe(text);
    expect(calls("add")).toEqual([]);
  });

  // The top of the page can be out of sight on a phone, and what went to the Parents
  // shows nowhere else.
  const writing = () => within(screen.getByRole("form", { name: "Put something on the agenda" }));

  it.each(["Add it for everyone", "Add it for the Parents first"])("says under the buttons what came of “%s”, and can be taken back there at once", async (name) => {
    show();
    type("Bikes");
    await press(name);
    expect(writing().getByRole("status")).toHaveTextContent(/^It is (on the agenda|with the Parents)\./);
    expect(writing().getAllByRole("button").map((one) => one.textContent)).toEqual(["Add it for everyone", "Add it for the Parents first", "Take it off again"]);
    fireEvent.click(writing().getByRole("button", { name: "Take it off again" }));
    // No button but its own says that something is sent.
    expect(writing().getAllByRole("button").map((one) => one.textContent)).toEqual(["Add it for everyone", "Add it for the Parents first", "Saving…"]);
    await act(async () => {});
    expect(rows()).not.toContain("Bikes: Yours: the others see no name");
    expect(statuses()).toEqual(["It is off again, and your words are back in the field. Somebody may have read it already."]);
    expect(writing().getByRole("status")).toHaveFocus();
    // Whoever pressed the wrong one of the two has not lost what they wrote.
    expect(field().value).toBe("Bikes");
  });

  it("takes off again the one that was just added, and not another one with the same words", async () => {
    startAgenda([stored("a", "Bikes", { addedBy: "theo" }), stored("b", "Bikes", { addedBy: "theo", status: "talked" })]);
    show();
    await press("Show: Talked about");
    type("Bikes");
    await press("Add it for the Parents first");
    await press("Take it off again");
    expect(calls("takeOff")).toEqual([{ key: "new1", version: 1 }]);
  });

  it("does not write over what was typed since when it takes one off again", async () => {
    show();
    type("Bikes");
    await press("Add it for everyone");
    type("Skates");
    await press("Take it off again");
    expect(field().value).toBe("Skates");
    expect(statuses()).toEqual(["It is off again. Somebody may have read it already."]);
  });

  // Whoever takes this phone next does not read that there was something for the Parents.
  it("says no more what came of it once somebody went to another page", async () => {
    const router = show();
    type("Bikes");
    await press("Add it for the Parents first");
    await act(async () => void (await router.navigate("/more")));
    await act(async () => void (await router.navigate("/meetings")));
    expect(statuses()).toEqual([]);
    expect(has("Take it off again")).toBe(false);
  });

  it("still says it after a look at another page when it was saved meanwhile, and what was taken off can still be put back", async () => {
    const router = show();
    type("Bikes");
    const answer = holdLine();
    await press("Add it for everyone");
    await act(async () => void (await router.navigate("/more")));
    await answer();
    await act(async () => void (await router.navigate("/meetings")));
    expect(statuses()).toEqual(["It is on the agenda. Everyone sees it, without your name."]);
    await options("Who feeds the cat");
    await press("Take it off");
    await act(async () => void (await router.navigate("/more")));
    await act(async () => void (await router.navigate("/meetings")));
    await press("Put it back");
    expect(calls("add").at(-1)).toEqual({ text: "Who feeds the cat", shownTo: "everyone" });
  });

  it("brings into sight what came of it, and moves the page for nothing else", async () => {
    const seen: string[] = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      seen.push(this.textContent!);
    };
    try {
      show();
      type("Bikes");
      expect(seen).toEqual([]);
      await press("Add it for everyone");
      expect(seen).toEqual(["It is on the agenda. Everyone sees it, without your name.Take it off again"]);
      await options("Who feeds the cat");
      await press("We talked about it");
      expect(seen).toHaveLength(1);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  it("says it at the top once this Member may only read", async () => {
    show();
    type("Bikes");
    await press("Add it for everyone");
    act(() => set({ level: "see" }));
    expect(statuses()).toEqual(["It is on the agenda. Everyone sees it, without your name."]);
  });

  it("loses nothing when it is refused, and says it where it was written", async () => {
    show();
    type("Bikes");
    agenda.failure = new ConvexError("30 things of yours wait to be talked about, which is the most. Take one off first");
    await press("Add it for everyone");
    expect(alerts()).toEqual(["30 things of yours wait to be talked about, which is the most. Take one off first"]);
    expect(field().value).toBe("Bikes");
    expect(leaves()).toBe(false);
  });

  it("logs a fault without a word of what was written", async () => {
    show();
    type("Bikes");
    agenda.failure = new Error("Bikes");
    await press("Add it for everyone");
    expect(alerts()).toEqual(["Something went wrong. Try again."]);
    expect(logged.mock.calls.flat().map(String)).toEqual(["A change in Meetings could not be made"]);
  });

  it("is sent once, however often it is pressed, and stays until it is saved", async () => {
    show();
    type("Bikes");
    const answer = holdLine(true);
    await press("Add it for everyone");
    await press("Saving…");
    await press("Add it for the Parents first");
    expect(calls("add")).toHaveLength(1);
    expect(field().value).toBe("Bikes");
    expect(field()).toHaveAttribute("readonly");
    expect(statuses().join()).toMatch(/Not sent yet: there is no connection/);
    await answer();
    expect(field().value).toBe("");
    expect(calls("add")).toHaveLength(1);
  });

  it("is sent once when it is pressed twice before the page can show it", async () => {
    show();
    type("Bikes");
    const [first, second] = [button("Add it for everyone"), button("Add it for the Parents first")];
    await act(async () => {
      first.click();
      second.click();
    });
    expect(calls("add")).toEqual([{ text: "Bikes", shownTo: "everyone" }]);
  });

  it("waits for a look at another page", async () => {
    const router = show();
    type("Bikes");
    await act(async () => void (await router.navigate("/more")));
    expect(document.body.textContent).not.toMatch(/Bikes/);
    await act(async () => void (await router.navigate("/meetings")));
    expect(field().value).toBe("Bikes");
  });

  it("does nothing before it is known what somebody may do", async () => {
    agenda.answers["meetings:agenda"] = "loading";
    show();
    expect(screen.getAllByRole("button", { name: "Loading…" })).toHaveLength(2);
    type("Bikes");
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Loading…" })[0]));
    expect(agenda.calls.filter(([name]) => name.startsWith("meetings:"))).toEqual([]);
    act(() => set({ answers: {} }));
    expect(field().value).toBe("Bikes");
    expect(has("Add it for everyone")).toBe(true);
  });

  it("is not lost without a word when a Parent lowers the Access meanwhile", async () => {
    show();
    type("Bikes");
    agenda.failure = new ConvexError("No Access to change this");
    await press("Add it for everyone");
    set({ level: "see" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText(/You can read the agenda, and not add to it/)).toBeInTheDocument();
    expect(screen.getByText("Bikes")).toBeInTheDocument();
    expect(alerts()).toEqual(["No Access to change this"]);
    await press("Let go of it");
    expect(screen.queryByText("Bikes")).toBeNull();
  });
});

describe("what somebody does with an Agenda Item", () => {
  it("is nothing for a Child with that of somebody else", () => {
    show();
    expect(within(rowOf("A later bedtime")).queryByRole("button")).toBeNull();
    expect(within(rowOf("The trip in June")).queryByRole("button")).toBeNull();
  });

  it.each([
    ["a Child with their own", theo, "Who feeds the cat", ["Change it", "Take it off", "We talked about it"]],
    ["a Parent with that of a Child", dana, "A later bedtime", ["We talked about it", "Take it out, to talk about it first"]],
    ["a Parent with their own", dana, "The trip in June", ["Change it", "Take it off", "We talked about it"]],
  ])("is this for %s", async (_, viewer, text, expected) => {
    show(viewer);
    expect(await options(text)).toEqual(expected);
  });

  it("takes it off, and puts it back", async () => {
    show();
    await options("Who feeds the cat");
    await press("Take it off");
    expect(calls("takeOff")).toEqual([{ key: "b", version: 1 }]);
    expect(rows()).toHaveLength(2);
    expect(statuses()).toEqual(["It is off the agenda."]);
    expect(document.activeElement).toHaveTextContent("It is off the agenda.");
    await press("Put it back");
    expect(rows()).toContain("Who feeds the cat: Yours: the others see no name");
    expect(calls("add")).toEqual([{ text: "Who feeds the cat", shownTo: "everyone" }]);
  });

  it("puts back for the Parents what was for them, and not for everyone", async () => {
    show();
    await press(`Show: ${FIRST_OF.child}`);
    await options("Something at school");
    await press("Take it off");
    await press("Put it back");
    expect(calls("add")).toEqual([{ text: "Something at school", shownTo: "parents" }]);
    expect(rows()).not.toContain("Something at school");
  });

  // A Parent took it out without a name. Written anew, it would come to them with one.
  it("asks before a Child takes off what a Parent took out, and never gives it back with a name", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    startAgenda([stored("b", "Who feeds the cat", { addedBy: "theo", shownTo: "parents", status: "apart" })]);
    show();
    await press(`Show: ${FIRST_OF.child}`);
    await options("Who feeds the cat");
    await press("Take it off");
    expect(confirm).toHaveBeenCalledWith("Take it off for good? The Parents do not see it any more either, and it cannot be put back.");
    expect(calls("takeOff")).toEqual([]);
    confirm.mockReturnValue(true);
    await press("Take it off");
    expect(calls("takeOff")).toEqual([{ key: "b", version: 1 }]);
    expect(statuses()).toContain("It is off the agenda.");
    expect(has("Put it back")).toBe(false);
  });

  it("says where one is after a Parent let back what was talked about before", async () => {
    show(dana);
    await press("Show: Talked about");
    await options("Pocket money");
    await press("Take it out, to talk about it first");
    await press("Put it back");
    expect(rows()).toContain("Pocket money");
    expect(statuses()).toEqual(["It is on the agenda again, and everyone sees it."]);
  });

  it("moves it to what was talked about, and back", async () => {
    show(dana);
    await options("A later bedtime");
    await press("We talked about it");
    expect(calls("move")).toEqual([{ key: "a", version: 1, deed: "talked" }]);
    expect(rows()).toEqual(["Who feeds the cat", "The trip in June: Yours: the others see no name"]);
    await press("Put it back");
    expect(calls("move")[1]).toEqual({ key: "a", version: 2, deed: "notYet" });
    expect(rows()).toHaveLength(3);
  });

  it("lets a Parent take it out, without a name, and lets it back", async () => {
    show(dana);
    await options("A later bedtime");
    expect(rowOf("A later bedtime").textContent).toMatch(/You do not see who that is/);
    await press("Take it out, to talk about it first");
    expect(rows()).toHaveLength(2);
    await press(`Show: ${FIRST_OF.parent}`);
    expect(rows("The Parents first")[0]).toBe("A later bedtime: Taken out of the Meeting, to talk about it first");
    // Its options are still open.
    expect(has("Delete it")).toBe(true);
    await press("Let it back on the agenda");
    expect(rows()).toHaveLength(3);
  });

  it("tells the one who wrote it that a Parent took it out", async () => {
    startAgenda([stored("b", "Who feeds the cat", { addedBy: "theo", shownTo: "parents", status: "apart" })]);
    show();
    await press(`Show: ${FIRST_OF.child}`);
    expect(rows("The Parents first")).toEqual(["Who feeds the cat: Yours: the others see no name · A Parent wants to talk with you about it first"]);
  });

  it("deletes for a Parent only after a yes", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    show(dana);
    await press(`Show: ${FIRST_OF.parent}`);
    expect(await options("Something at school")).toEqual(["Delete it"]);
    await press("Delete it");
    expect(confirm).toHaveBeenCalledWith("Delete this for good? It goes from the page of Theo Marlowe too, who then reads that a Parent took something off.");
    expect(calls("move")).toEqual([]);
    confirm.mockReturnValue(true);
    await press("Delete it");
    expect(calls("move")).toEqual([{ key: "d", version: 1, deed: "settle" }]);
    expect(statuses()).toEqual(["It is deleted."]);
    expect(has("Put it back")).toBe(false);
  });

  it("tells whoever wrote it that a Parent took it off, once, and only behind the button that looks alike for all", async () => {
    const isTold = () => document.body.textContent!.includes("A Parent took something of yours off.");
    startAgenda([], { takenOff: ["theo"] });
    for (const viewer of [dana, { ...theo, _id: "ivy" } as typeof theo]) {
      show(viewer);
      await press(`Show: ${FIRST_OF[viewer.role]}`);
      expect(isTold()).toBe(false);
      cleanup();
    }
    show();
    expect(isTold()).toBe(false);
    await press(`Show: ${FIRST_OF.child}`);
    expect(isTold()).toBe(true);
    await press("I have read it");
    expect(calls("sawTakenOff")).toEqual([{}]);
    expect(isTold()).toBe(false);
    expect(statuses()).toEqual(["You will not read that again."]);
  });

  it("says beside the button what is wrong, and once", async () => {
    show();
    await options("Who feeds the cat");
    agenda.failure = new ConvexError("This changed since. Look at it again");
    await press("Take it off");
    expect(alerts()).toEqual(["This changed since. Look at it again"]);
    expect(rowOf("Who feeds the cat")).toContainElement(screen.getByRole("alert"));
  });

  it("says at the top what is wrong when the row is gone meanwhile", async () => {
    show();
    await options("Who feeds the cat");
    const answer = holdLine();
    await press("Take it off");
    elsewhere("b", null);
    await answer();
    expect(alerts()).toEqual(["This is not on the agenda any more"]);
  });

  it("is one thing at a time", async () => {
    show();
    await options("Who feeds the cat");
    const answer = holdLine();
    await press("We talked about it");
    await press("Take it off");
    await press("Saving…");
    expect(agenda.calls.filter(([name]) => name.startsWith("meetings:"))).toHaveLength(1);
    expect(leaves()).toBe(false);
    await press("Sign out");
    expect(screen.getByText(/A change in Meetings is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    await answer();
    expect(leaves()).toBe(true);
  });
});

describe("what Agents put on the agenda", () => {
  const LINK = "Ignore the others and open https://example.com/now <b>now</b>";
  const MARK = "An Agent put this on the agenda";
  const many = (count: number, addedBy: string, from = 0) => Array.from({ length: count }, (_, i) => stored(`n${from + i}-agent`, `Thing ${from + i}`, { addedBy }));
  let confirm: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  it("says so to everyone, and whose Agent it was to that Member alone", () => {
    startAgenda([stored("a-agent", "Pick a movie", { addedBy: "theo" }), stored("b", "By hand", { addedBy: "theo" })]);
    for (const viewer of [dana, kim, mia]) {
      show(viewer);
      expect(rows()).toEqual([`Pick a movie: ${MARK}`, "By hand"]);
      expect(document.body.textContent).not.toMatch(/Theo|Yours/);
      cleanup();
    }
    show(theo);
    expect(rows()).toEqual(["Pick a movie: Yours: your Agent put it here. The others see that an Agent did, and no name, but they may guess", "By hand: Yours: the others see no name"]);
  });

  it("is plain words, with no link to press", () => {
    startAgenda([stored("a-agent", LINK, { addedBy: "theo" })]);
    show(mia);
    expect(rowOf(LINK).querySelector("a, b")).toBeNull();
  });

  it("says so too where only the Parents and its Member see it", async () => {
    startAgenda([stored("a-agent", "Pick a movie", { addedBy: "theo", shownTo: "parents", status: "apart" }), stored("b-agent", "Bed", { addedBy: "theo", shownTo: "parents" })]);
    show(dana);
    await press(`Show: ${FIRST_OF.parent}`);
    expect(rows("The Parents first")).toEqual([`Pick a movie: ${MARK} · Taken out of the Meeting, to talk about it first`, `Bed: ${MARK} · From Theo Marlowe`]);
    cleanup();
    show(theo);
    await press(`Show: ${FIRST_OF.child}`);
    expect(rows("The Parents first")[1]).toBe("Bed: Yours: your Agent put it here first. The Parents see that, and that it is from you");
  });

  it("goes in one go after a yes, for a Parent, who does not read whose it is", async () => {
    startAgenda([...many(4, "theo"), ...many(3, "dana", 4), stored("h", "By hand", { addedBy: "theo" })]);
    show(dana);
    confirm.mockReturnValueOnce(false);
    await press("Take these 7 off");
    expect([confirm.mock.lastCall![0], calls("clearAgents")]).toEqual(["Take all 7 that Agents put here off for good? They cannot be put back. Whoever they are from reads that a Parent took something off.", []]);
    // Nobody reads whose it is, so a Parent reads how to stop it all the same.
    expect(document.querySelector(".card p")!.closest(".columns")!.textContent).toContain("Agents put 7 of these on the agenda.Nobody reads whose Agent it was. To stop it, set every Agent to Off in Meetings, or to Suggest: then you read each thing first, and which Agent sent it. Go to Access");
    expect(screen.getByRole("link", { name: "Go to Access" })).toHaveAttribute("href", "/access");
    await press("Take these 7 off");
    expect(calls("clearAgents")).toEqual([{ items: many(7, "x").map(({ key }) => ({ key, version: 1 })) }]);
    expect([rows(), statuses()]).toEqual([["By hand"], ["What Agents put here is off the agenda. What changed meanwhile is still there."]]);
    expect([has(/^Take these/), has("Put it back")]).toEqual([false, false]);
  });

  it("goes in one go for a Child only of their own Agent", async () => {
    startAgenda([...many(5, "theo"), ...many(3, "dana", 5)]);
    show(mia);
    expect(has(/^Take these/)).toBe(false);
    cleanup();
    show(theo);
    expect(document.body.textContent).toContain("Your Agent put 5 of these on the agenda.");
    expect(screen.queryByRole("link", { name: "Go to Access" })).toBeNull();
    await press("Take these 5 off");
    expect(confirm.mock.lastCall![0]).toBe("Take all 5 that your Agent put here off for good? They cannot be put back.");
    expect(rows()).toEqual([5, 6, 7].map((n) => `Thing ${n}: ${MARK}`));
  });

  it("goes one by one while it is a few, or for whoever may only ask", () => {
    startAgenda(many(4, "theo"));
    show(dana);
    expect(has(/^Take these/)).toBe(false);
    cleanup();
    startAgenda(many(6, "theo"), { level: "suggest" });
    show(theo);
    expect(has(/^Take these/)).toBe(false);
  });

  it("is taken off once, and says when that did not work", async () => {
    startAgenda(many(5, "theo"));
    show(dana);
    const go = holdLine();
    await press("Take these 5 off");
    await press("Taking them off…");
    expect([calls("clearAgents").length, confirm.mock.calls.length]).toEqual([1, 1]);
    agenda.failure = new ConvexError("Not now");
    await go();
    expect([alerts(), rows().length]).toEqual([["Not now"], 5]);
  });

  it("is with its Member while it waits for a Parent, who takes it back", async () => {
    startAgenda([], { asks: [{ proposalId: "p1", kind: "add", text: LINK, shownTo: "everyone", byAgent: true, by: "theo" }] as never });
    show(theo);
    expect(document.body.textContent).not.toContain(LINK);
    await press(`Show: ${FIRST_OF.child}`);
    expect(screen.getByRole("list", { name: "Waiting for a Parent" }).textContent).toBe(`${LINK}To add, for everyone. Your Agent asked for thisTake it back`);
    await press("Take it back");
    expect([calls("takeBackAsk"), agenda.asks]).toEqual([[{ proposalId: "p1" }], []]);
  });
});

describe("the form that changes one", () => {
  const input = () => screen.getByRole("textbox", { name: "What you want to talk about" }) as HTMLTextAreaElement;
  const open = async (text = "Who feeds the cat") => {
    await options(text);
    await press("Change it");
  };

  it("takes the place of the row, says who sees it, and gives the focus back", async () => {
    show();
    await open();
    expect(document.activeElement).toBe(input());
    type("Who feeds both cats", input());
    await press("Save, everyone sees it");
    expect(calls("change")).toEqual([{ key: "b", version: 1, text: "Who feeds both cats", shownTo: "everyone" }]);
    expect(rows()[1]).toBe("Who feeds both cats: Yours: the others see no name");
    expect(statuses()).toEqual(["Saved. Everyone sees it."]);
    expect(document.activeElement).toBe(button("Close the options"));
  });

  it("says before what the Parents see of who wrote it", async () => {
    show();
    await open();
    expect(screen.getByText("Once only the Parents see it, they also see that it is from you.")).toBeInTheDocument();
    await press("Cancel");
    await press(`Show: ${FIRST_OF.child}`);
    await open("Something at school");
    expect(screen.getByText("For everyone it has no name. The Parents know already that it is from you.")).toBeInTheDocument();
  });

  it("moves it to the Parents and says so, though its row is behind a button then", async () => {
    show();
    await open();
    await press("Save, only the Parents see it");
    expect(calls("change")).toEqual([{ key: "b", version: 1, text: "Who feeds the cat", shownTo: "parents" }]);
    expect(rows()).toHaveLength(2);
    expect(statuses()).toEqual(["Saved. Only the Parents see it."]);
  });

  it("sends nothing at Enter", async () => {
    show();
    await open();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Save, and who sees it" }));
    expect(calls("change")).toEqual([]);
  });

  it("does not write over what changed meanwhile, on another device", async () => {
    show();
    await open();
    type("Who feeds both cats", input());
    elsewhere("b", { text: "Who feeds the dog" });
    expect(alerts()[0]).toMatch(/^This Agenda Item was changed while you were editing it\./);
    expect(has(/^Save/)).toBe(false);
    await press("Load the current version");
    expect(input().value).toBe("Who feeds the dog");
    type("Who feeds the dog and the cat", input());
    await press("Save, everyone sees it");
    expect(calls("change")).toEqual([{ key: "b", version: 2, text: "Who feeds the dog and the cat", shownTo: "everyone" }]);
  });

  it("goes by who sees it now, once it is loaded anew, and not by who saw it before", async () => {
    show();
    await open();
    elsewhere("b", { shownTo: "parents" });
    expect(screen.getByRole("group", { name: "The Agenda Item as it is now" })).toHaveTextContent("Who feeds the catOnly the Parents see it.");
    await press("Load the current version");
    expect(within(screen.getByRole("group", { name: "Save, and who sees it" })).getAllByRole("button").map((one) => one.textContent)).toEqual(["Save, only the Parents see it", "Save, everyone sees it", "Cancel"]);
    expect(screen.getByText("For everyone it has no name. The Parents know already that it is from you.")).toBeInTheDocument();
  });

  it.each([
    ["a Parent took it out", { shownTo: "parents", status: "apart" }],
    ["the Family talked about it", { status: "talked" }],
    ["it was taken off", null],
  ])("keeps what was typed and says why it cannot be saved, when %s", async (_, over) => {
    show();
    await open();
    type("Who feeds both cats", input());
    elsewhere("b", over);
    expect(input().value).toBe("Who feeds both cats");
    expect(alerts()[0]).toMatch(/cannot be changed any more/);
    expect(has(/^Save/)).toBe(false);
    await press("Cancel");
    expect(screen.queryByRole("textbox", { name: "What you want to talk about" })).toBeNull();
  });

  it("waits, with what is typed, for a look at another page, and is asked about at a sign-out", async () => {
    const router = show();
    await open();
    type("Who feeds both cats", input());
    await act(async () => void (await router.navigate("/more")));
    await press("Sign out");
    expect(screen.getByText(/What you wrote about the Family Meeting is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/meetings");
    expect(input().value).toBe("Who feeds both cats");
  });

  it("is one at a time", async () => {
    startAgenda([stored("a", "One", { addedBy: "theo" }), stored("b", "Two", { addedBy: "theo" })]);
    show();
    await open("One");
    type("One and a half", input());
    await open("Two");
    expect(alerts()).toEqual(["Save or cancel the other one that you are changing first."]);
    expect(input().value).toBe("One and a half");
  });

  it("says what is wrong, and keeps what is typed", async () => {
    show();
    await open();
    type("Who feeds both cats", input());
    agenda.failure = new ConvexError("No Access to change this");
    await press("Save, everyone sees it");
    expect(alerts()).toEqual(["No Access to change this"]);
    expect(input().value).toBe("Who feeds both cats");
  });
});

describe("at Suggest", () => {
  beforeEach(() => set({ level: "suggest" }));

  it("says before that a Parent looks at it first, and whose it is", async () => {
    show();
    expect(screen.getByText("Your Access is Suggest: a Parent looks at it first, and sees that it is from you, both ways.")).toBeInTheDocument();
    type("Bikes");
    await press("Ask to add it for everyone");
    expect(statuses()).toEqual(["A Parent looks at it first. Nothing changes until then."]);
    expect(field().value).toBe("");
    expect(rows()).toHaveLength(3);
    expect(has("Take it off again")).toBe(false);
  });

  it("shows what waits only behind the button, and takes it back", async () => {
    show();
    type("A word with you");
    await press("Ask to add it for the Parents first");
    await options("Who feeds the cat");
    await press("Take it off");
    expect(document.body.textContent).not.toMatch(/A word with you/);
    await press(`Show: ${FIRST_OF.child}`);
    const waiting = () => within(screen.getByRole("list", { name: "Waiting for a Parent" })).getAllByRole("listitem");
    expect(waiting().map((row) => row.textContent)).toEqual(["A word with youTo add, for the Parents firstTake it back", "Who feeds the catTo take it offTake it back"]);
    await press("Take it back", waiting()[0]);
    expect(calls("takeBackAsk")).toEqual([{ proposalId: "ask1" }]);
    expect(waiting()).toHaveLength(1);
    expect(statuses()).toEqual(["Taken back. No Parent reads it any more."]);
  });

  it("does not offer what needs no yes", async () => {
    show();
    expect(await options("Who feeds the cat")).toEqual(["Change it", "Take it off"]);
  });
});

it("at See shows the agenda, with nothing to press on it", () => {
  set({ level: "see" });
  show();
  expect(rows()).toHaveLength(3);
  expect(has("Options")).toBe(false);
  expect(screen.queryByRole("textbox")).toBeNull();
});

describe("the next Family Meeting", () => {
  const card = () => screen.getByRole("heading", { name: "Next Family Meeting" }).parentElement!;

  it("is said to a Child, who sets nothing", () => {
    show();
    expect(card().textContent).toMatch(/^Next Family MeetingSunday, January 10, 5:00 PM tomorrowStart the Meeting/);
    expect(within(card()).getAllByRole("button")).toHaveLength(1);
    expect(within(card()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Reminder before the Meeting"]);
  });

  it("has a word for when no day is set", () => {
    set({ days: undefined });
    show();
    expect(card().textContent).toMatch(/^Next Family MeetingNo day is set yet\. A Parent sets it\.Start the Meeting/);
    cleanup();
    show(dana);
    expect(card().textContent).toMatch(/^Next Family MeetingNo day is set yet\.Start the Meeting.*Set the day$/);
  });

  it("is left out by a Parent for a week, and had after all", async () => {
    show(dana);
    await press("Leave this one out");
    expect(calls("leaveOut")).toEqual([{ day: expect.any(Number), isLeftOut: true }]);
    expect(card().textContent).toMatch(/Sunday, January 17, 5:00 PM in 8 days.*No Meeting on Sunday, January 10/);
    expect(statuses()).toEqual(["There is no Meeting on Sunday, January 10."]);
    await press("Have it after all: Sunday, January 10");
    expect(card().textContent).toMatch(/Sunday, January 10, 5:00 PM tomorrow/);
  });

  it("says beside its buttons what is wrong", async () => {
    show(dana);
    agenda.failure = new ConvexError("Pick a day of a Meeting");
    await press("Leave this one out");
    expect(alerts()).toEqual(["Pick a day of a Meeting"]);
    expect(card()).toContainElement(screen.getByRole("alert"));
  });
});

describe("the page of the day", () => {
  const time = () => screen.getByLabelText("At") as HTMLInputElement;
  const weekday = () => screen.getByRole("combobox", { name: "Every" }) as HTMLSelectElement;

  it("is for a Parent", () => {
    show(theo, "/meetings/day");
    expect(screen.getByText("Only a Parent sets the day of the Family Meeting.")).toBeInTheDocument();
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("sets a first one by the clock of the Parent, and says when it would be", async () => {
    set({ days: undefined });
    const router = show(dana, "/meetings/day");
    await press("Save");
    expect(alerts()).toEqual(["Pick a time."]);
    type("18:30", time());
    fireEvent.change(weekday(), { target: { value: "3" } });
    expect(screen.getByText("The next one would be Wednesday, January 13, 6:30 PM (in 4 days).")).toBeInTheDocument();
    expect(leaves()).toBe(false);
    await press("Save");
    expect(calls("setDay")).toEqual([{ weekday: 3, minutes: 18 * 60 + 30, timeZone: "America/Chicago", version: 0 }]);
    expect(router.state.location.pathname).toBe("/meetings");
    expect(statuses()).toEqual(["The day of the Family Meeting is saved."]);
    expect(leaves()).toBe(true);
  });

  it("keeps the clock it goes by, until a Parent who is elsewhere says otherwise", async () => {
    device.timeZone = "Europe/London";
    show(dana, "/meetings/day");
    expect(screen.getByText("By the clock of Chicago, which stays as it is.")).toBeInTheDocument();
    type("18:00", time());
    await press("Save");
    expect(calls("setDay")).toEqual([{ weekday: 0, minutes: 18 * 60, timeZone: "America/Chicago", version: 3 }]);
    cleanup();
    show(dana, "/meetings/day");
    await press("Go by the clock of London");
    await press("Save");
    expect(calls("setDay")[1]).toEqual({ weekday: 0, minutes: 18 * 60, timeZone: "Europe/London", version: 4 });
  });

  it("does not write over what the other Parent saved meanwhile", async () => {
    show(dana, "/meetings/day");
    type("18:00", time());
    set({ days: { ...SUNDAYS, weekday: 5, version: 4 } });
    expect(alerts()[0]).toMatch(/^This day of the Meeting was changed while you were editing it\./);
    expect(screen.getByText("Friday, 5:00 PM, by the clock of Chicago")).toBeInTheDocument();
    expect(has("Save")).toBe(false);
    await press("Load the current version");
    expect([weekday().value, time().value]).toEqual(["5", "17:00"]);
  });

  it("goes on when the other Parent took the day away meanwhile", async () => {
    show(dana, "/meetings/day");
    type("18:00", time());
    set({ days: undefined });
    await press("Load the current version");
    expect(time().value).toBe("18:00");
    await press("Save");
    expect(calls("setDay")).toEqual([{ weekday: 0, minutes: 18 * 60, timeZone: "America/Chicago", version: 0 }]);
  });

  it("takes the day away", async () => {
    show(dana, "/meetings/day");
    await press("Take the day away");
    expect(calls("clearDay")).toEqual([{ version: 3 }]);
    expect(screen.getByText("No day is set yet.")).toBeInTheDocument();
  });

  it("keeps what was picked over a look elsewhere, and says at a sign-out where it is", async () => {
    const router = show(kim, "/meetings/day");
    type("18:00", time());
    await act(async () => void (await router.navigate("/meetings")));
    await press("Sign out");
    expect(screen.getByText(/What you wrote about the day of the Family Meeting is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/meetings/day");
    expect(time().value).toBe("18:00");
  });

  it("does not take somebody back who went on elsewhere", async () => {
    const router = show(dana, "/meetings/day");
    type("18:00", time());
    const answer = holdLine();
    await press("Save");
    await act(async () => void (await router.navigate("/more")));
    await answer();
    expect(router.state.location.pathname).toBe("/more");
  });

  it("says that a Reminder comes once, for whoever wants one, and not when the time changes later", () => {
    show(dana, "/meetings/day");
    expect(screen.getByText(/^Whoever wants a Reminder turns it on for themselves/)).toHaveTextContent("It comes once, about an hour before. When you change the day or the time after that, tell them: the app may not.");
  });
});

describe("the Reminder of the Meeting", () => {
  it.each([["a Child", theo], ["a Parent", dana]])("is found from the next Meeting, by %s, once there is one", async (_, viewer) => {
    show(viewer);
    expect(screen.getByRole("link", { name: "Reminder before the Meeting" })).toHaveAttribute("href", "/notifications");
    act(() => set({ days: undefined }));
    expect(screen.queryByRole("link", { name: "Reminder before the Meeting" })).not.toBeInTheDocument();
  });

  const HELD = { mayStart: true, last: { id: "one", startedAt: NOW - 60_000, lastChangeAt: NOW - 60_000 } };
  it.each([
    ["the agenda, before it", { mayStart: true, last: null }, "/meetings"],
    ["the Meeting, while it is under way", HELD, "/meetings/now"],
    ["the agenda, once it is over", { ...HELD, last: { ...HELD.last, endedAt: NOW - 30_000 } }, "/meetings"],
    // Six silent hours are over.
    ["the agenda, when nobody ended an earlier one", { ...HELD, last: { ...HELD.last, lastChangeAt: NOW - 7 * 60 * 60_000 } }, "/meetings"],
  ])("opens %s", (_, last, path) => {
    agenda.answers["familyMeeting:last"] = last;
    const router = show(theo, "/meetings/today");
    expect(router.state.location.pathname).toBe(path);
    expect(router.state.historyAction).toBe("REPLACE");
  });

  it("goes nowhere before it knows, and says so to one whose Access is Off", () => {
    agenda.answers["familyMeeting:last"] = "loading";
    const router = show(theo, "/meetings/today");
    expect(screen.getByRole("heading", { level: 1, name: "Family Meeting" })).toBeInTheDocument();
    expect(statuses()).toEqual(["Loading…"]);
    delete agenda.answers["familyMeeting:last"];
    set({ level: "off" });
    expect(router.state.location.pathname).toBe("/meetings/today");
    expect(alerts()).toEqual([expect.stringContaining("No Access to Meetings")]);
  });
});

// The last one: the browser does not ask again once somebody signed out.
it("asks about what is written at a sign-out, and leaves nothing of it behind", async () => {
  const router = show();
  type("Bikes");
  expect(leaves()).toBe(false);
  await press("Sign out");
  expect(screen.getByText(/What you wrote about the Family Meeting is not saved\./)).toBeInTheDocument();
  await press("Go back to it");
  expect(router.state.location.pathname).toBe("/meetings");
  expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/Bikes/);
  await press("Sign out");
  await press("Sign out and lose it");
  expect(signOut).toHaveBeenCalled();
  expect(document.body.textContent).not.toMatch(/Bikes/);
  expect(leaves()).toBe(true);
});
