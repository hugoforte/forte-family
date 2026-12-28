// A Project as a board: its columns, how a card moves by keyboard, by tap and with a
// mouse, where the focus is then and what is said. All Members, Projects and Tasks
// are made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { backend, dana, kim, mia, project, refresh, startBackend, task, theo, type Stored } from "../test/taskBackend";
import { UNDO_MS } from "./taskTicks";

vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: () => {} }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

// A Saturday, 10:00 in New York.
const NOW = Date.UTC(2026, 11, 26, 15);
const TODAY = Date.UTC(2026, 11, 26) / 86_400_000;

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const press = (name: string | RegExp, detail = 0) => act(async () => void fireEvent.click(button(name), { detail }));
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const main = () => screen.getByRole("main");
// The titles in a column, or a list.
const rows = (name: string) => {
  const found = screen.queryByRole("list", { name });
  return found && [...found.querySelectorAll(".row-title")].map((title) => title.textContent);
};
const columns = () => [...main().querySelectorAll<HTMLElement>("[data-section]")];
const board = () => Object.fromEntries(columns().map((column) => [column.querySelector("h2")!.textContent, [...column.querySelectorAll(".row-title")].map((title) => title.textContent)]));
const cardOf = (title: string) => screen.getByText(title, { selector: ".row-title" }).closest<HTMLElement>("[data-task]")!;
const said = () => screen.getAllByRole("status").map((one) => one.textContent).join("");
const sent = (name = "projects:moveTask") => backend.calls.filter(([called]) => called === name).map(([, args]) => args);
const elsewhere = (id: string, over: Partial<Stored>) => {
  backend.tasks = backend.tasks.map((one) => (one._id === id ? { ...one, ...over } : one));
  refresh();
};
// The answers wait until `go`.
const slow = () => {
  let go = () => {};
  backend.answer = new Promise((resolve) => (go = resolve));
  return async () => await act(async () => go());
};

function show(viewer = dana, at = "/tasks/project/shed") {
  backend.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}
const showBoard = async (viewer = dana) => {
  show(viewer);
  await press("Board");
};

const SECTIONS = [
  { id: "buy", name: "Buy" },
  { id: "do", name: "Do" },
  { id: "after", name: "Afterwards" },
];
const inShed = (id: string, title: string, over: Partial<Stored> = {}) => task(id, title, { projectId: "shed", assigneeId: undefined, ...over });
const LIST = { Buy: ["Paint", "Nails", "Brush"], Do: ["Sand"], Afterwards: [] };

let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(window, "scrollBy").mockImplementation(() => {});
  localStorage.clear();
  startBackend(
    [
      inShed("brush", "Brush", { sectionId: "buy" }),
      inShed("paint", "Paint", { sectionId: "buy", dueDay: TODAY }),
      inShed("nails", "Nails", { sectionId: "buy", dueDay: TODAY + 1 }),
      inShed("sand", "Sand", { sectionId: "do" }),
      inShed("color", "Pick a color", { doneAt: NOW - 60_000 }),
    ],
    [project("shed", "Paint the shed", { sections: SECTIONS }), project("hut", "Tree hut")],
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the choice of list or board", () => {
  it("is a list at first, and stays as picked on this device, for this Member and every Project", async () => {
    const pressed = () => ["List", "Board"].map((name) => button(name).getAttribute("aria-pressed"));
    show();
    expect(pressed()).toEqual(["true", "false"]);
    expect(columns()).toEqual([]);
    await press("Board");
    expect(pressed()).toEqual(["false", "true"]);
    expect(board()).toEqual(LIST);
    cleanup();
    show(dana, "/tasks/project/hut");
    expect(board()).toEqual({ "To do": [] });
    cleanup();
    show(kim);
    expect(pressed()).toEqual(["true", "false"]);
    cleanup();
    show();
    await press("List");
    cleanup();
    show();
    expect(columns()).toEqual([]);
  });

  it("holds until the page is loaded anew in a browser that keeps nothing, or something else", async () => {
    localStorage.setItem("ff-project-view:dana", "week");
    show();
    expect(columns()).toEqual([]);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Blocked");
    });
    await press("Board");
    expect(board()).toEqual(LIST);
  });

  it("keeps a new Task that is typed, and says nothing in the address", async () => {
    const router = show();
    fireEvent.change(screen.getByRole("textbox", { name: "Add a Task" }), { target: { value: "Glue" } });
    await press("Board");
    expect(screen.getByRole("textbox", { name: "Add a Task" })).toHaveValue("Glue");
    expect(router.state.location).toMatchObject({ pathname: "/tasks/project/shed", search: "" });
  });
});

