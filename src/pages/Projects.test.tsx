import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAME_OF_PARENTS } from "../../convex/lib/familyMeetingRules";
import { markOf, markOfWords, MAX_FINISHED_SHOWN } from "../../convex/lib/taskRules";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { backend, dana, kim, project, refresh, startBackend, task, theo, type StoredProject } from "../test/taskBackend";
import { UNDO_MS } from "./taskTicks";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

// A Saturday, 10:00 in New York.
const NOW = Date.UTC(2026, 11, 26, 15);
const TODAY = Date.UTC(2026, 11, 26) / 86_400_000;

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const FIELDS = { selector: "input, select" };
const field = (label: string) => screen.getByLabelText(label, FIELDS) as HTMLInputElement;
const picked = (label: string) => field(label).querySelector("option:checked")!.textContent;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const options = (label: string) => [...field(label).querySelectorAll("option")].map((o) => o.textContent);
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const follow = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("link", { name })));
const box = (title: string) => screen.getByRole("checkbox", { name: `Done: ${title}` });
const tick = (title: string) => act(async () => void fireEvent.click(box(title), { detail: 0 }));
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const main = () => screen.getByRole("main");
const headings = () => within(main()).getAllByRole("heading").map((h) => h.textContent!.trim());
const rows = (list: string) => {
  const found = screen.queryByRole("list", { name: list });
  return found && within(found).queryAllByRole("listitem").map((row) => row.querySelector(".row-main, .task-link")!.textContent);
};
const lines = () => screen.queryAllByRole("textbox", { name: /^Section \d/ }).map((line) => (line as HTMLInputElement).value);
const sent = (name: string) => backend.calls.filter(([called]) => called === name).map(([, args]) => args);
const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
// As a change by somebody else, or on another device.
const elsewhere = (id: string, over: Partial<StoredProject> | null) => {
  backend.projects = backend.projects.flatMap((p) => (p._id !== id ? [p] : over ? [{ ...p, ...over, version: p.version + 1 }] : []));
  refresh();
};

function show(at = "/tasks/project/shed", viewer = dana) {
  backend.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

const SECTIONS = [
  { id: "buy", name: "Buy" },
  { id: "do", name: "Do" },
  { id: "after", name: "Afterwards" },
];

let logged: ReturnType<typeof vi.spyOn>;
let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.clear();
  signOut.mockReset();
  startBackend(
    [
      task("paint", "Buy green paint", { projectId: "shed", sectionId: "buy", dueDay: TODAY - 1 }),
      task("brush", "Buy a brush", { projectId: "shed", sectionId: "buy", assigneeId: undefined, dueDay: TODAY - 2 }),
      task("door", "Sand the door", { projectId: "shed", sectionId: "do", ownerId: "kim", assigneeId: "theo", dueDay: TODAY }),
      task("ladder", "Ask to borrow a ladder", { projectId: "shed", assigneeId: undefined }),
      task("color", "Pick a color", { projectId: "shed", doneAt: NOW - 60_000, doneById: "kim" }),
      task("boat", "Book the boat", { projectId: "party" }),
      task("cake", "Order the cake", { projectId: "party" }),
      task("plants", "Water the plants"),
    ],
    [
      project("shed", "Paint the shed", { sections: SECTIONS }),
      project("party", "Kim's surprise", { shownTo: "owner", color: "pink" }),
      project("taxes", "Taxes", { ownerId: "kim", shownTo: "parents", color: "blue" }),
      project("hut", "Tree hut", { ownerId: "theo", shownTo: "owner", color: "green" }),
      project("trip", "Trip to the lake", { finishedAt: NOW - 86_400_000 }),
    ],
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the page of Projects", () => {
  it("lists the open ones that this Member sees, with how far each is and who else sees it", () => {
    show("/tasks/projects");
    expect(rows("Projects")).toEqual(["Paint the shed 1 of 5 done", "Kim's surprise 0 of 2 done · Only you", "Taxes No Tasks yet · The Parents", "Tree hut No Tasks yet · Theo Marlowe and the Parents"]);
    expect(screen.getByRole("link", { name: /^Paint the shed/ })).toHaveAttribute("href", "/tasks/project/shed");
    expect(screen.getByRole("link", { name: "Back to More" })).toBeInTheDocument();
  });

  it.each([
    ["another Parent", kim, ["Paint the shed 1 of 5 done", "Taxes No Tasks yet · The Parents", "Tree hut No Tasks yet · Theo Marlowe and the Parents"]],
    ["a Child", theo, ["Paint the shed 1 of 5 done", "Tree hut No Tasks yet · Only you and your Parents"]],
  ])("gives %s no sign of a Private one", async (_, viewer, seen) => {
    show("/tasks/projects", viewer);
    expect(rows("Projects")).toEqual(seen);
    await press("Show finished Projects");
    expect(main().textContent).not.toMatch(/surprise|boat|cake/);
  });

  it("shares a bar with the lists of Tasks", async () => {
    const router = show("/tasks");
    const bar = () => within(screen.getByRole("navigation", { name: "Tasks and Projects" }));
    expect(bar().getByRole("link", { name: "Tasks" })).toHaveAttribute("aria-current", "page");
    expect(bar().getByRole("link", { name: "Projects" })).not.toHaveAttribute("aria-current");
    await act(async () => void fireEvent.click(bar().getByRole("link", { name: "Projects" })));
    expect(router.state.location.pathname).toBe("/tasks/projects");
    expect(bar().getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "page");
    expect(bar().getByRole("link", { name: "Tasks" })).not.toHaveAttribute("aria-current");
  });

  it("shows the finished ones when asked, and goes there", async () => {
    show("/tasks/projects");
    expect(main().textContent).not.toContain("Trip to the lake");
    await press("Show finished Projects");
    expect(rows("Finished")).toEqual(["Trip to the lake No Tasks yet"]);
    expect(screen.getByRole("heading", { name: "Finished" })).toHaveFocus();
    noButton("Show finished Projects");
  });

  it("shows more finished ones, and says when there are none", async () => {
    backend.projects = Array.from({ length: 25 }, (_, i) => project(`old${i}`, `Old one ${i}`, { finishedAt: NOW - i }));
    show("/tasks/projects");
    await press("Show finished Projects");
    expect(rows("Finished")).toHaveLength(20);
    await press("Show more");
    expect(rows("Finished")).toHaveLength(25);
    noButton("Show more");
    backend.projects = [];
    refresh();
    expect(screen.getByText("None yet.")).toBeInTheDocument();
    expect(screen.getByText(/^No Projects yet\./)).toBeInTheDocument();
  });

  it("says why there is nothing where a Parent turned Tasks Off, and offers nothing to a Member who may only see", () => {
    backend.levels.dana = "see";
    show("/tasks/projects");
    expect(rows("Projects")).toHaveLength(4);
    noButton("New Project");
    backend.levels.dana = "off";
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Tasks");
    expect(main().textContent).not.toMatch(/shed|surprise/);
  });
});

