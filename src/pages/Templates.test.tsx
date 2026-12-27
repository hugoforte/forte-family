import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { backend, dana, kim, project, refresh, startBackend, task, template, theo, type StoredProject, type StoredTemplate } from "../test/taskBackend";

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
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const options = (label: string) => [...field(label).querySelectorAll("option")].map((o) => o.textContent);
const picked = (label: string) => field(label).querySelector("option:checked")!.textContent;
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const follow = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("link", { name })));
const main = () => screen.getByRole("main");
const alert = () => screen.getByRole("alert").textContent;
const rows = (list: string) => {
  const found = screen.queryByRole("list", { name: list });
  return found && within(found).queryAllByRole("listitem").map((row) => row.querySelector(".row-main")!.textContent);
};
// The fields of the Tasks in one section of the form.
const part = (legend: string) => screen.getByRole("group", { name: legend });
const lines = (legend: string) => within(part(legend)).queryAllByRole("textbox").map((line) => (line as HTMLInputElement).value);
const line = (legend: string, i: number) => within(part(legend)).getAllByRole("textbox")[i];
const within1 = (legend: string, name: string) => act(async () => void fireEvent.click(within(part(legend)).getByRole("button", { name })));
const sent = (name: string) => backend.calls.filter(([called]) => called === name).map(([, args]) => args as Record<string, unknown>);
const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const go = (router: ReturnType<typeof show>, to: string) => act(async () => void router.navigate(to));
// As a change by somebody else, or on another device.
const templateElsewhere = (id: string, over: Partial<StoredTemplate> | null) => {
  backend.templates = backend.templates.flatMap((one) => (one._id !== id ? [one] : over ? [{ ...one, ...over, version: one.version + 1 }] : []));
  refresh();
};
const projectElsewhere = (id: string, over: Partial<StoredProject> | null) => {
  backend.projects = backend.projects.flatMap((p) => (p._id !== id ? [p] : over ? [{ ...p, ...over, version: p.version + 1 }] : []));
  refresh();
};