describe("the board", () => {
  it("has a column for each section, those in none first, each with how many are open, and the done ones under it", async () => {
    backend.tasks = [...backend.tasks, inShed("ladder", "Borrow a ladder")];
    await showBoard();
    expect(board()).toEqual({ "In no section": ["Borrow a ladder"], ...LIST });
    expect(columns().map((column) => column.querySelector(".section-head")!.textContent)).toEqual(["In no section1 open", "Buy3 open", "Do1 open", "Afterwards0 open"]);
    expect(within(columns()[3]).getByText("Nothing here.")).toBeInTheDocument();
    expect(rows("Done")).toEqual(["Pick a color"]);
    await press("Go to what is done");
    expect(screen.getByRole("heading", { name: "Done" })).toHaveFocus();
  });

  it("offers no way to what is done where nothing is", async () => {
    backend.tasks = backend.tasks.filter(({ _id }) => _id !== "color");
    await showBoard();
    noButton("Go to what is done");
  });

  it("has the order that the list has", async () => {
    backend.projects = backend.projects.map((p) => ({ ...p, orders: [{ sectionId: "buy", taskIds: ["brush", "paint"] }] }));
    show();
    expect(rows("Buy")).toEqual(["Brush", "Paint", "Nails"]);
    await press("Board");
    expect(board().Buy).toEqual(["Brush", "Paint", "Nails"]);
  });

  it("stays, by due day and with no way to move, when the backend is one from before it again", async () => {
    await showBoard();
    const inRow = ({ _id, title, sectionId, dueDay }: Stored, i: number) => ({ _id, title, sectionId, dueDay, createdAt: i, shownTo: "everyone", isDone: false, tick: "allow" });
    const open = backend.tasks.filter(({ doneAt }) => doneAt === undefined);
    backend.answers["projects:project"] = { ...backend.projects[0], tasks: open.map(inRow), done: [], openCount: open.length, doneCount: 0, add: "allow", change: "allow" };
    refresh();
    expect(board()).toEqual(LIST);
    noButton(/^Move: /);
  });

  it("ticks with Undo in the place of Move, and says how many are open by then", async () => {
    await showBoard();
    await act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: "Done: Nails" }), { detail: 0 }));
    expect(board().Buy).toEqual(LIST.Buy);
    expect(columns()[0]).toHaveTextContent("2 open");
    noButton("Move: Nails");
    expect(button("Undo: Nails")).toBeInTheDocument();
    await later(UNDO_MS + 1000);
    expect(board().Buy).toEqual(["Paint", "Brush"]);
    expect(rows("Done")).toEqual(["Nails", "Pick a color"]);
  });

  it("counts no tap on a box that just came there in another column, and each right after the board is opened", async () => {
    await showBoard();
    const tap = async (title: string) => await act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: `Done: ${title}` }), { detail: 1 }));
    await tap("Paint");
    expect(sent("tasks:tick")).toHaveLength(1);
    elsewhere("sand", { sectionId: "after" });
    await tap("Sand");
    expect(sent("tasks:tick")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("The list changed just as you tapped");
    await later(1000);
    await tap("Sand");
    expect(sent("tasks:tick")).toHaveLength(2);
  });
});