describe("a new Project", () => {
  const start = async (viewer = dana) => {
    const router = show("/tasks/projects", viewer);
    await press("New Project");
    return router;
  };

  it("has a name, a color, who sees it and sections, and is on the list then", async () => {
    await start();
    expect(screen.getByRole("heading", { name: "New Project" })).toHaveFocus();
    expect(options("Who sees it")).toEqual(["Everyone", "The Parents", "Only me"]);
    expect(field("Who sees it").value).toBe("everyone");
    type("Name", "  Garden  ");
    type("Color", "green");
    type("Who sees it", "parents");
    await press("Add a section");
    expect(field("Section 1")).toHaveFocus();
    type("Section 1", "Dig");
    fireEvent.keyDown(field("Section 1"), { key: "Enter" });
    type("Section 2", "Plant");
    await press("Add a section");
    await press("Add");
    expect(sent("projects:add")).toEqual([{ name: "Garden", color: "green", shownTo: "parents", sections: [{ name: "Dig" }, { name: "Plant" }] }]);
    expect(screen.getByRole("status")).toHaveTextContent("“Garden” was added.");
    expect(rows("Projects")).toContain("Garden No Tasks yet · The Parents");
    // It asks nothing: who sees a new one is on the form.
    expect(confirmed).not.toHaveBeenCalled();
  });

  it("of a Child is their own, seen by the Parents either way", async () => {
    await start(theo);
    expect(options("Who sees it")).toEqual(["Everyone", "Only me and my Parents"]);
    type("Name", "Lego town");
    type("Who sees it", "owner");
    await press("Add");
    expect(sent("projects:add")).toEqual([{ name: "Lego town", color: "teal", shownTo: "owner", sections: [] }]);
    expect(rows("Projects")).toContain("Lego town No Tasks yet · Only you and your Parents");
  });

  it("keeps each word when it is not saved, and says why", async () => {
    await start();
    type("Name", "Garden");
    backend.failure = new ConvexError("One Member has at most 50 open Projects. Finish or delete some first");
    await press("Add");
    expect(screen.getByRole("alert")).toHaveTextContent("One Member has at most 50 open Projects. Finish or delete some first");
    expect(field("Name").value).toBe("Garden");
    expect(logged).not.toHaveBeenCalled();
    backend.failure = new Error("[CONVEX M(projects:add)] Server Error: Garden");
    await press("Add");
    expect(logged.mock.calls).toEqual([["A Project could not be saved"]]);
  });

  it("is sent once, however often it is pressed", async () => {
    await start();
    type("Name", "Garden");
    let answered = () => {};
    backend.answer = new Promise((resolve) => (answered = resolve));
    await press("Add");
    await press("Saving…");
    await act(async () => answered());
    expect(sent("projects:add")).toHaveLength(1);
  });

  it("has the browser ask before what is typed goes with the page, wherever the Member is", async () => {
    await start();
    expect(asks()).toBe(false);
    type("Name", "Garden");
    expect(asks()).toBe(true);
    await follow("More");
    expect(asks()).toBe(true);
  });

  it("is where it was after a look at another Project, which does not take its place", async () => {
    const router = await start();
    type("Name", "Garden");
    await act(async () => void router.navigate("/tasks/project/shed"));
    noButton("Change");
    await follow("Go back to it");
    expect(router.state.location.pathname).toBe("/tasks/projects");
    expect(field("Name").value).toBe("Garden");
    expect(screen.getByText("You wrote this and did not save it yet.")).toBeInTheDocument();
    confirmed.mockReturnValue(false);
    await press("Cancel");
    expect(field("Name").value).toBe("Garden");
    confirmed.mockReturnValue(true);
    await press("Cancel");
    expect(button("New Project")).toHaveFocus();
  });

  it("with nothing typed is closed when the Member leaves the page", async () => {
    const router = await start();
    await act(async () => void router.navigate("/tasks/project/shed"));
    await act(async () => void router.navigate("/tasks/projects"));
    expect(button("New Project")).toBeInTheDocument();
  });

  it("is asked about at a sign-out, which leads back to it, and leaves nothing behind", async () => {
    const router = await start();
    type("Name", "Garden for Kim");
    await act(async () => void router.navigate("/more"));
    await press("Sign out");
    expect(main()).toHaveTextContent("What you wrote about a Project is not saved.");
    await press(/^Go back/);
    expect(router.state.location.pathname).toBe("/tasks/projects");
    expect(field("Name").value).toBe("Garden for Kim");
    expect(leftBehind(document.title, router.state.location, { ...localStorage }, { ...sessionStorage })).not.toContain("Garden");
  });
});