function show(at: string, viewer = dana) {
  backend.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

const SECTIONS = [
  { id: "clothes", name: "Clothes" },
  { id: "gear", name: "Gear" },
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
      task("tent", "Pack the tent", { projectId: "trip", sectionId: "gear", dueDay: TODAY, notes: "In the attic", subtasks: [{ id: "a", title: "Count the pegs", done: true }] }),
      task("socks", "Warm socks", { projectId: "trip", sectionId: "clothes", ownerId: "theo", assigneeId: "theo" }),
      task("ferry", "Book the ferry", { projectId: "trip", doneAt: NOW - 60_000, doneById: "kim" }),
      task("boat", "Book the boat", { projectId: "party" }),
    ],
    [
      project("trip", "Trip to the lake", { sections: SECTIONS }),
      project("party", "Kim's surprise", { shownTo: "owner" }),
      project("empty", "Ideas"),
      project("hut", "Tree hut", { ownerId: "theo", shownTo: "owner", sections: [{ id: "buy", name: "Buy" }] }),
    ],
  );
  backend.templates = [
    template("camping", "Camping", {
      sections: SECTIONS,
      tasks: [
        { _id: "k0", title: "Check the weather", subtasks: [] },
        { _id: "k1", sectionId: "gear", title: "Tent", notes: "In the attic", subtasks: ["Pegs", "Poles"] },
        { _id: "k2", sectionId: "gear", title: "Rope", subtasks: [] },
      ],
    }),
    template("present", "Birthday of Kim", { shownTo: "owner", tasks: [{ _id: "k3", title: "Buy a present", subtasks: [] }] }),
    template("tax", "Taxes", { ownerId: "kim", shownTo: "parents", sections: [{ id: "mail", name: "Mail" }] }),
  ];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a Project that is saved as a template", () => {
  const open = async (at = "/tasks/project/trip", viewer = dana) => {
    const router = show(at, viewer);
    await press("Save as a template");
    return router;
  };
  const said = () => screen.getByText(/ in\.$|^Looking at what|^Nothing goes in/, { selector: "[role=status]" }).textContent;
  const rowsOf = (list: string) => within(screen.getByRole("list", { name: list })).getAllByRole("listitem").map((row) => row.textContent);
  const box = () => screen.getByRole("checkbox", { name: /^Also the/ }) as HTMLInputElement;
  const tap = () => act(async () => void fireEvent.click(box()));
  const kept = () => backend.templates.at(-1)!.tasks.map(({ title }) => title);
  const taskElsewhere = (id: string, over: object) => {
    backend.tasks = backend.tasks.map((t) => (t._id === id ? { ...t, ...over } : t));
    refresh();
  };

  it("has the done ones too once somebody wants them, as another press", async () => {
    await open();
    expect(screen.getByRole("checkbox", { name: "Also the 1 done one" })).not.toBeChecked();
    backend.failure = new ConvexError("One Member has at most 30 templates. Delete some first");
    await press("Save");
    expect(asks()).toBe(false);
    await tap();
    expect(asks()).toBe(true);
    expect(said()).toBe("3 Tasks and 2 sections go in.");
    expect(rowsOf("What goes in")).toEqual(["Book the ferry", "Warm socksClothes", "Pack the tentGear"]);
    backend.failure = null;
    await press("Save");
    const [first, second] = sent("projectTemplates:save");
    expect([first.withDone, second.withDone, first.key === second.key]).toEqual([false, true, false]);
    expect(kept()).toEqual(["Book the ferry", "Warm socks", "Pack the tent"]);
  });

  it.each([
    ["finished", { finishedAt: NOW }, {}],
    ["all done", {}, { doneAt: NOW, doneById: "dana" }],
  ])("has them at first when the Project is %s, and without them the sections alone", async (_, over, tasks) => {
    backend.projects = backend.projects.map((p) => (p._id === "trip" ? { ...p, ...over } : p));
    backend.tasks = backend.tasks.map((t) => (t.projectId === "trip" ? { ...t, ...tasks } : t));
    await open();
    expect(box()).toBeChecked();
    // Nobody typed anything.
    expect(asks()).toBe(false);
    expect(said()).toBe("3 Tasks and 2 sections go in.");
    await tap();
    expect(said()).toBe("doneAt" in tasks ? "2 sections go in." : "2 Tasks and 2 sections go in.");
    await tap();
    await press("Save");
    expect(kept()).toEqual(["Book the ferry", "Warm socks", "Pack the tent"]);
  });

  it("keeps the box as it was left when the Project changes meanwhile", async () => {
    await open();
    projectElsewhere("trip", { finishedAt: NOW });
    expect(box()).not.toBeChecked();
    taskElsewhere("socks", { doneAt: NOW });
    expect(screen.getByRole("checkbox", { name: "Also the 2 done ones" })).not.toBeChecked();
    expect(said()).toBe("1 Task and 2 sections go in.");
  });

  it("says what does not go in, of a Task that repeats and over 200", async () => {
    const washed = (i: number) => task(`wash${i}`, "Wash up", { projectId: "trip", doneAt: NOW - 10_000 + i, nextId: `wash${i + 1}` });
    backend.tasks = [...backend.tasks, washed(0), washed(1), task("wash2", "Wash up", { projectId: "trip", dueDay: TODAY })];
    await open();
    expect(screen.queryByRole("list", { name: "Not in it" })).toBeNull();
    await tap();
    expect(said()).toBe("4 Tasks and 2 sections go in.");
    expect(rowsOf("Not in it")).toEqual(["2 done ones are left out, because a Task that repeats goes in once."]);
    backend.tasks = [...backend.tasks.filter(({ _id }) => _id !== "wash0"), ...Array.from({ length: 197 }, (_, i) => task(`more${i}`, `Sock ${i + 1}`, { projectId: "trip" }))];
    refresh();
    expect(said()).toBe("200 Tasks and 2 sections go in.");
    expect(rowsOf("Not in it")).toEqual([
      "1 done one is left out, because a Task that repeats goes in once.",
      "1 Task has no room, because a template holds at most 200. The open ones go in first, then the ones that were done last.",
    ]);
    // The first 20, and the rest for whoever asks.
    expect(rowsOf("What goes in")).toHaveLength(20);
    await press("Show all 200");
    expect(rowsOf("What goes in")).toHaveLength(200);
    taskElsewhere("socks", { projectId: undefined });
    backend.tasks = [...backend.tasks, task("late", "Late", { projectId: "trip" }), task("later", "Later", { projectId: "trip" })];
    refresh();
    expect(rowsOf("Not in it")[1]).toMatch(/^2 Tasks have no room,/);
    // They go in as they stand on the page, so one in a section before others does.
    backend.projects = backend.projects.map((p) => (p._id === "trip" ? { ...p, sections: [{ id: "first", name: "First" }, { id: "rest", name: "Rest" }] } : p));
    backend.tasks = [...backend.tasks.map((t) => (t.projectId === "trip" ? { ...t, sectionId: "rest" } : t)), task("newest", "Newest", { projectId: "trip", sectionId: "first" })];
    refresh();
    expect(rowsOf("What goes in")![0]).toContain("Newest");
  });

  it("says before it saves what goes in, and saves nothing while that is not known, nor where it is nothing", async () => {
    backend.tasks = [...backend.tasks, task("idea", "Think", { projectId: "empty", doneAt: NOW })];
    await open("/tasks/project/empty");
    expect(said()).toBe("1 Task goes in.");
    await tap();
    expect(said()).toBe("Nothing goes in, so there is nothing to save.");
    expect(button("Save")).toHaveAttribute("aria-disabled", "true");
    await press("Save");
    backend.answers["projectTemplates:kept"] = "loading";
    await tap();
    expect(said()).toBe("Looking at what goes in…");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await press("Loading…");
    backend.answers["projectTemplates:kept"] = new Error("Server Error");
    refresh();
    expect(alert()).toBe("What goes in could not load, so nothing can be saved yet. Try again in a moment.");
    await press("Save");
    expect(sent("projectTemplates:save")).toEqual([]);
    delete backend.answers["projectTemplates:kept"];
    refresh();
    await press("Save");
    expect(kept()).toEqual(["Think"]);
  });

  it("has the name of the Project at first, says what is kept and what is left out, and can be started from then", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Save as a template" })).toHaveFocus();
    expect(field("Name of the template").value).toBe("Trip to the lake");
    expect(said()).toBe("2 Tasks and 2 sections go in.");
    expect(rowsOf("What goes in")).toEqual(["Warm socksClothes", "Pack the tentGear"]);
    noButton(/^Show/);
    expect(main()).toHaveTextContent("Each Task keeps its notes, its subtasks and its place, and nothing in it is ticked. Left out: who does a Task, its day and how it repeats.");
    expect(main()).toHaveTextContent("It is a copy. What changes in the Project later changes nothing in it, and it stays when the Project is deleted.");
    type("Name of the template", "  Trip packing ");
    await press("Save");
    expect(sent("projectTemplates:save")).toEqual([{ projectId: "trip", key: expect.stringMatching(/^\w+-\w+$/), name: "Trip packing", shownTo: "everyone", withDone: false, timeZone: "America/New_York" }]);
    // The button is at the foot of the page, and the news at its head.
    expect(screen.getByText("Saved as the template “Trip packing”. A new Project can start from it.")).toHaveFocus();
    expect(screen.getByRole("heading", { name: "Trip to the lake" })).toBeInTheDocument();
    await press("Save as a template");
    await press("Cancel");
    expect(button("Save as a template")).toHaveFocus();
    // It shows nothing to anybody new, so it asks nothing.
    expect(confirmed).not.toHaveBeenCalled();
  });

  it.each([
    ["one that everyone sees", "trip", dana, ["Everyone", "The Parents", "Only me"], "Everyone"],
    ["a Private one", "party", dana, ["Only me"], "Only me"],
    ["a Child's Private one, for a Parent", "hut", dana, ["The Parents", "Only me"], "The Parents"],
    ["a Child's Private one, for the Child", "hut", theo, ["Only me and my Parents"], "Only me and my Parents"],
  ])("of %s is offered to nobody who does not see the Project", async (_, id, viewer, choices, first) => {
    await open(`/tasks/project/${id}`, viewer);
    expect(options("Who sees it")).toEqual(choices);
    expect(picked("Who sees it")).toBe(first);
    await press("Save");
    expect(screen.getByText(/^Saved as the template/)).toBeInTheDocument();
  });

  it("follows the Project when that is shown to fewer while the form is open", async () => {
    await open();
    projectElsewhere("trip", { shownTo: "owner" });
    expect(options("Who sees it")).toEqual(["Only me"]);
    await press("Save");
    expect(sent("projectTemplates:save")).toMatchObject([{ shownTo: "owner" }]);
  });

  it.each([
    ["party", dana, "Only me", "owner"],
    ["hut", dana, "The Parents", "parents"],
    ["hut", theo, "Only me and my Parents", "owner"],
  ])("is seen by no more people than the form said when %s is shown to more while it is open", async (id, viewer, first, shownTo) => {
    await open(`/tasks/project/${id}`, viewer);
    expect(asks()).toBe(false);
    projectElsewhere(id, { shownTo: "everyone" });
    expect(options("Who sees it")).toContain("Everyone");
    expect(picked("Who sees it")).toBe(first);
    await press("Save");
    expect(sent("projectTemplates:save")).toMatchObject([{ shownTo }]);
  });

  it("says that no Task goes in where there is none", async () => {
    await open("/tasks/project/hut");
    expect(said()).toBe("1 section goes in.");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("list", { name: "What goes in" })).toBeNull();
    expect(main()).not.toHaveTextContent("Each Task");
  });

  it("is not offered where there is nothing to keep, nor to whoever may not make one, nor by an older backend", () => {
    show("/tasks/project/empty");
    noButton("Save as a template");
    cleanup();
    backend.levels.theo = "suggest";
    show("/tasks/project/trip", theo);
    noButton("Save as a template");
    cleanup();
    projectElsewhere("trip", { shownTo: "parents" });
    show("/tasks/project/trip", kim);
    noButton("Save as a template");
  });

  it("is saved once when the answer got lost, and as another one once something else is typed", async () => {
    await open();
    backend.losesAnswer = true;
    await press("Save");
    expect(field("Name of the template").value).toBe("Trip to the lake");
    expect(logged.mock.calls).toEqual([["A template could not be saved"]]);
    backend.losesAnswer = false;
    await press("Save");
    const [first, second] = sent("projectTemplates:save");
    expect(second.key).toBe(first.key);
    expect(backend.templates).toHaveLength(4);
    await press("Save as a template");
    backend.failure = new ConvexError("One Member has at most 30 templates. Delete some first");
    await press("Save");
    expect(alert()).toBe("One Member has at most 30 templates. Delete some first");
    type("Name of the template", "Another");
    await press("Save");
    type("Who sees it", "owner");
    await press("Save");
    const [, , ...others] = sent("projectTemplates:save");
    expect(others).toHaveLength(3);
    expect(new Set([first, ...others].map(({ key }) => key)).size).toBe(4);
  });

  it("waits until the Project and the Family are here again, and says when the Project could not load", async () => {
    const router = await open();
    type("Name of the template", "Trip packing");
    await go(router, "/tasks/projects");
    backend.answers["projects:project"] = "loading";
    await go(router, "/tasks/project/trip");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await press("Loading…");
    backend.answers["projects:project"] = new Error("Server Error");
    refresh();
    await press("Save");
    expect(alert()).toBe("The Project could not load. Try again in a moment");
    delete backend.answers["projects:project"];
    backend.answers["members:list"] = "loading";
    refresh();
    await press("Loading…");
    expect(backend.calls).toEqual([]);
    delete backend.answers["members:list"];
    refresh();
    await press("Save");
    expect(sent("projectTemplates:save")).toMatchObject([{ name: "Trip packing" }]);
  });

  it("goes on where the Project cannot load for a moment", async () => {
    await open();
    backend.answers["projects:project"] = new Error("Server Error");
    refresh();
    type("Who sees it", "parents");
    await press("Save");
    expect(sent("projectTemplates:save")).toMatchObject([{ projectId: "trip", shownTo: "parents" }]);
  });

  it("is sent once, however often it is pressed", async () => {
    await open();
    let answered = () => {};
    backend.answer = new Promise((resolve) => (answered = resolve));
    await press("Save");
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    expect(box()).toBeDisabled();
    await press("Saving…");
    await act(async () => answered());
    expect(sent("projectTemplates:save")).toHaveLength(1);
  });

  it("keeps what is typed when the Project goes, and offers no save then", async () => {
    await open();
    type("Name of the template", "Trip packing");
    projectElsewhere("trip", null);
    expect(alert()).toBe("You can no longer open this Project, so no template can be made of it.");
    noButton("Save");
    await press("Cancel");
    expect(confirmed).toHaveBeenLastCalledWith("Leave this without saving what you wrote?");
    expect(alert()).toContain("There is no such Project");
  });

  it("does not say that nothing was saved when the answer got lost and the Project went since", async () => {
    await open();
    backend.losesAnswer = true;
    await press("Save");
    projectElsewhere("trip", null);
    expect(alert()).toBe("You can no longer open this Project. Look on the page of Projects whether the template was saved.");
    noButton("Save");
  });

  it("waits when the Member looks at another page, is in the way of another one, and is asked about at a sign-out", async () => {
    const router = await open();
    expect(asks()).toBe(false);
    type("Name of the template", "Secret trip");
    expect(asks()).toBe(true);
    await go(router, "/tasks/project/party");
    noButton("Save as a template");
    await follow("Go back to it");
    expect(router.state.location.pathname).toBe("/tasks/project/trip");
    expect(field("Name of the template").value).toBe("Secret trip");
    type("Name of the template", "Trip to the lake");
    expect(asks()).toBe(false);
    type("Who sees it", "owner");
    expect(asks()).toBe(true);
    type("Name of the template", "Secret trip");
    expect(screen.getByText("You wrote this and did not save it yet.")).toBeInTheDocument();
    await go(router, "/more");
    await press("Sign out");
    expect(main()).toHaveTextContent("What you wrote about a template is not saved.");
    await press(/^Go back/);
    expect(router.state.location.pathname).toBe("/tasks/project/trip");
    expect(leftBehind(document.title, router.state.location, { ...localStorage }, { ...sessionStorage })).not.toMatch(/Secret|Trip/);
  });
});