describe("a move with the buttons of a card", () => {
  it("goes up and down in its section, one place at a time, with the focus where it was, and says where the card is", async () => {
    await showBoard();
    await press("Move: Brush");
    expect(button("Move: Brush")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: "Move “Brush”" })).toBeInTheDocument();
    expect(button("Down")).toHaveAttribute("aria-disabled", "true");
    button("Up").focus();
    await press("Up");
    expect(board().Buy).toEqual(["Paint", "Brush", "Nails"]);
    expect(said()).toContain("“Brush” moved: 2 of 3 in “Buy”.");
    await press("Up");
    expect(board().Buy).toEqual(["Brush", "Paint", "Nails"]);
    expect(button("Up")).toHaveFocus();
    expect(button("Up")).toHaveAttribute("aria-disabled", "true");
    await press("Up");
    await press("Down");
    expect(board().Buy).toEqual(["Paint", "Brush", "Nails"]);
    // Never with a section: it may be in another one by now.
    expect(sent()).toEqual([
      { projectId: "shed", taskId: "brush", beside: { taskId: "nails", side: "before" }, timeZone: "America/New_York" },
      { projectId: "shed", taskId: "brush", beside: { taskId: "paint", side: "before" }, timeZone: "America/New_York" },
      { projectId: "shed", taskId: "brush", beside: { taskId: "paint", side: "after" }, timeZone: "America/New_York" },
    ]);
  });

  it("goes to another section, or to none, and the focus goes along", async () => {
    await showBoard();
    await press("Move: Paint");
    const names = [...screen.getByRole("group", { name: "Move “Paint”" }).querySelectorAll("button")].map((one) => one.textContent);
    expect(names).toEqual(["Up", "Down", "In no section", "Do", "Afterwards"]);
    button("Move to Do").focus();
    await press("Move to Do");
    expect(board()).toEqual({ Buy: ["Nails", "Brush"], Do: ["Paint", "Sand"], Afterwards: [] });
    expect(said()).toContain("“Paint” moved: 1 of 2 in “Do”.");
    expect(button("Move: Paint")).toHaveFocus();
    expect(button("Move: Paint")).toHaveAttribute("aria-expanded", "false");
    await press("Move: Paint");
    button("Move to In no section").focus();
    await press("Move to In no section");
    expect(board()).toEqual({ "In no section": ["Paint"], Buy: ["Nails", "Brush"], Do: ["Sand"], Afterwards: [] });
    expect(said()).toContain("“Paint” moved: 1 of 1 in no section.");
    expect(button("Move: Paint")).toHaveFocus();
    expect(sent()).toMatchObject([{ sectionId: "do" }, { sectionId: null }]);
  });

  it("scrolls along with a keyboard, and leaves the page where it is for a finger", async () => {
    await showBoard();
    const focused = vi.spyOn(HTMLElement.prototype, "focus");
    for (const [title, detail] of [["Paint", 0], ["Nails", 1]] as const) {
      await press(`Move: ${title}`);
      button("Move to Do").focus();
      focused.mockClear();
      await press("Move to Do", detail);
      expect(focused.mock.calls).toContainEqual([{ preventScroll: detail > 0 }]);
    }
  });

  it("up or down keeps the card where it is on the screen, so that the next tap is for it too", async () => {
    await showBoard();
    // Each card is 60 high, and they stand under one another.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const all = [...document.querySelectorAll("[data-task]")];
      return { top: 60 * all.indexOf(this), height: 60 } as DOMRect;
    });
    await press("Move: Brush");
    await press("Up", 1);
    expect(vi.mocked(window.scrollBy).mock.calls).toEqual([[0, -60]]);
  });

  it("takes a second tap in a hurry for nothing but the same two buttons, where the page could not scroll along", async () => {
    const router = show();
    await press("Board");
    for (const [title, way] of [["Brush", "Up"], ["Paint", "Move to Do"]] as const) {
      await press(`Move: ${title}`, 1);
      await press(way, 1);
      const before = sent().length;
      // What is under the finger now: another button of the card, or another card.
      if (way === "Up") await press("Move to Do", 1);
      await press("Move: Nails", 1);
      const link = screen.getByRole("link", { name: /^Nails/ });
      await act(async () => expect(fireEvent.click(link, { detail: 1 })).toBe(false));
      await act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: "Done: Nails" }), { detail: 1 }));
      expect(sent()).toHaveLength(before);
      expect(sent("tasks:tick")).toEqual([]);
      expect(button("Move: Nails")).toHaveAttribute("aria-expanded", "false");
      expect(router.state.location.pathname).toBe("/tasks/project/shed");
      await later(1000);
    }
    // The keyboard is where it was, and goes on at once.
    await press("Move: Brush");
    await press("Down", 1);
    await press("Up", 1);
    await press("Move to Do");
    expect(sent().slice(-3)).toMatchObject([{ beside: { side: "after" } }, { beside: { side: "before" } }, { sectionId: "do" }]);
  });

  it("takes a tap in a hurry at another place on the glass, which was aimed", async () => {
    const router = show();
    await press("Board");
    const tap = (what: HTMLElement, clientX: number, clientY: number) => act(async () => void fireEvent.click(what, { detail: 1, clientX, clientY }));
    await tap(button("Move: Brush"), 300, 200);
    await tap(button("Move to Do"), 200, 300);
    // The finger does not come down twice at the very same point.
    await tap(button("Move: Nails"), 220, 320);
    expect(button("Move: Nails")).toHaveAttribute("aria-expanded", "false");
    // A neighbor is at least the size of a button away.
    await tap(button("Move: Nails"), 200, 344);
    expect(button("Move: Nails")).toHaveAttribute("aria-expanded", "true");
    await tap(button("Up"), 200, 400);
    await tap(screen.getByRole("link", { name: /^Paint/ }), 40, 100);
    expect(router.state.location.pathname).not.toBe("/tasks/project/shed");
  });

  it("opens the buttons of one card at a time, and closes them with Escape", async () => {
    await showBoard();
    await press("Move: Paint");
    await press("Move: Nails");
    expect(screen.getAllByRole("group", { name: /^Move “/ })).toHaveLength(1);
    button("Up").focus();
    fireEvent.keyDown(button("Up"), { key: "Escape" });
    expect(screen.queryByRole("group", { name: /^Move “/ })).toBeNull();
    expect(button("Move: Nails")).toHaveFocus();
    await press("Move: Nails");
    await press("Move: Nails");
    expect(screen.queryByRole("group", { name: /^Move “/ })).toBeNull();
  });

  it("shows at once, before it is saved, and several in a row", async () => {
    await showBoard();
    const go = slow();
    await press("Move: Brush");
    await press("Up");
    await press("Up");
    await press("Move to Do");
    expect(board()).toEqual({ Buy: ["Paint", "Nails"], Do: ["Brush", "Sand"], Afterwards: [] });
    expect(backend.tasks.find(({ _id }) => _id === "brush")!.sectionId).toBe("buy");
    await go();
    expect(board()).toEqual({ Buy: ["Paint", "Nails"], Do: ["Brush", "Sand"], Afterwards: [] });
    expect(button("Move: Brush")).toHaveFocus();
  });

  it("goes back when it is not saved, with the focus, and says why until the next one", async () => {
    await showBoard();
    backend.failure = new ConvexError("That section is gone; pick another");
    await press("Move: Paint");
    button("Move to Do").focus();
    await press("Move to Do");
    expect(board()).toEqual(LIST);
    expect(button("Move: Paint")).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("“Paint” was not moved. That section is gone; pick another");
    expect(said()).not.toContain("moved");
    await later(20_000);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    backend.failure = null;
    await press("Move: Paint");
    await press("Move to Do");
    expect(screen.queryByRole("alert")).toBeNull();
    await later(7_000);
    expect(said()).not.toContain("moved: ");
  });

  it("is not made beside a Task that somebody moved elsewhere, nor out of the section that they moved this one to", async () => {
    await showBoard();
    await press("Move: Brush");
    // On its way here, but not on the page yet.
    backend.tasks = backend.tasks.map((one) => (one._id === "nails" ? { ...one, sectionId: "do" } : one));
    await press("Up");
    expect(screen.getByRole("alert")).toHaveTextContent("The Task beside it was moved or finished meanwhile; look at them again");
    expect(board()).toEqual({ Buy: ["Paint", "Brush"], Do: ["Nails", "Sand"], Afterwards: [] });
  });

  it("does not take the focus back from where the Member went meanwhile", async () => {
    await showBoard();
    const go = slow();
    await press("Move: Paint");
    await press("Move to Do");
    act(() => button("Move: Nails").focus());
    await go();
    expect(button("Move: Nails")).toHaveFocus();
    // Nor later, when it is nowhere.
    act(() => button("Move: Nails").blur());
    refresh();
    expect(document.body).toHaveFocus();
  });

  it("says without a connection that it waits", async () => {
    await showBoard();
    const go = slow();
    await press("Move: Paint");
    await press("Move to Do");
    backend.connection = { isWebSocketConnected: false, connectionRetries: 3 };
    refresh();
    expect(main()).toHaveTextContent("No connection. What you changed is saved as soon as there is one");
    await go();
    expect(main()).not.toHaveTextContent("What you changed is saved");
  });

  it("has only up and down in a Project without sections", async () => {
    backend.projects = backend.projects.map((p) => ({ ...p, sections: [] }));
    backend.tasks = backend.tasks.map((one) => ({ ...one, sectionId: undefined }));
    await showBoard();
    await press("Move: Nails");
    expect([...screen.getByRole("group", { name: "Move “Nails”" }).querySelectorAll("button")].map((one) => one.textContent)).toEqual(["Up", "Down"]);
    expect(screen.queryByText("Move to")).toBeNull();
    await press("Up");
    expect(said()).toContain("“Nails” moved: 1 of 4 in “To do”.");
  });

  it("is offered to a Child for what they may tick or added, and in a Project of their own for all", async () => {
    backend.tasks = [inShed("hers", "Hers", { assigneeId: "mia" }), inShed("anyone", "Anyone's"), inShed("his", "His", { assigneeId: "theo" }), inShed("asked", "Asked for", { ownerId: "theo", assigneeId: "mia" })];
    const moved = () => screen.queryAllByRole("button", { name: /^Move: / }).map((one) => one.getAttribute("aria-label")!.slice(6));
    await showBoard(theo);
    expect(moved()).toEqual(["Anyone's", "His", "Asked for"]);
    cleanup();
    await showBoard(mia);
    expect(moved()).toEqual(["Hers", "Anyone's", "Asked for"]);
    cleanup();
    backend.levels = { mia: "suggest" };
    show(mia);
    expect(moved()).toEqual([]);
    cleanup();
    backend.levels = {};
    backend.projects = backend.projects.map((p) => ({ ...p, ownerId: "theo" }));
    show(theo);
    expect(moved()).toEqual(["Hers", "Anyone's", "His", "Asked for"]);
  });
});