describe("the page of a Project", () => {
  it("has its Tasks by section, what is late with its day, and the empty sections", () => {
    show();
    expect(headings()).toEqual(["Paint the shed", "In no section", "Buy", "Do", "Afterwards", "Done"]);
    expect(main()).toHaveTextContent("Owner: You · Seen by: Everyone · 1 of 5 done");
    expect(rows("In no section")).toEqual(["Ask to borrow a ladder Anyone"]);
    expect(rows("Buy")!.map((row) => row!.replace(/Thu.*24/, "Thu, Dec 24"))).toEqual(["Buy a brush Anyone · Thu, Dec 24 (late)", "Buy green paint You · Yesterday (late)"]);
    expect(rows("Do")).toEqual(["Sand the door Theo Marlowe · Today"]);
    expect(screen.queryByRole("list", { name: "Afterwards" })).toBeEmptyDOMElement();
    expect(within(main()).getAllByText("Nothing here.")).toHaveLength(1);
    expect(rows("Done")).toEqual(["Pick a color You · Done by Kim Marlowe, 1 min ago"]);
    expect(screen.getByRole("link", { name: "Back to Projects" })).toHaveAttribute("href", "/tasks/projects");
  });

  it("without sections is one list, and says when nothing is left", async () => {
    show("/tasks/project/party");
    expect(headings()).toEqual(["Kim's surprise", "To do"]);
    expect(main()).toHaveTextContent("Seen by: Only you · 0 of 2 done");
    backend.tasks = [];
    refresh();
    expect(screen.getByText("Nothing to do.")).toBeInTheDocument();
    expect(main()).toHaveTextContent("Seen by: Only you · No Tasks yet");
  });

  it.each([
    ["another Parent's Private one", "/tasks/project/party"],
    ["one that was deleted or never was", "/tasks/project/nothing"],
  ])("says the same of %s, and no word of what it is", (_, at) => {
    show(at, kim);
    expect(main().textContent).toBe("ProjectThere is no such Project, or you may not open it");
  });

  it("says in plain words that it could not load", () => {
    backend.answers["projects:project"] = new Error("[CONVEX Q(projects:project)] Server Error");
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("This Project could not load. Try again in a moment.");
  });

  it("leaves no word of itself in the document's title, the address or the history of a Task in it", async () => {
    const router = show("/tasks/project/party");
    expect(leftBehind(document.title, router.state.location)).not.toMatch(/surprise|Book/);
    await follow(/^Book the boat/);
    expect(leftBehind(document.title, router.state.location, { ...localStorage }, { ...sessionStorage })).not.toMatch(/surprise|Book/);
  });

  it("ticks with Undo in its place, and counts", async () => {
    show();
    await tick("Buy green paint");
    expect(rows("Buy")).toHaveLength(2);
    expect(box("Buy green paint")).toHaveAttribute("aria-checked", "true");
    expect(main()).toHaveTextContent("2 of 5 done");
    await press("Undo: Buy green paint");
    expect(main()).toHaveTextContent("1 of 5 done");
    // Undo gave the focus to the box, whose row stays under the keyboard. A tick
    // right after it would be the second tap of two.
    box("Buy green paint").blur();
    await later(1000);
    await tick("Buy green paint");
    await later(UNDO_MS + 1000);
    expect(rows("Buy")).toHaveLength(1);
    expect(rows("Done")!.map((row) => row!.split(" You")[0])).toEqual(["Buy green paint", "Pick a color"]);
  });

  it("moves no row for a tick, nor for one that is not saved", async () => {
    backend.tasks = ["Oats", "Milk", "Eggs"].map((title) => task(title, title, { projectId: "shed", sectionId: "buy" }));
    show();
    await tick("Oats");
    const inOrder = () => rows("Buy")!.map((row) => row!.split(" ")[0]);
    expect(inOrder()).toEqual(["Oats", "Milk", "Eggs"]);
    backend.failure = new ConvexError("There is no such Task, or you may not open it");
    await tick("Milk");
    expect(inOrder()).toEqual(["Oats", "Milk", "Eggs"]);
    const problem = screen.getByRole("alert");
    expect(problem).toHaveTextContent("“Milk” is not saved as done.");
    expect(screen.getByRole("list", { name: "Buy" }).compareDocumentPosition(problem)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows all the done ones when asked, and keeps what is there while they load", async () => {
    backend.tasks = Array.from({ length: 30 }, (_, i) => task(`t${i}`, `Number ${i}`, { projectId: "shed", doneAt: NOW - i * 60_000 }));
    show();
    expect(rows("Done")).toHaveLength(20);
    backend.answers["projects:project"] = "loading";
    await press("Show all 30 done ones");
    expect(rows("Done")).toHaveLength(20);
    delete backend.answers["projects:project"];
    refresh();
    expect(rows("Done")).toHaveLength(30);
    noButton(/Show all/);
  });

  it("puts the focus on the done ones once the button that asked for them is gone, and takes it from nothing else", async () => {
    backend.tasks = Array.from({ length: 30 }, (_, i) => task(`t${i}`, `Number ${i}`, { projectId: "shed", doneAt: NOW - i * 60_000 }));
    show();
    expect(document.body).toHaveFocus();
    button(/^Show all/).focus();
    await press(/^Show all/);
    expect(screen.getByRole("heading", { name: "Done" })).toHaveFocus();
    cleanup();
    show();
    backend.answers["projects:project"] = "loading";
    button(/^Show all/).focus();
    await press(/^Show all/);
    field("Add a Task").focus();
    delete backend.answers["projects:project"];
    refresh();
    expect(field("Add a Task")).toHaveFocus();
  });

  it("leads to a Task, which leads back to it", async () => {
    const router = show();
    await follow(/^Buy green paint/);
    expect(router.state.location.pathname).toBe("/tasks/task/paint");
    expect(screen.getByRole("link", { name: "Open the Project" })).toHaveAttribute("href", "/tasks/project/shed");
    await follow("Back to Project");
    expect(router.state.location.pathname).toBe("/tasks/project/shed");
  });

  it("offers a Member who may only see nothing to change, on the list and on the board", async () => {
    backend.levels.dana = "see";
    show();
    const buttons = () => within(main()).queryAllByRole("button").map((one) => one.textContent);
    expect(buttons()).toEqual(["List", "Board", "Go to what is done"]);
    await press("Board");
    expect(buttons()).toEqual(["List", "Board", "Go to what is done"]);
    expect(within(main()).queryAllByRole("checkbox")).toEqual([]);
    expect(screen.queryByLabelText("Add a Task")).toBeNull();
  });
});

describe("a new Task in a Project", () => {
  it("goes to its section, for Anyone, and is seen as the Project is", async () => {
    show();
    type("Add a Task", "Buy tape");
    expect(screen.queryByLabelText("Who sees it")).toBeNull();
    expect(field("Add a Task")).toHaveAccessibleDescription("Seen by: Everyone");
    expect(options("Section")).toEqual(["None", "Buy", "Do", "Afterwards"]);
    type("Section", "buy");
    await press("Add");
    expect(sent("tasks:add")).toEqual([{ title: "Buy tape", projectId: "shed", sectionId: "buy", shownTo: "everyone", subtasks: [] }]);
    expect(rows("Buy")).toHaveLength(3);
    expect(screen.getByText("“Buy tape” was added.")).toBeInTheDocument();
    // The next one goes to the same section.
    type("Add a Task", "Buy nails");
    expect(field("Section").value).toBe("buy");
    // Who sees the next one outside a Project is not told by it.
    expect({ ...localStorage }).toEqual({});
  });

  it("is one's own where nobody else sees it, and offers nobody who does not", async () => {
    show("/tasks/project/party");
    type("Add a Task", "Invite the guests");
    expect(field("Add a Task")).toHaveAccessibleDescription("Seen by: Only you");
    expect(options("For")).toEqual(["Me", "Anyone"]);
    await press("Add");
    expect(sent("tasks:add")).toEqual([{ title: "Invite the guests", assigneeId: "dana", projectId: "party", shownTo: "owner", subtasks: [] }]);
    cleanup();
    show("/tasks/project/taxes");
    type("Add a Task", "Find the letters");
    expect(options("For")).toEqual(["Me", "Anyone", "Kim Marlowe"]);
  });

  it("is not added to a section that went meanwhile, and says so", async () => {
    show();
    type("Add a Task", "Buy tape");
    type("Section", "buy");
    elsewhere("shed", { sections: [SECTIONS[1]] });
    expect(picked("Section")).toBe("One that is gone");
    await press("Add");
    expect(screen.getByRole("alert")).toHaveTextContent("That section is gone; pick another");
    expect(field("Add a Task").value).toBe("Buy tape");
    type("Section", "do");
    await press("Add");
    expect(rows("Do")).toHaveLength(2);
  });

  it("is not added at once when the Project is shown to others since it was begun", async () => {
    show("/tasks/project/party");
    type("Add a Task", "Hide the present");
    elsewhere("party", { shownTo: "everyone" });
    await press("Add");
    expect(backend.calls).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent("Who sees this Project changed while you wrote. Seen by: Everyone. Add it again if that is right.");
    expect(field("Add a Task").value).toBe("Hide the present");
    await press("Add");
    expect(sent("tasks:add")).toMatchObject([{ title: "Hide the present", projectId: "party", shownTo: "everyone" }]);
    // The next one begins with who sees it now.
    type("Add a Task", "Rent a tent");
    await press("Add");
    expect(sent("tasks:add")).toHaveLength(2);
  });

  it("stays when the Project goes from under it, and can be added without it", async () => {
    show("/tasks/project/shed", kim);
    type("Add a Task", "Buy tape");
    elsewhere("shed", { shownTo: "owner" });
    expect(screen.getByRole("alert")).toHaveTextContent("There is no such Project, or you may not open it");
    expect(main().textContent).not.toMatch(/shed|paint/i);
    expect(field("Add a Task").value).toBe("Buy tape");
    type("Who sees it", "owner");
    await press("Add");
    expect(sent("tasks:add")).toEqual([{ title: "Buy tape", assigneeId: "kim", shownTo: "owner", subtasks: [] }]);
    expect(screen.queryByLabelText("Add a Task")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("“Buy tape” was added.");
  });

  it("waits on its own page, one in each Project, and a sign-out asks about them once", async () => {
    const router = show();
    type("Add a Task", "Buy tape");
    await act(async () => void router.navigate("/tasks/project/party"));
    expect(field("Add a Task").value).toBe("");
    type("Add a Task", "Invite the guests");
    await act(async () => void router.navigate("/tasks/project/shed"));
    expect(field("Add a Task").value).toBe("Buy tape");
    expect(asks()).toBe(true);
    await act(async () => void router.navigate("/more"));
    await press("Sign out");
    expect(main()).toHaveTextContent("What you wrote about a new Task is not saved.");
    await press(/^Go back/);
    expect(router.state.location.pathname).toBe("/tasks/project/shed");
  });
});

describe("the form of a Project", () => {
  const change = async (at = "/tasks/project/shed", viewer = dana) => {
    const router = show(at, viewer);
    await press("Change");
    return router;
  };

  it("opens with what the Project has, and saves what was changed without a question", async () => {
    await change();
    expect([field("Name").value, field("Color").value, field("Who sees it").value, lines()]).toEqual(["Paint the shed", "teal", "everyone", ["Buy", "Do", "Afterwards"]]);
    type("Name", "Paint the old shed");
    type("Section 2", "Work");
    await press("Save");
    expect(sent("projects:change")).toEqual([
      {
        projectId: "shed",
        version: 1,
        name: "Paint the old shed",
        color: "teal",
        sections: [
          { id: "buy", name: "Buy" },
          { id: "do", name: "Work" },
          { id: "after", name: "Afterwards" },
        ],
      },
    ]);
    expect(confirmed).not.toHaveBeenCalled();
    expect(headings()).toContain("Work");
    expect(rows("Work")).toHaveLength(1);
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });

  it("moves a section up, with the focus on it, and says what a removed one leaves", async () => {
    await change();
    noButton("Move section 1 up");
    await press("Move section 3 up");
    expect(lines()).toEqual(["Buy", "Afterwards", "Do"]);
    expect(button("Move section 2 up")).toHaveFocus();
    await press("Move section 2 up");
    expect(lines()).toEqual(["Afterwards", "Buy", "Do"]);
    expect(field("Section 1")).toHaveFocus();
    expect(screen.queryByText(/stay in the Project/)).toBeNull();
    await press("Remove section 2");
    expect(field("Section 2")).toHaveFocus();
    expect(screen.getByText("The Tasks of a section that you remove stay in the Project.")).toBeInTheDocument();
    await press("Save");
    expect(sent("projects:change")).toMatchObject([{ sections: [{ id: "after" }, { id: "do" }] }]);
  });

  it("says that a section goes when its name is wiped, too", async () => {
    await change();
    type("Section 2", " ");
    expect(screen.getByText("The Tasks of a section that you remove stay in the Project.")).toBeInTheDocument();
    await press("Save");
    expect(sent("projects:change")).toMatchObject([{ sections: [{ id: "buy" }, { id: "after" }] }]);
  });

  it("names who will see the Project and its Tasks before they do, and saves nothing on a no", async () => {
    await change("/tasks/project/party");
    type("Who sees it", "everyone");
    confirmed.mockReturnValue(false);
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see “Kim's surprise” and its 2 Tasks. Go on?");
    expect(backend.calls).toEqual([]);
    expect(field("Who sees it").value).toBe("everyone");
    confirmed.mockReturnValue(true);
    await press("Save");
    expect(sent("projects:change")).toMatchObject([{ projectId: "party", shownTo: "everyone", tasks: 2 }]);
  });

  it("asks once more when a Task in it came of a Parents' Meeting, and stays open on a no", async () => {
    await change("/tasks/project/party");
    type("Who sees it", "everyone");
    confirmed.mockReturnValueOnce(true).mockReturnValueOnce(false);
    backend.failure = new ConvexError(CAME_OF_PARENTS);
    await press("Save");
    expect(confirmed).toHaveBeenLastCalledWith(expect.stringMatching(/^Some of this came of a Parents' Meeting, /));
    expect(sent("projects:change")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field("Who sees it").value).toBe("everyone");
    confirmed.mockImplementationOnce(() => true).mockImplementationOnce(() => {
      backend.failure = null;
      return true;
    });
    await press("Save");
    await act(async () => {});
    // With what the page showed, so that the yes is to no other words.
    expect(sent("projects:change").at(-1)).toMatchObject({ projectId: "party", shownTo: "everyone", tasks: 2, isTold: true, words: expect.stringMatching(/^\w+-\w+$/) });
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });

  it("says yes to the words of each Task in it, also of the finished ones that the page did not show before", async () => {
    const finished = Array.from({ length: 30 }, (_, i) => task(`old-${i}`, `Finished ${i}`, { projectId: "party", doneAt: NOW - 60_000 * (i + 1), doneById: "dana" }));
    backend.tasks = [...backend.tasks, ...finished];
    await change("/tasks/project/party");
    expect(backend.limits.at(-1)).toBeLessThan(finished.length);
    type("Who sees it", "everyone");
    await press("Save");
    expect(sent("projects:change")).toMatchObject([{ tasks: 32, words: markOfWords(backend.tasks.filter(({ projectId }) => projectId === "party")) }]);
  });

  it("asks again, with the new count, when a Task came in while the question was open", async () => {
    await change("/tasks/project/party");
    type("Who sees it", "everyone");
    // Not on the page yet when the Member says yes.
    backend.tasks = [...backend.tasks, task("ring", "Hide the ring", { projectId: "party" })];
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("This Project changed since; look at it again");
    expect(field("Who sees it").value).toBe("everyone");
    refresh();
    await press("Save");
    expect(confirmed).toHaveBeenLastCalledWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see “Kim's surprise” and its 3 Tasks. Go on?");
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });

  it("asks again when another Task took the place of one while the question was open, though there are as many", async () => {
    await change("/tasks/project/party");
    type("Who sees it", "everyone");
    const [first, ...others] = backend.tasks.filter((t) => t.projectId === "party");
    backend.tasks = [...backend.tasks.filter((t) => t !== first), task("ring", "Hide the ring", { projectId: "party" })];
    expect(others).toHaveLength(1);
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("This Project changed since; look at it again");
    refresh();
    await press("Save");
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });

  it("names who will no longer see them, and what comes of their part", async () => {
    await change();
    type("Who sees it", "parents");
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith(
      "Theo Marlowe and Mia Marlowe will no longer see “Paint the shed” and its 5 Tasks. What was given to them there is for Anyone then. Go on?",
    );
  });

  it("says how many Tasks leave it and whose they are, done ones that are not on the page too", async () => {
    backend.tasks = [
      ...backend.tasks,
      ...Array.from({ length: 30 }, (_, i) => task(`t${i}`, `Number ${i}`, { projectId: "shed", ownerId: "theo", doneAt: NOW - 90_000 - i })),
      task("mias", "Pick flowers", { projectId: "shed", ownerId: "mia" }),
    ];
    await change();
    // The page reads all of them only once it has to say how many.
    expect(backend.limits).toEqual([20]);
    type("Who sees it", "parents");
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith(
      "Theo Marlowe and Mia Marlowe will no longer see “Paint the shed” and its 36 Tasks. But 30 Tasks that Theo Marlowe added and 1 Task that Mia Marlowe added leave it and stay theirs, seen by them and the Parents. What else was given to them there is for Anyone then. Go on?",
    );
    expect(sent("projects:change")).toMatchObject([{ shownTo: "parents", tasks: 36 }]);
    expect(backend.limits.slice(0, 2)).toEqual([20, 2000]);
  });

  it("has no other Project load all its done Tasks meanwhile", async () => {
    const router = await change("/tasks/project/party");
    type("Who sees it", "everyone");
    await act(async () => void router.navigate("/tasks/project/shed"));
    expect(backend.limits).toEqual([20, 2000, 20]);
  });

  it("asks nothing yet while the Tasks that it counts are not here", async () => {
    backend.tasks = [...backend.tasks, ...Array.from({ length: 30 }, (_, i) => task(`t${i}`, `Number ${i}`, { projectId: "shed", ownerId: "theo", doneAt: NOW - 90_000 - i }))];
    await change();
    backend.answers["projects:project"] = "loading";
    type("Who sees it", "parents");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await press("Loading…");
    expect(confirmed).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    backend.answers["projects:project"] = new Error("Server Error");
    refresh();
    await press("Save");
    expect(confirmed).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("The Tasks could not load. Try again in a moment");
    expect(sent("projects:change")).toEqual([]);
    delete backend.answers["projects:project"];
    refresh();
    await press("Save");
    expect(sent("projects:change")).toHaveLength(1);
  });

  it("names the Child whose Project it is, and says nothing of Tasks where there are none", async () => {
    backend.projects = backend.projects.map((p) => (p._id === "hut" ? { ...p, shownTo: "everyone" } : p));
    await change("/tasks/project/hut");
    type("Who sees it", "owner");
    confirmed.mockReturnValue(false);
    await press("Save");
    expect(confirmed).toHaveBeenLastCalledWith("Mia Marlowe will no longer see “Tree hut”. Go on?");
    backend.tasks = [task("nails", "Buy nails", { projectId: "hut" })];
    refresh();
    await press("Save");
    expect(confirmed).toHaveBeenLastCalledWith(
      "Mia Marlowe will no longer see “Tree hut” and its 1 Task. What was given to them there is for Anyone then. Go on?",
    );
  });

  it("does not say that the Project is gone for want of an answer, nor that a form just opened was left", async () => {
    await change();
    type("Name", "Mine");
    expect(screen.queryByText("You wrote this and did not save it yet.")).toBeNull();
    backend.answers["projects:project"] = new Error("Server Error");
    refresh();
    expect(screen.queryByText(/no longer open/)).toBeNull();
    expect(button("Save")).toBeInTheDocument();
  });

  it("does not ask when it goes back to how it was, and does not send that", async () => {
    await change();
    type("Who sees it", "owner");
    type("Who sees it", "everyone");
    type("Name", "Shed");
    await press("Save");
    expect(confirmed).not.toHaveBeenCalled();
    expect(sent("projects:change")[0]).not.toHaveProperty("shownTo");
  });

  it("does not show it to others while it cannot name them", async () => {
    await change("/tasks/project/party");
    type("Who sees it", "everyone");
    backend.answers["members:list"] = "loading";
    refresh();
    await press("Loading…");
    expect(confirmed).not.toHaveBeenCalled();
    expect(backend.calls).toEqual([]);
    // Other words need nobody's name.
    type("Who sees it", "owner");
    type("Name", "Surprise");
    await press("Save");
    expect(sent("projects:change")).toMatchObject([{ name: "Surprise" }]);
  });

  it("offers who sees it to the Owner, and to a Parent for a Child's", async () => {
    await change("/tasks/project/taxes");
    expect(screen.queryByLabelText("Who sees it")).toBeNull();
    cleanup();
    await change("/tasks/project/hut");
    expect(options("Who sees it")).toEqual(["Everyone", "Theo Marlowe and the Parents"]);
    type("Who sees it", "everyone");
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Mia Marlowe will see “Tree hut”. Go on?");
  });

  it("warns as soon as somebody else changed it, with what it says now, and loads that when asked", async () => {
    await change();
    type("Name", "Mine");
    elsewhere("shed", { name: "Paint the barn", sections: [SECTIONS[0]] });
    expect(screen.getByText("This Project was changed while you were editing it.")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "The Project as it is now" })).getByText("Paint the barn")).toBeInTheDocument();
    expect(field("Name").value).toBe("Mine");
    await press("Save");
    expect(sent("projects:change")).toMatchObject([{ version: 1 }]);
    await press("Load the current version");
    expect([field("Name").value, lines()]).toEqual(["Paint the barn", ["Buy"]]);
  });

  it("does not warn of a tick in it", async () => {
    await change();
    backend.tasks = backend.tasks.map((t) => ({ ...t, doneAt: NOW }));
    refresh();
    expect(screen.queryByText(/was changed while/)).toBeNull();
  });

  it("keeps what is typed when the Project goes, and makes a new one of it", async () => {
    await change("/tasks/project/shed", kim);
    type("Name", "Our shed");
    elsewhere("shed", null);
    expect(screen.getByText("You can no longer open this Project.")).toBeInTheDocument();
    noButton("Save");
    await press("Make it a new Project");
    await press("Add");
    expect(sent("projects:add")).toEqual([{ name: "Our shed", color: "teal", shownTo: "everyone", sections: [{ name: "Buy" }, { name: "Do" }, { name: "Afterwards" }] }]);
    expect(screen.getByRole("status")).toHaveTextContent("“Our shed” was added.");
  });

  it("asks before Cancel loses what is typed, and gives the focus back", async () => {
    await change();
    await press("Cancel");
    expect(confirmed).not.toHaveBeenCalled();
    expect(button("Change")).toHaveFocus();
  });
});

describe("the end of a Project", () => {
  it("is to finish it, which says what becomes of its open Tasks, and it can be opened again", async () => {
    show();
    confirmed.mockReturnValue(false);
    await press("Finish");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("4 Tasks are still open. They stay in the Project, and off the lists of Tasks. Finish it?");
    expect(backend.calls).toEqual([]);
    confirmed.mockReturnValue(true);
    await press("Finish");
    expect(sent("projects:finish")).toEqual([{ projectId: "shed", finished: true }]);
    expect(screen.getByText("This Project is finished. Its open Tasks are on no other list.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Add a Task")).toBeNull();
    expect(rows("Do")).toHaveLength(1);
    await press("Open again");
    expect(sent("projects:finish")).toHaveLength(2);
    expect(field("Add a Task")).toBeInTheDocument();
  });

  it("asks nothing when all is done", async () => {
    backend.tasks = backend.tasks.map((t) => ({ ...t, doneAt: NOW }));
    show();
    await press("Finish");
    expect(confirmed).not.toHaveBeenCalled();
    expect(sent("projects:finish")).toHaveLength(1);
  });

  it("keeps a new Task that is typed in sight when somebody finishes it", () => {
    show();
    type("Add a Task", "Buy tape");
    elsewhere("shed", { finishedAt: NOW });
    expect(field("Add a Task").value).toBe("Buy tape");
  });

  it("can be to delete it, which asks with the count and says that only the Backup brings it back", async () => {
    const router = show();
    const ofShed = backend.tasks.filter((t) => t.projectId === "shed").map((t) => t._id);
    confirmed.mockReturnValue(false);
    await press("Delete");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith(
      "Delete the Project “Paint the shed”? Its 5 Tasks, done or not, are deleted with it. To keep them, finish the Project instead. Only the Backup brings it back.",
    );
    expect(backend.calls).toEqual([]);
    confirmed.mockReturnValue(true);
    await press("Delete");
    expect(sent("projects:remove")).toEqual([{ projectId: "shed", version: 1, tasks: 5, which: markOf(ofShed) }]);
    expect(router.state.location.pathname).toBe("/tasks/projects");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(screen.getByRole("status")).toHaveTextContent("“Paint the shed” was deleted.");
    expect(screen.getByRole("status")).toHaveFocus();
    expect(rows("Projects")).toHaveLength(3);
  });

  it("is about the done ones too that are not on the page, and asks once however often it is pressed", async () => {
    backend.tasks = [...backend.tasks, ...Array.from({ length: 30 }, (_, i) => task(`t${i}`, `Number ${i}`, { projectId: "shed", doneAt: NOW - 90_000 - i }))];
    const router = show();
    let connect = () => {};
    backend.answer = new Promise<void>((resolve) => (connect = resolve));
    await press("Delete");
    await press("Delete");
    expect(confirmed).not.toHaveBeenCalled();
    await act(async () => connect());
    expect(confirmed).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Its 35 Tasks, done or not"));
    expect(sent("projects:remove")).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/tasks/projects");
  });

  it("asks nothing on another page, when the done ones came too late, and says when they do not come", async () => {
    backend.tasks = [...backend.tasks, ...Array.from({ length: 30 }, (_, i) => task(`t${i}`, `Number ${i}`, { projectId: "shed", doneAt: NOW - 90_000 - i }))];
    const router = show();
    let connect = () => {};
    backend.answer = new Promise<void>((resolve) => (connect = resolve));
    await press("Delete");
    await act(async () => void router.navigate("/tasks/projects"));
    await act(async () => connect());
    expect(confirmed).not.toHaveBeenCalled();
    await act(async () => void router.navigate("/tasks/project/shed"));
    backend.answers["projects:project"] = new ConvexError("There is no such Project, or you may not open it");
    await press("Delete");
    expect(main()).toHaveTextContent("There is no such Project, or you may not open it");
    expect(confirmed).not.toHaveBeenCalled();
  });

  it("asks in the words of one Task, or of none", async () => {
    backend.tasks = [task("boat", "Book the boat", { projectId: "party" })];
    show("/tasks/project/party");
    confirmed.mockReturnValue(false);
    await press("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete the Project “Kim's surprise”? Its 1 Task, done or not, is deleted with it. To keep it, finish the Project instead. Only the Backup brings it back.");
    await press("Finish");
    expect(confirmed).toHaveBeenLastCalledWith("1 Task is still open. It stays in the Project, and off the lists of Tasks. Finish it?");
    backend.tasks = [];
    refresh();
    await press("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete the Project “Kim's surprise”? It has no Tasks. Only the Backup brings it back.");
  });

  it("stays when it is not deleted, and says why", async () => {
    const router = show();
    backend.failure = new ConvexError("This Project changed since; look at it again");
    await press("Delete");
    expect(router.state.location.pathname).toBe("/tasks/project/shed");
    expect(main()).toHaveTextContent("This Project changed since; look at it again");
    expect(headings()).toContain("Paint the shed");
  });
});

describe("a slow answer on the page of a Project", () => {
  // Keeps every change on its way until it is called.
  const holdAnswers = () => {
    let answered = () => {};
    backend.answer = new Promise((resolve) => (answered = resolve));
    return () => act(async () => answered());
  };

  it("finishes it once, however often it is pressed, and asks nothing to open it again", async () => {
    show();
    const answered = holdAnswers();
    await press("Finish");
    await press("Finish");
    await answered();
    expect(sent("projects:finish")).toHaveLength(1);
    expect(confirmed).toHaveBeenCalledTimes(1);
    await press("Open again");
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(screen.getByText("This Project is open again.")).toBeInTheDocument();
  });

  it("says no refusal of a Project that is on its way out", async () => {
    show();
    holdAnswers();
    await press("Delete");
    expect(main()).toHaveTextContent("Deleting…");
    elsewhere("shed", null);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes nobody back to the list who went elsewhere while it was deleted", async () => {
    const router = show();
    const answered = holdAnswers();
    await press("Delete");
    await act(async () => void router.navigate("/chores"));
    await answered();
    expect(backend.projects.map(({ _id }) => _id)).not.toContain("shed");
    expect(router.state.location.pathname).toBe("/chores");
  });

  it("says without a connection that a new Task waits", async () => {
    show();
    type("Add a Task", "Buy tape");
    holdAnswers();
    await press("Add");
    backend.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    refresh();
    await later(10_000);
    expect(main()).toHaveTextContent("No connection. What you changed is saved as soon as there is one: keep this page open.");
  });
});

describe("a Project and another page", () => {
  it("keeps what came of a change until the Member goes elsewhere", async () => {
    const router = show();
    await press("Finish");
    await press("Open again");
    await act(async () => void router.navigate("/tasks/projects"));
    await act(async () => void router.navigate("/tasks/project/shed"));
    expect(screen.queryByText("This Project is open again.")).toBeNull();
    await press("Delete");
    expect(screen.getByText("“Paint the shed” was deleted.")).toBeInTheDocument();
    await act(async () => void router.navigate("/chores"));
    await act(async () => void router.navigate("/tasks/projects"));
    expect(screen.queryByText("“Paint the shed” was deleted.")).toBeNull();
  });

  it("does not take a Task that was just ticked in it to a list that it is not on", async () => {
    const router = show();
    await tick("Ask to borrow a ladder");
    await act(async () => void router.navigate("/tasks"));
    expect(screen.getByText("Water the plants")).toBeInTheDocument();
    expect(screen.queryByText("Ask to borrow a ladder")).toBeNull();
  });

  it("keeps the finished ones that are there while more load", async () => {
    backend.projects = Array.from({ length: 25 }, (_, i) => project(`old${i}`, `Old one ${i}`, { finishedAt: NOW - i }));
    show("/tasks/projects");
    await press("Show finished Projects");
    backend.answers["projects:finished"] = "loading";
    await press("Show more");
    expect(rows("Finished")).toHaveLength(20);
  });

  it("asks for no more finished ones than the backend gives, and says that these are not all", async () => {
    backend.projects = Array.from({ length: MAX_FINISHED_SHOWN + 1 }, (_, i) => project(`old${i}`, `Old one ${i}`, { finishedAt: NOW - i }));
    show("/tasks/projects");
    await press("Show finished Projects");
    // Only the last answer is drawn: hundreds of rows, over and over, take long.
    backend.answers["projects:finished"] = { projects: [], more: true };
    for (let shown = 20; shown < MAX_FINISHED_SHOWN; shown += 20) await press("Show more");
    delete backend.answers["projects:finished"];
    refresh();
    expect(rows("Finished")).toHaveLength(MAX_FINISHED_SHOWN);
    noButton("Show more");
    expect(screen.getByText(`These are the ${MAX_FINISHED_SHOWN} newest.`)).toBeInTheDocument();
  });

  it("says nothing later of what came of a change after the Member left the page", async () => {
    const router = show("/tasks/project/trip");
    const elsewhereAndBack = async (start: () => Promise<void>, answered: () => void) => {
      const at = router.state.location.pathname;
      let answer = () => {};
      backend.answer = new Promise((resolve) => (answer = resolve));
      await start();
      await act(async () => void router.navigate("/chores"));
      answered();
      await act(async () => answer());
      backend.answer = null;
      backend.failure = null;
      await act(async () => void router.navigate(at));
    };
    await elsewhereAndBack(() => press("Open again"), () => {});
    expect(button("Finish")).toBeInTheDocument();
    expect(screen.queryByText("This Project is open again.")).toBeNull();
    await elsewhereAndBack(() => press("Finish"), () => (backend.failure = new ConvexError("Not now")));
    expect(screen.queryByText("Not now")).toBeNull();
    await press("Change");
    type("Name", "Trip to the sea");
    await elsewhereAndBack(() => press("Save"), () => {});
    expect(headings()[0]).toBe("Trip to the sea");
    expect(screen.queryByText("Saved.")).toBeNull();
    await act(async () => void router.navigate("/tasks/projects"));
    await press("New Project");
    type("Name", "Rent a tent");
    await elsewhereAndBack(() => press("Add"), () => {});
    expect(rows("Projects")!.some((row) => row!.startsWith("Rent a tent"))).toBe(true);
    expect(screen.queryByText("“Rent a tent” was added.")).toBeNull();
  });

  it("is where a sign-out leads back to while a tick made there is not saved", async () => {
    // It is open in a finished one, so on no list.
    backend.projects = backend.projects.map((p) => (p._id === "shed" ? { ...p, finishedAt: NOW } : p));
    const router = show();
    backend.answer = new Promise(() => {});
    await tick("Ask to borrow a ladder");
    await press("Sign out");
    await press(/^Go back/);
    expect(router.state.location.pathname).toBe("/tasks/project/shed");
    await act(async () => void router.navigate("/more"));
    await press("Sign out");
    await press(/^Go back/);
    expect(router.state.location.pathname).toBe("/tasks/project/shed");
  });
});

describe("a Member who may only see from now on", () => {
  it("is refused what the page still offers, and keeps what is typed", async () => {
    show("/tasks/projects", theo);
    await press("New Project");
    type("Name", "Rent a tent");
    backend.levels.theo = "see";
    await press("Add");
    expect(screen.getByRole("alert")).toHaveTextContent("Access to Tasks is See: no changes");
    expect(field("Name").value).toBe("Rent a tent");
    expect(backend.projects.map(({ name }) => name)).not.toContain("Rent a tent");
  });
});

describe("a Member who may only suggest", () => {
  it("sends a new Project and a new Task in one to a Parent first", async () => {
    backend.levels.theo = "suggest";
    show("/tasks/projects", theo);
    await press("New Project");
    type("Name", "Lego town");
    await press("Send to a Parent");
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    expect(rows("Projects")).toHaveLength(2);
    cleanup();
    show("/tasks/project/shed", theo);
    type("Add a Task", "Clean the brushes");
    expect(screen.getByText("A Parent looks at it first.")).toBeInTheDocument();
    await press("Ask");
    expect(rows("In no section")).toHaveLength(1);
  });
});

describe("a Child on the page of a Project", () => {
  it("does all with their own", async () => {
    show("/tasks/project/hut", theo);
    expect(main()).toHaveTextContent("Owner: You · Seen by: Only you and your Parents");
    expect([button("Change"), button("Finish"), button("Delete")]).toHaveLength(3);
    await press("Change");
    type("Who sees it", "everyone");
    expect(button("Save")).toBeInTheDocument();
  });

  it("asks a Parent once it holds something of somebody else, for who sees it and to delete it", async () => {
    backend.tasks = [task("nails", "Buy nails", { projectId: "hut", assigneeId: undefined })];
    show("/tasks/project/hut", theo);
    await press("Ask a Parent to delete it");
    expect(confirmed).toHaveBeenLastCalledWith(expect.stringMatching(/^Ask a Parent to delete the Project “Tree hut”\?/));
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    await press("Change");
    type("Name", "Tree house");
    expect(button("Save")).toBeInTheDocument();
    type("Who sees it", "everyone");
    await press("Send to a Parent");
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    expect(headings()[0]).toBe("Tree hut");
  });

  it("asks a Parent about one that is somebody else's, and adds to it alone", async () => {
    show("/tasks/project/shed", theo);
    await press("Ask a Parent to finish it");
    expect(sent("projects:finish")).toHaveLength(1);
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    expect(button("Ask a Parent to delete it")).toBeInTheDocument();
    type("Add a Task", "Clean the brushes");
    await press("Add");
    expect(rows("In no section")).toContain("Clean the brushes Anyone");
    await press("Change");
    expect(screen.queryByLabelText("Who sees it")).toBeNull();
    expect(button("Send to a Parent")).toBeInTheDocument();
  });
});