describe("a new Project that starts from a template", () => {
  const open = async (viewer = dana) => {
    const router = show("/tasks/projects", viewer);
    await press("New Project");
    return router;
  };

  it("says what it gets, and has it then", async () => {
    await open();
    expect(options("Start from")).toEqual(["Nothing", "Camping", "Birthday of Kim", "Taxes"]);
    await press("Add a section");
    type("Section 1", "Mine");
    type("Start from", "camping");
    // Its sections come from the template.
    expect(screen.queryByRole("group", { name: "Sections (optional)" })).toBeNull();
    expect(main()).toHaveTextContent("It gets 3 Tasks and the sections Clothes and Gear. The Tasks are for Anyone and without a date.");
    type("Name", "Camping in May");
    type("Color", "green");
    await press("Add");
    expect(sent("projectTemplates:start")).toEqual([{ templateId: "camping", version: 1, key: expect.stringMatching(/^\w+-\w+$/), name: "Camping in May", color: "green", shownTo: "everyone" }]);
    expect(sent("projects:add")).toEqual([]);
    expect(screen.getByText("“Camping in May” was added.")).toBeInTheDocument();
    expect(rows("Projects")).toContain("Camping in May 0 of 3 done");
  });

  it("goes back to nothing with the sections that were typed", async () => {
    await open();
    await press("Add a section");
    type("Section 1", "Mine");
    type("Start from", "tax");
    expect(main()).toHaveTextContent("It gets the section Mail.");
    expect(main()).not.toHaveTextContent("for Anyone");
    type("Start from", "");
    type("Name", "Garden");
    await press("Add");
    // Seen by those whom the form named until then.
    expect(sent("projects:add")).toEqual([{ name: "Garden", color: "teal", shownTo: "parents", sections: [{ name: "Mine" }] }]);
    expect(sent("projectTemplates:start")).toEqual([]);
  });

  it("starts with nobody who does not see the template, and says so", async () => {
    await open();
    type("Start from", "present");
    expect(main()).toHaveTextContent("It gets 1 Task. The Task is for Anyone and without a date.");
    expect(options("Who sees it")).toEqual(["Only me"]);
    expect(main()).toHaveTextContent("Not everyone sees this template, so the Project starts with nobody who does not.");
    type("Name", "Kim is 40");
    await press("Add");
    expect(sent("projectTemplates:start")).toMatchObject([{ shownTo: "owner" }]);
    await press("New Project");
    type("Start from", "camping");
    expect(options("Who sees it")).toEqual(["Everyone", "The Parents", "Only me"]);
    expect(main()).not.toHaveTextContent("Not everyone sees");
  });

  it("is seen by no more people than the form said when its template is shown to more, or is another one", async () => {
    await open();
    type("Start from", "tax");
    expect(picked("Who sees it")).toBe("The Parents");
    templateElsewhere("tax", { shownTo: "everyone" });
    expect(options("Who sees it")).toContain("Everyone");
    expect(picked("Who sees it")).toBe("The Parents");
    type("Start from", "present");
    expect(picked("Who sees it")).toBe("Only me");
    for (const next of ["camping", ""]) {
      type("Start from", next);
      expect(picked("Who sees it")).toBe("Only me");
    }
    type("Who sees it", "everyone");
    type("Start from", "camping");
    expect(picked("Who sees it")).toBe("Everyone");
  });

  it("is seen by no more people than the form said also when it is begun on the page of the template", async () => {
    const router = show("/tasks/template/present");
    await press("Start a Project from it");
    expect(asks()).toBe(false);
    templateElsewhere("present", { shownTo: "everyone" });
    expect(picked("Who sees it")).toBe("Only me");
    type("Name", "Kim is 40");
    // One that waits keeps what was picked in it.
    await go(router, "/tasks/template/camping");
    await press("Start a Project from it");
    expect([picked("Start from"), picked("Who sees it")]).toEqual(["Camping", "Only me"]);
    await press("Add");
    expect(sent("projectTemplates:start")).toMatchObject([{ templateId: "camping", shownTo: "owner" }]);
  });

  it("has no question about templates where there is none, or where they cannot load", async () => {
    await open(theo);
    expect(options("Start from")).toEqual(["Nothing", "Camping"]);
    cleanup();
    for (const answer of [[], new Error("Could not find public function for 'projectTemplates:list'")]) {
      backend.answers["projectTemplates:list"] = answer;
      await open();
      expect(screen.queryByLabelText("Start from")).toBeNull();
      expect(screen.getByRole("group", { name: "Sections (optional)" })).toBeInTheDocument();
      await press("Cancel");
      expect(screen.queryByRole("heading", { name: "Templates" })).toBeNull();
      expect(rows("Projects")).toHaveLength(4);
      cleanup();
    }
  });

  it("is refused in words when the template went, and keeps what is typed", async () => {
    await open();
    type("Start from", "camping");
    type("Name", "Camping in May");
    templateElsewhere("camping", null);
    expect(picked("Start from")).toBe("A template that is not here");
    await press("Add");
    expect(alert()).toBe("You can no longer open that template. Start from another one, or from nothing");
    expect(sent("projectTemplates:start")).toEqual([]);
    backend.answers["projectTemplates:list"] = "loading";
    refresh();
    expect(picked("Start from")).toBe("Loading…");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await press("Loading…");
    expect(sent("projectTemplates:start")).toEqual([]);
    expect(field("Name").value).toBe("Camping in May");
    // The way out stays when there is no other template either.
    delete backend.answers["projectTemplates:list"];
    backend.templates = [];
    refresh();
    expect(options("Start from")).toEqual(["Nothing", "A template that is not here"]);
  });

  it("waits for the Family, by which it knows who may see the Project", async () => {
    await open();
    type("Name", "Presents");
    type("Start from", "present");
    backend.answers["members:list"] = "loading";
    refresh();
    await press("Loading…");
    expect(backend.calls).toEqual([]);
    type("Start from", "");
    await press("Add");
    expect(sent("projects:add")).toHaveLength(1);
  });

  it("holds something once a template is picked", async () => {
    await open();
    expect(asks()).toBe(false);
    type("Start from", "camping");
    expect(asks()).toBe(true);
  });

  it("starts from the template as the page has it when the button is pressed", async () => {
    await open();
    type("Start from", "camping");
    type("Name", "Camping in May");
    templateElsewhere("camping", { sections: [], tasks: [] });
    templateElsewhere("camping", { tasks: [{ _id: "k9", title: "Tent", subtasks: [] }] });
    expect(main()).toHaveTextContent("It gets 1 Task.");
    await press("Add");
    expect(sent("projectTemplates:start")).toMatchObject([{ version: 3 }]);
  });

  it("starts once when the answer got lost, and another time once something else is typed", async () => {
    await open();
    type("Start from", "camping");
    type("Name", "Camping in May");
    backend.losesAnswer = true;
    await press("Add");
    await press("Add");
    backend.losesAnswer = false;
    expect(backend.projects.filter(({ name }) => name === "Camping in May")).toHaveLength(1);
    expect(backend.tasks.filter(({ title }) => title === "Tent")).toHaveLength(1);
    type("Color", "red");
    await press("Add");
    expect(new Set(sent("projectTemplates:start").map(({ key }) => key)).size).toBe(2);
  });

  it("says that it was added when the answer got lost and the template went since", async () => {
    await open();
    type("Start from", "camping");
    type("Name", "Camping in May");
    backend.losesAnswer = true;
    await press("Add");
    backend.losesAnswer = false;
    templateElsewhere("camping", null);
    await press("Add");
    expect(screen.getByText("“Camping in May” was added.")).toBeInTheDocument();
    expect(backend.projects.filter(({ name }) => name === "Camping in May")).toHaveLength(1);
  });

  it("is refused when the press did not get there and the template went since", async () => {
    await open();
    type("Start from", "camping");
    type("Name", "Camping in May");
    backend.failure = new Error("Server Error");
    await press("Add");
    backend.failure = null;
    templateElsewhere("camping", null);
    await press("Add");
    expect(alert()).toContain("There is no such template");
    expect(sent("projects:add")).toEqual([]);
    expect(backend.projects).toHaveLength(4);
  });

  it("goes to a Parent first when a Child may only suggest, also when the answer got lost", async () => {
    backend.levels.theo = "suggest";
    await open(theo);
    type("Start from", "camping");
    type("Name", "Camping in May");
    backend.losesAnswer = true;
    await press("Send to a Parent");
    backend.losesAnswer = false;
    await press("Send to a Parent");
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    expect(backend.projects).toHaveLength(4);
  });
});