describe("the way back to the order by due day", () => {
  const SORT = "Sort the Tasks in “Buy” by due day";

  it("is there for a section that was given an order, asks first, and leaves the focus on its heading", async () => {
    await showBoard();
    noButton(/^Sort/);
    await press("Move: Brush");
    await press("Up");
    confirmed.mockReturnValue(false);
    await press(SORT);
    expect(confirmed).toHaveBeenLastCalledWith("Sort the Tasks in “Buy” by due day? The order that they were given is lost, for everyone.");
    expect(sent("projects:sortByDay")).toEqual([]);
    confirmed.mockReturnValue(true);
    button(SORT).focus();
    await press(SORT);
    expect(sent("projects:sortByDay")).toEqual([{ projectId: "shed", sectionId: "buy" }]);
    expect(board()).toEqual(LIST);
    expect(screen.getByRole("heading", { name: "Buy" })).toHaveFocus();
    expect(said()).toContain("The Tasks in “Buy” are by due day again.");
    noButton(/^Sort/);
  });

  it("is on the list too, which has the same order, for whoever may change the Project", async () => {
    backend.projects = backend.projects.map((p) => ({ ...p, orders: [{ sectionId: "buy", taskIds: ["brush"] }] }));
    show(theo);
    expect(rows("Buy")).toEqual(["Brush", "Paint", "Nails"]);
    noButton(/^Sort/);
    cleanup();
    show();
    expect(screen.getAllByRole("button", { name: /^Sort/ })).toHaveLength(1);
    button(SORT).focus();
    await press(SORT);
    expect(rows("Buy")).toEqual(LIST.Buy);
    expect(screen.getByRole("heading", { name: "Buy" })).toHaveFocus();
    expect(said()).toContain("The Tasks in “Buy” are by due day again.");
    noButton(/^Sort/);
  });

  it("says why it did not come off", async () => {
    backend.projects = backend.projects.map((p) => ({ ...p, orders: [{ sectionId: "buy", taskIds: ["brush"] }] }));
    await showBoard();
    backend.failure = new Error("Server Error");
    await press(SORT);
    expect(screen.getByRole("alert")).toHaveTextContent("The Tasks in “Buy” are not by due day. Something went wrong. Try again.");
    expect(board().Buy).toEqual(["Brush", "Paint", "Nails"]);
  });

  it("is for whoever may change the Project", async () => {
    backend.projects = backend.projects.map((p) => ({ ...p, orders: [{ sectionId: "buy", taskIds: ["brush"] }] }));
    await showBoard(theo);
    noButton(/^Sort/);
    expect(button("Move: Brush")).toBeInTheDocument();
  });
});

