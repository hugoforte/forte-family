import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { END, IMPROVE, LOOK_BACK, WEEK } from "../../convex/lib/familyMeetingRules";
import { NO_SUCH_PART } from "../../convex/lib/meetingParts";
import type { StoredAction, StoredMeeting } from "../test/heldMeeting";
import { agenda, holdLine, set, startAgenda, stored } from "../test/meetingBackend";
import { dana, kim, mia, theo } from "../test/taskBackend";

vi.mock("convex/react", async () => (await import("../test/meetingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: () => {} }) }));

// Sunday, January 10, at 5:30 in the afternoon in Chicago.
const NOW = Date.UTC(2027, 0, 10, 23, 30);
const TODAY = Date.UTC(2027, 0, 10) / 86_400_000;
const MINUTE = 60_000;

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const at = () => document.querySelector(".meeting-item")?.textContent;
const stops = () => [...screen.getByRole("list", { name: "The agenda" }).children].map((li) => li.textContent);
const part = (name: string) => document.querySelector<HTMLElement>(`[data-part="${name}"]`);
const said = (name: string) => part(name)?.textContent;
const parts = () => [...document.querySelectorAll<HTMLElement>("[data-part]")].map((one) => one.dataset.part);
const rows = (name: string) => within(part(name)!).getAllByRole("listitem").map((li) => li.textContent);
const link = (name: string | RegExp) => screen.getByRole("link", { name });
const calls = (name: string) => agenda.calls.filter(([called]) => called === name).map(([, args]) => args);
const text = () => document.querySelector("main")!.textContent!;

function show(viewer = theo, path = "/meetings/now") {
  agenda.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

const meeting = (over: Partial<StoredMeeting> = {}): StoredMeeting => ({ id: "m1", startedAt: NOW - 24 * MINUTE, lastChangeAt: NOW - MINUTE, leaderId: "theo", current: WEEK, step: 2, ...over });
const task = (id: string, title: string, dueDay: number, over: object = {}) => ({ id, title, dueDay, ...over });
const COMING = { tasks: [task("t1", "Take back the library books", TODAY + 1), task("t2", "Pack for the trip", TODAY + 3)], more: false };
const LATE = { tasks: [task("t3", "Fix the garden gate", TODAY - 2), task("t4", "Call the dentist", TODAY - 4)], more: false };
const MEALS = { meals: [{ _id: "meal1", version: 1, day: TODAY + 1, slot: "dinner", name: "Lentil soup", hasRecipe: true }], wishes: ["Pizza"], moreWishes: false, last: TODAY + 7, plan: "allow", mayList: true };
const ALL = { coming: COMING, late: LATE, chores: { toConfirm: true, toGive: true }, meals: MEALS, shopping: { count: 12, more: false } };
const NO_ANSWER = new Error("The server did not answer");
const failing = (...names: string[]) => Object.fromEntries(names.map((name) => [`meetingParts:${name}`, NO_ANSWER]));
const PARTS_ASKED = ["meetingParts:chores", "meetingParts:coming", "meetingParts:late", "meetingParts:meals", "meetingParts:shopping"];
const loading = (...names: string[]) => Object.fromEntries(names.map((name) => [`meetingParts:${name}`, "loading"]));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  startAgenda([], { meetings: [meeting()], week: ALL });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the week ahead, in the Family Meeting", () => {
  it("shows what comes first, and then what is left, Chores and Rewards, and the Shopping List", () => {
    show();
    expect(at()).toBe("The week ahead");
    expect(parts()).toEqual(["coming", "late", "chores", "meals", "shopping"]);
    expect(rows("coming")).toEqual(["Take back the library booksFor tomorrow", "Pack for the tripFor Wed, Jan 13"]);
    expect(rows("late")).toEqual(["Fix the garden gateIt was for Fri, Jan 8", "Call the dentistIt was for Wed, Jan 6"]);
    expect(said("shopping")).toContain("12 things are on it. Is something missing?");
  });

  it("is the same page for a Parent as for a Child", () => {
    const seen = [theo, mia, dana, kim].map((viewer) => {
      cleanup();
      show(viewer);
      return document.querySelector(`[data-at="${WEEK}"]`)!.innerHTML.replace(/_r_\w+_/g, "");
    });
    // Theo leads, which the bar below this says.
    expect(new Set(seen).size).toBe(1);
  });

  it("never says that somebody is late, and has no name, no number of what is left and no Points", () => {
    set({ week: { ...ALL, late: { ...LATE, more: true } } });
    show(dana);
    const shown = document.querySelector(`[data-at="${WEEK}"]`)!.textContent!;
    expect(shown).not.toMatch(/late\b|overdue|forgot|Theo|Mia|Kim|Dana/i);
    expect(said("late")).not.toMatch(/\d+ (Tasks|more)/);
    expect(said("chores")).not.toMatch(/\d/);
  });

  it("shows five at most of what is left, and where the others are", () => {
    const many = Array.from({ length: 7 }, (_, n) => task(`late${n}`, `Something ${n}`, TODAY - 1 - n));
    set({ week: { late: { tasks: many, more: false } } });
    show();
    expect(rows("late")).toHaveLength(5);
    expect(within(part("late")!).getByRole("link", { name: "There is more under Tasks" })).toHaveAttribute("href", "/tasks");
  });

  it("says that there is more to come, when there is", () => {
    set({ week: { coming: { ...COMING, more: true } } });
    show();
    expect(within(part("coming")!).getByRole("link", { name: "There is more under Tasks" })).toHaveAttribute("href", "/tasks");
    cleanup();
    set({ week: { coming: COMING } });
    show();
    expect(screen.queryByRole("link", { name: "There is more under Tasks" })).toBeNull();
  });

  it.each([
    [{ toConfirm: true, toGive: false }, ["A Parent has something to confirm under Chores"]],
    [{ toConfirm: false, toGive: true }, ["A Parent has something to give under Rewards"]],
  ])("of Chores and Rewards says only what waits: %j", (chores, links) => {
    set({ week: { chores } });
    show(mia);
    expect(within(part("chores")!).getAllByRole("link").map((one) => one.textContent)).toEqual(links);
  });

  it("says what is on the pages of Chores and Rewards before the links to them", () => {
    show();
    const words = said("chores")!;
    expect(words).toMatch(/names and Points/);
    expect(words.indexOf("names and Points")).toBeLessThan(words.indexOf("something to confirm"));
  });

  it.each([
    [{ count: 1, more: false }, "1 thing is on it."],
    [{ count: 20, more: true }, "More than 20 things are on it."],
  ])("counts the Shopping List: %j", (shopping, words) => {
    set({ week: { shopping } });
    show();
    expect(said("shopping")).toContain(words);
  });

  it("leaves out what the Family just looked back at, and all of the part when nothing else is in it", () => {
    const before = meeting({ id: "m0", startedAt: NOW - 7 * 24 * 60 * MINUTE, lastChangeAt: NOW - 7 * 24 * 60 * MINUTE, endedAt: NOW - 7 * 24 * 60 * MINUTE, leaderId: undefined, current: END });
    const action = (id: string, title: string): StoredAction => ({ id, meeting: "m0", line: `line-${id}`, title, ownerId: "dana", dueDay: TODAY - 2 });
    set({ meetings: [before, meeting()], actions: [action("t3", "Fix the garden gate")] });
    show();
    expect(rows("late")).toEqual([expect.stringMatching(/^Call the dentist/)]);
    set({ actions: [action("t3", "Fix the garden gate"), action("t4", "Call the dentist")] });
    expect(part("late")).toBeNull();
    // There may be more of them than the server sent.
    set({ week: { ...ALL, late: { ...LATE, more: true } } });
    expect(said("late")).toBe("Still open from beforeThere is more under Tasks");
  });

  it("asks for the day that it is now, also on a page that is open since yesterday", async () => {
    show();
    expect(new Set(agenda.daysAsked)).toEqual(new Set([TODAY]));
    const night = 8 * 60 * MINUTE;
    vi.setSystemTime(NOW + night);
    set({ meetings: [meeting({ lastChangeAt: NOW + night })] });
    await act(async () => void vi.advanceTimersByTime(2 * MINUTE));
    expect(new Set(agenda.daysAsked)).toEqual(new Set([TODAY, TODAY + 1]));
  });

  it("does not show what is left before it knows what the Family looked back at", () => {
    set({ answers: { "familyMeeting:lookBack": "loading" } });
    show();
    expect(part("late")).toBeNull();
    expect(part("coming")).not.toBeNull();
    expect(document.querySelector(`[data-at="${WEEK}"]`)!.textContent).toContain("Loading…");
  });

  it("a part that fails says so alone, and the Meeting goes on", async () => {
    set({ answers: failing("late") });
    show();
    expect(said("late")).toBe("Still open from beforeThis could not be shown just now. You find it in its own place in the app.");
    expect(rows("coming")).toHaveLength(2);
    expect(said("shopping")).toContain("12 things");
    await press("Next");
    expect(at()).toBe("How we improve as a family");
  });

  it("has no empty part, and says so when nothing is left while the Meeting is at it", () => {
    set({ week: { shopping: ALL.shopping } });
    show();
    expect(parts()).toEqual(["shopping"]);
    set({ week: {} });
    expect(parts()).toEqual([]);
    expect(text()).toContain("Nothing waits here now. What is Off for you under Access is not here.");
    set({ answers: failing("coming", "late", "chores", "meals", "shopping") });
    expect(text()).toContain("This could not be shown just now.");
    expect(text()).not.toContain("Nothing waits here now");
  });

  it.each([
    ["Take back the library books", "/tasks/task/t1"],
    ["A Parent has something to confirm under Chores", "/chores"],
    ["A Parent has something to give under Rewards", "/chores/rewards"],
    ["Go to the Shopping List", "/food/shopping"],
    ["Plan dinner on Tuesday, January 12", "/food/plan/2027-01-12/dinner"],
    ["Add what we need to the list", "/food/plan/list"],
    ["Open the Meal Plan", "/food/plan"],
  ])("“%s” leads there, and back to the Meeting", async (name, path) => {
    const router = show();
    await act(async () => void fireEvent.click(link(name)));
    expect(router.state.location.pathname).toBe(path);
    await act(async () => void fireEvent.click(link("Back to Family Meeting")));
    expect(router.state.location.pathname).toBe("/meetings/now");
  });

  it("takes lines as every other place does, which the Meeting then has when it is over", async () => {
    show();
    fireEvent.change(screen.getByRole("textbox", { name: "Write it down" }), { target: { value: "We buy new boots" } });
    await press("Add it");
    expect(calls("familyMeeting:addLine")).toMatchObject([{ place: WEEK, text: "We buy new boots" }]);
    set({ meetings: [meeting({ endedAt: NOW, leaderId: undefined })], lines: [...agenda.lines, { meeting: "m1", place: IMPROVE, key: "line-x", kind: "minute", text: "We sing more", version: 1 }, { meeting: "m1", place: LOOK_BACK, key: "line-y", kind: "minute", text: "It is done", version: 1 }] });
    cleanup();
    show(mia, "/meetings/past/m1");
    await press("Show: What we talked about");
    const places = [...document.querySelectorAll("[data-at] > h3")].map((one) => one.textContent);
    expect(places).toEqual(["What we said we would do", "The week ahead", "How we improve as a family"]);
  });
});

describe("the way through the Meeting", () => {
  const ITEM = [stored("a", "A later bedtime", { addedBy: "mia" })];

  it("comes to the week ahead after the last Agenda Item, and before how to improve", async () => {
    startAgenda(ITEM, { meetings: [meeting({ current: "a" })], week: ALL });
    show();
    expect(stops()).toEqual(["A later bedtimeWe are here", "The week ahead", "How we improve as a family", "The end"]);
    expect(screen.getByText("Next: The week ahead")).toBeInTheDocument();
    await press("We talked about it");
    expect(calls("familyMeeting:goOn")).toEqual([{ meeting: "m1", step: 2, isTalked: true, hasWeek: true }]);
    expect(at()).toBe("The week ahead");
    expect(agenda.dealt).toMatchObject([{ key: "a" }]);
    await press("Next");
    expect(calls("familyMeeting:goOn")[1]).toEqual({ meeting: "m1", step: 3, isTalked: true, hasWeek: true });
    expect(at()).toBe("How we improve as a family");
  });

  it("“Not today” of the last one comes there too", async () => {
    startAgenda(ITEM, { meetings: [meeting({ current: "a" })], week: ALL });
    show();
    await press("Not today");
    expect(at()).toBe("The week ahead");
    expect(agenda.dealt).toEqual([]);
  });

  it("goes by it when no part has something, and it is not on the agenda", async () => {
    startAgenda(ITEM, { meetings: [meeting({ current: "a" })] });
    show();
    expect(stops()).not.toContain("The week ahead");
    await press("We talked about it");
    expect(calls("familyMeeting:goOn")).toEqual([{ meeting: "m1", step: 2, isTalked: true }]);
    expect(at()).toBe("How we improve as a family");
  });

  it("and so it does with a server that does not know the parts", async () => {
    startAgenda(ITEM, { meetings: [meeting({ current: "a" })], answers: failing("coming", "late", "chores", "meals", "shopping") });
    show();
    expect(stops()).not.toContain("The week ahead");
    await press("We talked about it");
    expect(at()).toBe("How we improve as a family");
  });

  it("comes there when all that it has is a part that failed", () => {
    startAgenda(ITEM, { meetings: [meeting({ current: "a" })], answers: failing("late") });
    show();
    expect(stops()).toContain("The week ahead");
  });

  it("comes there after an Agenda Item that somebody took off, too", async () => {
    startAgenda([], { meetings: [meeting({ current: "gone" })], week: ALL });
    show();
    expect(screen.getByText("Next: The week ahead")).toBeInTheDocument();
    await press("Next");
    expect(at()).toBe("The week ahead");
  });

  it("and also when one before it waits for the next Meeting, once it is known what is there", async () => {
    startAgenda(ITEM, { meetings: [meeting({ current: "gone" })], answers: loading("coming", "late", "chores", "shopping") });
    show();
    expect(within(screen.getByRole("group", { name: "Lead the Meeting" })).getByRole("button")).toHaveTextContent("Loading…");
    set({ answers: {}, week: ALL });
    // Which place comes after it only the server knows, so none is named.
    expect(screen.queryByText(/^Next: /)).toBeNull();
    await press("Next");
    expect(at()).toBe("The week ahead");
  });

  it("while it is not known whether something is there, both buttons say so and do nothing", async () => {
    startAgenda(ITEM, { meetings: [meeting({ current: "a" })], answers: loading("coming", "late", "chores", "meals", "shopping") });
    show();
    const waiting = () => within(screen.getByRole("group", { name: "Lead the Meeting" })).getAllByRole("button");
    expect(waiting().map((one) => [one.textContent, one.getAttribute("aria-disabled")])).toEqual([["Loading…", "true"], ["Loading…", "true"]]);
    await act(async () => waiting().forEach((one) => fireEvent.click(one)));
    expect(calls("familyMeeting:goOn")).toEqual([]);
    // One part with something is enough to know it.
    set({ answers: loading("late"), week: { coming: COMING } });
    expect(waiting().map((one) => one.textContent)).toEqual(["Not today", "We talked about it"]);
  });

  it("before that, and after it, nobody waits for it", () => {
    startAgenda([...ITEM, stored("b", "The trip in June")], { meetings: [meeting({ current: "a" })], answers: loading("coming", "late", "chores", "meals", "shopping") });
    show();
    expect(button("We talked about it")).toHaveAttribute("aria-disabled", "false");
    set({ meetings: [meeting({ current: IMPROVE })] });
    expect(button("Next")).toHaveAttribute("aria-disabled", "false");
    set({ meetings: [meeting({ current: END })] });
    expect(button("End the Meeting")).toHaveAttribute("aria-disabled", "false");
  });

  it("whoever follows looks at it alone, and it stays there when its last part goes meanwhile", async () => {
    startAgenda(ITEM, { meetings: [meeting({ current: "a" })], week: ALL });
    show(mia);
    await press("The week ahead");
    expect(at()).toBe("The week ahead");
    expect(calls("familyMeeting:goOn")).toEqual([]);
    set({ week: {} });
    expect(at()).toBe("The week ahead");
    expect(stops()).toContain("The week ahead");
  });

  it("a Meeting with no Agenda Item begins there, by the day of this phone", async () => {
    startAgenda([], { week: ALL });
    show(theo, "/meetings");
    await press("Start the Meeting");
    expect(calls("familyMeeting:start")).toEqual([{ week: { day: TODAY, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } }]);
    expect(at()).toBe("The week ahead");
  });
});

describe("on the page of the agenda", () => {
  it("is closed and the same whatever is there, and asked for only when somebody opens it", async () => {
    startAgenda([], { week: ALL });
    show(mia, "/meetings");
    const closed = text();
    expect(agenda.asked.filter((name) => name.startsWith("meetingParts"))).toEqual([]);
    set({ week: {} });
    expect(text()).toBe(closed);
    set({ week: ALL });
    await press("Show: The week ahead");
    expect(parts()).toEqual(["coming", "late", "chores", "meals", "shopping"]);
    expect(screen.queryByRole("link", { name: "Choose what is shown" })).toBeNull();
  });

  it("says when nothing is there", async () => {
    startAgenda([]);
    show(mia, "/meetings");
    await press("Show: The week ahead");
    expect(text()).toContain("Nothing waits here now.");
  });

  it("leads a Parent to where they choose", async () => {
    startAgenda([], { week: ALL });
    const router = show(dana, "/meetings");
    await press("Show: The week ahead");
    await act(async () => void fireEvent.click(link("Choose what is shown")));
    expect(router.state.location.pathname).toBe("/meetings/parts");
    expect(link("Back to Meetings")).toHaveAttribute("href", "/meetings");
  });
});

describe("what a Parent chooses", () => {
  const box = (name: string) => screen.getByRole("checkbox", { name }) as HTMLInputElement;
  const NAMES = ["The next 7 days", "Still open from before", "Chores and Rewards", "What we eat", "Shopping List"];
  const tick = (name: string) => act(async () => void fireEvent.click(box(name)));

  it("has everything on, until a Parent turns something off", async () => {
    show(dana, "/meetings/parts");
    expect(NAMES.map((name) => box(name).checked)).toEqual([true, true, true, true, true]);
    await tick("Still open from before");
    expect(calls("meetingParts:change")).toEqual([{ part: "late", isOn: false }]);
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(NAMES.map((name) => box(name).checked)).toEqual([true, false, true, true, true]);
    await tick("Still open from before");
    expect(agenda.off).toEqual([]);
  });

  it("says of each what it shows", () => {
    show(dana, "/meetings/parts");
    for (const name of NAMES) expect(box(name)).toHaveAccessibleDescription(/\w+/);
    expect(box("Chores and Rewards")).toHaveAccessibleDescription(/the others may guess who it is about/);
    expect(box("What we eat")).toHaveAccessibleDescription(/the words of one may have a name\. In a small Family the others may guess whose Wish it is/);
  });

  it("says “Saving…” until it is, also of two at once, and what was refused goes back", async () => {
    show(dana, "/meetings/parts");
    const go = holdLine(true);
    await tick("Shopping List");
    await tick("The next 7 days");
    expect(screen.getByText("Saving…")).toBeInTheDocument();
    expect([box("Shopping List").checked, box("The next 7 days").checked]).toEqual([false, false]);
    await go();
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(agenda.off).toEqual(["shopping", "coming"]);
    set({ failure: new ConvexError("Only a Parent chooses what the Family Meeting shows") });
    await tick("Chores and Rewards");
    expect(screen.getByRole("alert")).toHaveTextContent("Only a Parent chooses");
    expect(box("Chores and Rewards").checked).toBe(true);
    set({ failure: new ConvexError(NO_SUCH_PART) });
    await tick("Chores and Rewards");
    expect(screen.getByRole("button", { name: "Load the page again" })).toBeInTheDocument();
  });

  it("is not for a Child, who is asked nothing", () => {
    show(mia, "/meetings/parts");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(text()).toContain("Only a Parent chooses what the Family Meeting shows.");
    expect(agenda.asked).not.toContain("meetingParts:settings");
  });
});

describe("the Parents' Meeting", () => {
  it("has none of it, and asks for none of it", async () => {
    startAgenda([], { week: ALL, parents: { meetings: [meeting({ id: "p1", leaderId: "dana", current: IMPROVE })], dealt: [], lines: [], actions: [] } });
    agenda.viewer = dana;
    const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [{ pathname: "/meetings/parents", state: { at: "now" } }] });
    render(<RouterProvider router={router} />);
    await press("Show it");
    expect(stops()).toEqual(["How we improve as a familyWe are here", "The end"]);
    expect(agenda.asked.filter((name) => PARTS_ASKED.includes(name))).toEqual([]);
  });
});