describe("the page of a template", () => {
  it("is reached from the page of Projects, which says how much each holds and who else sees it", async () => {
    const router = show("/tasks/projects");
    expect(rows("Templates")).toEqual(["Camping 3 Tasks · 2 sections", "Birthday of Kim 1 Task · Only you", "Taxes 0 Tasks · 1 section · The Parents"]);
    await follow(/^Camping/);
    expect(router.state.location.pathname).toBe("/tasks/template/camping");
    expect(screen.getByRole("link", { name: "Back to Projects" })).toBeInTheDocument();
  });

  it("shows all of it, by section", () => {
    show("/tasks/template/camping");
    expect(main()).toHaveTextContent("Template · Owner: You · Seen by: Everyone · 3 Tasks · 2 sections");
    expect(within(main()).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Camping", "In no section", "Clothes", "Gear"]);
    expect(screen.getByRole("list", { name: "In no section" })).toHaveTextContent("Check the weather");
    expect(within(screen.getByRole("list", { name: "Subtasks of Tent" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Pegs", "Poles"]);
    expect(screen.getByRole("list", { name: "Gear" })).toHaveTextContent("In the attic");
    expect(screen.getByText("No Tasks.")).toBeInTheDocument();
    cleanup();
    show("/tasks/template/present");
    expect(within(main()).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Birthday of Kim", "Tasks"]);
  });

  it("says in the same words that one is Private to somebody else, or not there", () => {
    for (const id of ["present", "nothing"]) {
      show(`/tasks/template/${id}`, kim);
      expect(alert()).toBe("There is no such template, or you may not open it");
      expect(main().textContent).not.toMatch(/Birthday|present/);
      cleanup();
    }
    backend.answers["projectTemplates:template"] = new Error("Server Error");
    show("/tasks/template/camping");
    expect(alert()).toBe("This template could not load. Try again in a moment.");
  });

  it("starts a Project from it", async () => {
    const router = show("/tasks/template/camping", theo);
    noButton("Change");
    noButton("Delete");
    await press("Start a Project from it");
    expect(router.state.location.pathname).toBe("/tasks/projects");
    expect(picked("Start from")).toBe("Camping");
    expect(asks()).toBe(false);
    type("Name", "Camping in May");
    await press("Add");
    expect(sent("projectTemplates:start")).toMatchObject([{ templateId: "camping" }]);
  });

  it("puts itself into the form of a new Project that waits, and lets another form be saved first", async () => {
    const router = show("/tasks/projects");
    await press("New Project");
    type("Name", "Camping in May");
    await go(router, "/tasks/template/camping");
    await press("Start a Project from it");
    expect([field("Name").value, picked("Start from")]).toEqual(["Camping in May", "Camping"]);
    await press("Cancel");
    await go(router, "/tasks/project/trip");
    await press("Change");
    type("Name", "Trip to the sea");
    await go(router, "/tasks/template/camping");
    noButton("Start a Project from it");
    await follow("Go back to it");
    expect(field("Name").value).toBe("Trip to the sea");
  });

  it("starts another Project than the press whose answer got lost", async () => {
    const router = show("/tasks/projects");
    await press("New Project");
    type("Start from", "camping");
    type("Name", "Camping in May");
    backend.losesAnswer = true;
    await press("Add");
    backend.losesAnswer = false;
    await go(router, "/tasks/template/present");
    await press("Start a Project from it");
    await press("Add");
    const [first, second] = sent("projectTemplates:start");
    expect(second).toMatchObject({ templateId: "present", name: "Camping in May" });
    expect(second.key).not.toBe(first.key);
  });

  it("leaves the form of a new Project alone while that one is being saved", async () => {
    const router = show("/tasks/projects");
    await press("New Project");
    type("Start from", "camping");
    type("Name", "Camping in May");
    let answered = () => {};
    backend.answer = new Promise((resolve) => (answered = resolve));
    await press("Add");
    await go(router, "/tasks/template/present");
    expect(button("Saving a Project…")).toHaveAttribute("aria-disabled", "true");
    await press("Saving a Project…");
    expect(router.state.location.pathname).toBe("/tasks/template/present");
    await act(async () => answered());
    await press("Start a Project from it");
    expect(picked("Start from")).toBe("Birthday of Kim");
    expect(sent("projectTemplates:start")).toMatchObject([{ templateId: "camping" }]);
  });

  it("starts nothing where Access is See", () => {
    backend.levels.dana = "see";
    show("/tasks/template/camping");
    noButton("Start a Project from it");
    noButton("Change");
  });

  it("is deleted after a question, and says so on the page of Projects", async () => {
    const router = show("/tasks/template/camping");
    confirmed.mockReturnValueOnce(false);
    await press("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete the template “Camping”? Projects that were made from it stay as they are. Only the Backup brings it back.");
    expect(sent("projectTemplates:remove")).toEqual([]);
    await press("Delete");
    expect(sent("projectTemplates:remove")).toEqual([{ templateId: "camping", version: 1 }]);
    expect(router.state.location.pathname).toBe("/tasks/projects");
    expect(screen.getByText("The template “Camping” was deleted.")).toBeInTheDocument();
    expect(rows("Templates")).toHaveLength(2);
  });

  it("is still there, with the reason, when it could not be deleted", async () => {
    show("/tasks/template/camping");
    backend.failure = new ConvexError("This template changed since; look at it again");
    await press("Delete");
    expect(screen.getByText("This template changed since; look at it again")).toHaveFocus();
    expect(screen.getByRole("heading", { name: "Camping" })).toBeInTheDocument();
    backend.failure = null;
    await press("Delete");
    expect(sent("projectTemplates:remove")).toHaveLength(2);
  });

  it("has no word any more of what went wrong, once the Member was elsewhere", async () => {
    const router = show("/tasks/template/camping");
    backend.failure = new ConvexError("This template changed since; look at it again");
    await press("Delete");
    await go(router, "/tasks/projects");
    await go(router, "/tasks/template/camping");
    expect(main()).not.toHaveTextContent("This template changed since");
  });

  it("is deleted once by two quick taps, with no refusal while the answer is on its way", async () => {
    let answered = () => {};
    backend.answer = new Promise((resolve) => (answered = resolve));
    show("/tasks/template/camping");
    const tapped = button("Delete");
    await act(async () => {
      tapped.click();
      tapped.click();
    });
    expect(confirmed).toHaveBeenCalledTimes(1);
    templateElsewhere("camping", null);
    expect(main()).toHaveTextContent("Deleting…");
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => answered());
    expect(sent("projectTemplates:remove")).toHaveLength(1);
  });

  it("leaves the Member where they went meanwhile", async () => {
    let answered = () => {};
    backend.answer = new Promise((resolve) => (answered = resolve));
    const router = show("/tasks/template/camping");
    await press("Delete");
    await go(router, "/tasks/template/present");
    await act(async () => answered());
    expect(backend.templates.map(({ _id }) => _id)).not.toContain("camping");
    expect(router.state.location.pathname).toBe("/tasks/template/present");
  });
});

describe("a change of a template", () => {
  const open = async (id = "camping", viewer = dana) => {
    const router = show(`/tasks/template/${id}`, viewer);
    await press("Change");
    return router;
  };
  const LOOSE = "Tasks in no section";
  const GEAR = "Tasks in “Gear”";

  it("has its sections and the Tasks of each, and saves them with their ids", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Change a template" })).toHaveFocus();
    expect([lines("Sections (optional)"), lines(LOOSE), lines("Tasks in “Clothes”"), lines(GEAR)]).toEqual([["Clothes", "Gear"], ["Check the weather"], [], ["Tent", "Rope"]]);
    type("Name", " Camping by bike ");
    fireEvent.change(line(GEAR, 1), { target: { value: "Long rope " } });
    await within1(GEAR, "Move Task 2 up");
    await within1(GEAR, "Add a Task");
    await within1(GEAR, "Add a Task");
    fireEvent.change(line(GEAR, 2), { target: { value: "Lamp" } });
    await within1(LOOSE, "Remove Task 1");
    await within1("Sections (optional)", "Move section 2 up");
    await press("Save");
    expect(sent("projectTemplates:change")).toEqual([
      {
        templateId: "camping",
        version: 1,
        name: "Camping by bike",
        tasks: [],
        sections: [
          { id: "gear", name: "Gear", tasks: [{ id: "k2", title: "Long rope" }, { id: "k1", title: "Tent" }, { title: "Lamp" }] },
          { id: "clothes", name: "Clothes", tasks: [] },
        ],
      },
    ]);
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Gear" })).toHaveTextContent("Long ropeTentPegsPolesIn the atticLamp");
    expect(confirmed).not.toHaveBeenCalled();
    expect(button("Change")).toHaveFocus();
  });

  it("keeps the Tasks of a section that goes, or that has no name", async () => {
    await open();
    await within1("Sections (optional)", "Remove section 2");
    expect(lines(LOOSE)).toEqual(["Check the weather", "Tent", "Rope"]);
    type("Section 1", " ");
    await within1("Tasks in section 1", "Add a Task");
    fireEvent.change(line("Tasks in section 1", 0), { target: { value: "Socks" } });
    await press("Save");
    expect(sent("projectTemplates:change")).toMatchObject([{ tasks: [{ id: "k0" }, { id: "k1" }, { id: "k2" }, { title: "Socks" }], sections: [] }]);
  });

  it("has no word of sections above the Tasks where there are none, and gets a new one with its Tasks", async () => {
    await open("present");
    expect(lines("Tasks")).toEqual(["Buy a present"]);
    await press("Add a section");
    type("Section 1", "Food");
    await within1("Tasks in “Food”", "Add a Task");
    fireEvent.change(line("Tasks in “Food”", 0), { target: { value: "Cake" } });
    await press("Save");
    expect(sent("projectTemplates:change")).toMatchObject([{ tasks: [{ id: "k3", title: "Buy a present" }], sections: [{ name: "Food", tasks: [{ title: "Cake" }] }] }]);
  });

  it("asks before somebody else sees it, by name, and before somebody no longer does", async () => {
    await open("present");
    type("Who sees it", "everyone");
    confirmed.mockReturnValueOnce(false);
    await press("Save");
    expect(confirmed).toHaveBeenLastCalledWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see the template “Birthday of Kim” and its 1 Task. Go on?");
    expect(sent("projectTemplates:change")).toEqual([]);
    await press("Save");
    expect(sent("projectTemplates:change")).toMatchObject([{ shownTo: "everyone" }]);
    await press("Change");
    type("Who sees it", "parents");
    await press("Save");
    expect(confirmed).toHaveBeenLastCalledWith("Theo Marlowe and Mia Marlowe will no longer see the template “Birthday of Kim” and its 1 Task. Go on?");
  });

  it("waits for the Family to ask by name, and not for other words", async () => {
    await open("present");
    type("Who sees it", "everyone");
    backend.answers["members:list"] = "loading";
    refresh();
    await press("Loading…");
    expect(confirmed).not.toHaveBeenCalled();
    expect(backend.calls).toEqual([]);
    type("Who sees it", "owner");
    type("Name", "Birthday");
    await press("Save");
    expect(sent("projectTemplates:change")).toHaveLength(1);
  });

  it("leaves who sees it to its Owner", async () => {
    await open("camping", kim);
    expect(screen.queryByLabelText("Who sees it")).toBeNull();
    type("Name", "Camping by bike");
    await press("Save");
    expect(sent("projectTemplates:change")).toEqual([expect.not.objectContaining({ shownTo: expect.anything() })]);
    cleanup();
    backend.templates = [template("theos", "Bike trip", { ownerId: "theo", shownTo: "owner" })];
    await open("theos");
    expect(options("Who sees it")).toEqual(["Everyone", "Theo Marlowe and the Parents"]);
  });

  it("tells a Parent that a Child can show what is written there to others", async () => {
    backend.templates = [template("theos", "Bike trip", { ownerId: "theo", shownTo: "owner" }), template("kims", "Taxes", { ownerId: "kim", shownTo: "parents" })];
    const words = "Theo Marlowe can show this template to others, with what you write in it.";
    await open("theos");
    expect(main()).toHaveTextContent(words);
    cleanup();
    await open("theos", theo);
    expect(main()).not.toHaveTextContent("can show this template");
    cleanup();
    await open("kims");
    expect(main()).not.toHaveTextContent("can show this template");
  });

  it("says when somebody else changed it, and starts again from that", async () => {
    await open();
    type("Name", "Mine");
    templateElsewhere("camping", { name: "Kim's words", tasks: [{ _id: "k1", sectionId: "gear", title: "Big tent", subtasks: [] }] });
    expect(alert()).toContain("This template was changed while you were editing it.");
    expect(screen.getByRole("group", { name: "The template as it is now" })).toHaveTextContent("NameKim's wordsSeen byEveryoneClothesNo TasksGearBig tent");
    // Never over the words of somebody else that were not read.
    await press("Save");
    expect(sent("projectTemplates:change")).toMatchObject([{ version: 1 }]);
    backend.calls = [];
    await press("Load the current version");
    expect(field("Name").value).toBe("Kim's words");
    expect(lines(GEAR)).toEqual(["Big tent"]);
    await press("Save");
    expect(sent("projectTemplates:change")).toMatchObject([{ version: 2 }]);
  });

  it("keeps each word when it is refused, or when the template goes", async () => {
    await open();
    type("Name", "Mine");
    backend.failure = new ConvexError("A template has at most 200 Tasks");
    await press("Save");
    expect(alert()).toBe("A template has at most 200 Tasks");
    backend.failure = null;
    templateElsewhere("camping", null);
    expect(alert()).toBe("You can no longer open this template, so what you wrote cannot be saved.");
    expect(field("Name").value).toBe("Mine");
    noButton("Save");
  });

  it("waits when the Member looks at another page, and closes there with nothing typed", async () => {
    const router = await open();
    await go(router, "/tasks/projects");
    await go(router, "/tasks/template/camping");
    await press("Change");
    fireEvent.change(line(GEAR, 0), { target: { value: "Big tent" } });
    expect(asks()).toBe(true);
    await go(router, "/tasks/template/present");
    noButton("Change");
    await follow("Go back to it");
    expect(lines(GEAR)).toEqual(["Big tent", "Rope"]);
    confirmed.mockReturnValueOnce(false);
    await press("Cancel");
    expect(lines(GEAR)).toEqual(["Big tent", "Rope"]);
    await press("Cancel");
    expect(button("Change")).toHaveFocus();
  });
});