describe("a card that is dragged with a mouse", () => {
  // Each column is 100 wide, and each card 60 high, from 100 down.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const card = this.closest<HTMLElement>("[data-task]");
      const column = this.closest<HTMLElement>("[data-section]");
      if (this === card && column) {
        const top = 100 + 60 * [...column.querySelectorAll("[data-task]")].indexOf(card);
        return { top, height: 60, bottom: top + 60, left: 0, right: 100 } as DOMRect;
      }
      return { top: 0, height: 700, bottom: 700, left: 0, right: 300 } as DOMRect;
    });
    document.elementFromPoint = (x) => columns()[Math.floor(x / 100)] ?? null;
  });
  // The click after a drag, which opens nothing, is waited for no longer.
  afterEach(() => later(10));
  const at = (x: number, y: number) => ({ clientX: x, clientY: y });
  const down = (title: string, over: object = {}) => fireEvent.pointerDown(cardOf(title), { pointerType: "mouse", button: 0, ...at(50, 120), ...over });
  const to = (x: number, y: number, buttons = 1) => act(async () => void fireEvent.pointerMove(window, { ...at(x, y), buttons }));
  const up = () => act(async () => void fireEvent.pointerUp(window));
  const drops = () => [...main().querySelectorAll<HTMLElement>("[data-drop]")].map((one) => [one.querySelector("h2, .row-title")!.textContent, one.dataset.drop]);

  it("goes between two others in another column, with a line there meanwhile", async () => {
    await showBoard();
    down("Sand", at(150, 120));
    await to(50, 140);
    expect(cardOf("Sand")).toHaveAttribute("data-dragged", "true");
    expect(drops()).toEqual([["Nails", "before"]]);
    await to(50, 640);
    expect(drops()).toEqual([["Brush", "after"]]);
    await to(50, 200);
    expect(drops()).toEqual([["Brush", "before"]]);
    await up();
    expect(board()).toEqual({ Buy: ["Paint", "Nails", "Sand", "Brush"], Do: [], Afterwards: [] });
    expect(sent()).toMatchObject([{ taskId: "sand", sectionId: "buy", beside: { taskId: "brush", side: "before" } }]);
    expect(said()).toContain("“Sand” moved: 3 of 4 in “Buy”.");
    expect(drops()).toEqual([]);
  });

  it("goes into an empty column, and to another place in its own without its section", async () => {
    await showBoard();
    down("Paint");
    await to(250, 300);
    expect(drops()).toEqual([["Afterwards", "in"]]);
    await up();
    expect(board().Afterwards).toEqual(["Paint"]);
    down("Nails");
    await to(50, 400);
    await up();
    expect(board().Buy).toEqual(["Brush", "Nails"]);
    expect(sent().at(-1)).toEqual({ projectId: "shed", taskId: "nails", beside: { taskId: "brush", side: "after" }, timeZone: "America/New_York" });
    // Its page does not go from under the mouse.
    expect(vi.mocked(window.scrollBy).mock.calls.filter(([, y]) => y !== (0 as unknown))).toEqual([]);
  });

  it("is the mouse's alone: a finger on the glass meanwhile neither leads it nor ends it", async () => {
    await showBoard();
    const finger = { pointerId: 7, pointerType: "touch" };
    down("Paint", { pointerId: 1 });
    await act(async () => void fireEvent.pointerMove(window, { ...at(250, 300), buttons: 1, pointerId: 1 }));
    expect(drops()).toEqual([["Afterwards", "in"]]);
    await act(async () => void fireEvent.pointerMove(window, { ...at(150, 300), buttons: 1, ...finger }));
    await act(async () => void fireEvent.pointerMove(window, { ...at(150, 300), buttons: 0, ...finger }));
    await act(async () => void fireEvent.pointerUp(window, finger));
    await act(async () => void fireEvent.pointerCancel(window, finger));
    expect(drops()).toEqual([["Afterwards", "in"]]);
    expect(sent()).toEqual([]);
    await act(async () => void fireEvent.pointerUp(window, { pointerId: 1 }));
    expect(board().Afterwards).toEqual(["Paint"]);
  });

  it("goes nowhere when the browser ends the drag, or the board is gone meanwhile", async () => {
    await showBoard();
    for (const end of [() => act(() => void fireEvent.pointerCancel(window)), () => press("List")]) {
      down("Nails", at(50, 180));
      await to(150, 200);
      expect(drops()).toEqual([["Sand", "after"]]);
      await end();
      expect(drops()).toEqual([]);
      // Nothing scrolls along any more either.
      vi.mocked(window.scrollBy).mockClear();
      for (let i = 0; i < 3; i++) await act(() => new Promise<void>((next) => requestAnimationFrame(() => next())));
      expect(window.scrollBy).not.toHaveBeenCalled();
      await up();
    }
    expect(sent()).toEqual([]);
  });

  it("stays where it is let go in its own place, outside the board, or after Escape", async () => {
    await showBoard();
    down("Nails", at(50, 180));
    await to(50, 200);
    expect(drops()).toEqual([]);
    await up();
    down("Nails", at(50, 180));
    await to(950, 200);
    await up();
    down("Nails", at(50, 180));
    await to(150, 200);
    expect(drops()).toEqual([["Sand", "after"]]);
    act(() => void fireEvent.keyDown(window, { key: "Escape" }));
    expect(drops()).toEqual([]);
    await up();
    expect(sent()).toEqual([]);
    expect(board()).toEqual(LIST);
  });

  it("opens no Task by the click that ends it, and the next click does", async () => {
    const router = show();
    await press("Board");
    const link = screen.getByRole("link", { name: /^Nails/ });
    down("Nails", at(50, 180));
    await to(50, 200);
    await up();
    // Nor does the browser itself follow the link.
    await act(async () => expect(fireEvent.click(link)).toBe(false));
    expect(router.state.location.pathname).toBe("/tasks/project/shed");
    await later(10);
    await act(async () => void fireEvent.click(link));
    expect(router.state.location.pathname).toBe("/tasks/task/nails");
  });

  it("opens no Task either when Escape ended it and the button goes up later", async () => {
    const router = show();
    await press("Board");
    down("Nails", at(50, 180));
    await to(150, 200);
    act(() => void fireEvent.keyDown(window, { key: "Escape" }));
    await to(50, 180);
    expect(main().querySelector("[data-dragged]")).toBeNull();
    await up();
    await act(async () => expect(fireEvent.click(screen.getByRole("link", { name: /^Nails/ }))).toBe(false));
    expect(router.state.location.pathname).toBe("/tasks/project/shed");
    expect(sent()).toEqual([]);
  });

  it("ends once the button is up, also where the page did not hear of that", async () => {
    await showBoard();
    down("Nails", at(50, 180));
    await to(150, 200, 0);
    expect(main().querySelector("[data-dragged]")).toBeNull();
    down("Nails", at(50, 180));
    await to(150, 200);
    expect(drops()).toEqual([["Sand", "after"]]);
    await to(150, 210, 0);
    expect(drops()).toEqual([]);
    await up();
    expect(sent()).toEqual([]);
  });

  it("is no drag for a click that shakes, a finger, another button of the mouse, or a card that is not theirs to move", async () => {
    backend.tasks = [...backend.tasks, inShed("his", "His", { assigneeId: "theo", sectionId: "do" })];
    await showBoard(mia);
    for (const [title, over, x] of [["Paint", {}, 53], ["Paint", { pointerType: "touch" }, 250], ["Paint", { button: 2 }, 250], ["His", {}, 250]] as const) {
      down(title, over);
      await to(x, 120);
      expect(main().querySelector("[data-dragged]")).toBeNull();
      await up();
    }
    expect(sent()).toEqual([]);
  });
});
