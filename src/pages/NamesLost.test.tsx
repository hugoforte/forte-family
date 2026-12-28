// Each form about Tasks while the names of the Family do not load: it stays with what is
// typed, says so, and shows nothing to anybody new. All Members and Tasks are made up.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { backend, dana, project, refresh, startBackend, task, template, theo } from "../test/taskBackend";

vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: () => {} }) }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

const NOW = Date.UTC(2026, 11, 26, 15);
const TODAY = Date.UTC(2026, 11, 26) / 86_400_000;
const LOST = "The names of the Family could not load.";
const KEPT = "What you wrote is still here. Try again in a moment.";

const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(button(name));
    // A pasted list goes in parts, each after the answer to the one before.
    await new Promise((done) => setTimeout(done));
  });
const field = (label: string) => screen.getByLabelText(label, { selector: "input, select, textarea" }) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const picked = (label: string) => field(label).querySelector("option:checked")!.textContent;
const names = (label: string) => [...field(label).querySelectorAll("option")].map((one) => one.textContent);
const alerts = () => screen.queryAllByRole("alert").map((one) => one.textContent);
const sent = (name: string) => backend.calls.filter(([called]) => called === name).map(([, args]) => args);
const fail = () => {
  backend.answers["members:list"] = new Error("Server Error");
  refresh();
};
const mend = () => {
  backend.answers = {};
  refresh();
};
function show(at: string) {
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] })} />);
}

let asked: string[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  asked = [];
  vi.spyOn(window, "confirm").mockImplementation((question) => asked.push(question!) > 0);
  localStorage.clear();
  startBackend(
    [task("bins", "Take out the bins", { assigneeId: "theo", dueDay: TODAY + 1 }), task("gift", "Look for a gift", { shownTo: "parents", assigneeId: "theo" }), task("party", "Order the cake", { projectId: "surprise" })],
    [project("trip", "Trip to the lake", { sections: [{ id: "gear", name: "Gear" }] }), project("surprise", "Kim's surprise", { shownTo: "owner" })],
  );
  backend.viewer = dana;
  backend.templates = [template("camping", "Camping", { sections: [{ id: "gear", name: "Gear" }] }), template("present", "Birthday of Kim", { shownTo: "owner" })];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a Task", () => {
  it("is saved with what is typed, for whom it was, when nobody new sees it", async () => {
    show("/tasks/task/bins");
    await press("Change");
    type("Task", "Take out both bins");
    type("For", "mia");
    fail();
    expect(alerts()).toEqual([LOST]);
    // The name that was chosen is not here, and "Me" would be another choice.
    expect([field("Task").value, field("For").value, picked("For")]).toEqual(["Take out both bins", "mia", "A name that is not here"]);
    await press("Save");
    expect(sent("tasks:change")).toEqual([expect.objectContaining({ title: "Take out both bins", assigneeId: "mia" })]);
  });

  it("names whom it was for, and each one once", async () => {
    show("/tasks/task/bins");
    await press("Change");
    const all = ["Me", "Anyone", "Kim Marlowe", "Theo Marlowe", "Mia Marlowe"];
    type("For", "mia");
    expect(names("For")).toEqual(all);
    type("For", "theo");
    fail();
    expect([picked("For"), names("For")]).toEqual(["Theo Marlowe", ["Me", "Anyone", "Theo Marlowe"]]);
    type("For", "");
    expect(names("For")).toEqual(["Me", "Anyone", "Theo Marlowe"]);
    mend();
    expect(names("For")).toEqual(all);
  });

  it("stays in the Project that was picked, and goes there once the names are back", async () => {
    show("/tasks/task/bins");
    await press("Change");
    type("Project", "trip");
    fail();
    expect([field("Project").value, picked("Project")]).toEqual(["trip", "A name that is not here"]);
    await press("Save");
    expect(alerts()).toEqual([`${LOST} So you cannot change who sees this Task now. ${KEPT}`]);
    expect(sent("tasks:change")).toEqual([]);
    mend();
    expect(picked("Project")).toBe("Trip to the lake");
    await press("Save");
    expect(sent("tasks:change")).toEqual([expect.objectContaining({ projectId: "trip" })]);
  });

  it("is made a new one in the Project that was picked, once it is gone", async () => {
    show("/tasks/task/bins");
    await press("Change");
    type("Project", "trip");
    backend.tasks = backend.tasks.slice(1);
    fail();
    await press("Make it a new Task");
    expect([picked("Project"), alerts()]).toEqual(["Trip to the lake", [LOST]]);
    await press("Add");
    expect(sent("tasks:add")).toEqual([expect.objectContaining({ title: "Take out the bins", projectId: "trip" })]);
  });

  it("does not leave its Project, where others would see it, until the names are back", async () => {
    show("/tasks/task/party");
    await press("Change");
    type("Notes", "With candles");
    type("Project", "");
    type("Who sees it", "everyone");
    fail();
    expect(alerts()).toEqual([`${LOST} So you cannot change who sees this Task now. ${KEPT}`]);
    expect(button("Save")).toHaveAttribute("aria-disabled", "true");
    await press("Save");
    expect([sent("tasks:change"), asked]).toEqual([[], []]);
    mend();
    expect(alerts()).toEqual([]);
    await press("Save");
    expect(asked).toEqual([expect.stringContaining("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Task.")]);
    expect(sent("tasks:change")).toEqual([expect.objectContaining({ notes: "With candles", shownTo: "everyone" })]);
  });

  it("in no Project is shown to nobody new until the names are back, and to fewer at any time", async () => {
    show("/tasks/task/gift");
    await press("Change");
    type("Who sees it", "everyone");
    fail();
    expect(alerts()).toEqual([`${LOST} So you cannot change who sees this Task now. ${KEPT}`]);
    expect(button("Save")).toHaveAttribute("aria-disabled", "true");
    await press("Save");
    expect(sent("tasks:change")).toEqual([]);
    type("Who sees it", "owner");
    expect(alerts()).toEqual([LOST]);
    await press("Save");
    expect(sent("tasks:change")).toEqual([expect.objectContaining({ shownTo: "owner" })]);
  });
});

describe("a Task that stays in its Project after all", () => {
  it("is saved, whoever was picked to see it outside", async () => {
    show("/tasks/task/party");
    await press("Change");
    type("Project", "");
    type("Who sees it", "everyone");
    type("Project", "surprise");
    type("Notes", "With candles");
    fail();
    expect(alerts()).toEqual([LOST]);
    await press("Save");
    expect(sent("tasks:change")).toEqual([expect.objectContaining({ projectId: "surprise", shownTo: "owner", notes: "With candles" })]);
  });
});

describe("Make it a Chore", () => {
  it("goes on for a Task that everyone sees", async () => {
    show("/tasks/task/bins");
    await press("Make it a Chore");
    type("Points", "7");
    fail();
    expect([field("Points").value, alerts()]).toEqual(["7", []]);
    await press("Make it a Chore");
    expect(sent("tasks:makeChore")).toEqual([expect.objectContaining({ points: 7 })]);
  });

  it("waits for the names when others would see it", async () => {
    show("/tasks/task/gift");
    await press("Make it a Chore");
    type("Points", "7");
    fail();
    expect([field("Points").value, alerts()]).toEqual(["7", [`${LOST} Others see a Chore, so this Task cannot become one now. ${KEPT}`]]);
    expect(button("Make it a Chore")).toHaveAttribute("aria-disabled", "true");
    await press("Make it a Chore");
    expect([sent("tasks:makeChore"), asked]).toEqual([[], []]);
    mend();
    await press("Make it a Chore");
    expect(asked).toEqual([expect.stringContaining("will see the Chore.")]);
    expect(sent("tasks:makeChore")).toHaveLength(1);
  });
});

describe("a Project", () => {
  it("is saved when nobody new sees it, and says nothing of names that it does not need", async () => {
    show("/tasks/project/trip");
    await press("Change");
    type("Name", "Trip to the sea");
    fail();
    expect([field("Name").value, alerts()]).toEqual(["Trip to the sea", []]);
    await press("Save");
    expect(sent("projects:change")).toEqual([expect.objectContaining({ name: "Trip to the sea" })]);
  });

  it("is shown to nobody new until the names are back", async () => {
    show("/tasks/project/surprise");
    await press("Change");
    type("Name", "Kim's party");
    type("Who sees it", "everyone");
    fail();
    expect([field("Name").value, alerts()]).toEqual(["Kim's party", [`${LOST} So you cannot change who sees this Project now. ${KEPT}`]]);
    expect(button("Save")).toHaveAttribute("aria-disabled", "true");
    await press("Save");
    expect([sent("projects:change"), asked]).toEqual([[], []]);
    mend();
    await press("Save");
    expect(asked).toEqual([expect.stringContaining("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see")]);
    expect(sent("projects:change")).toEqual([expect.objectContaining({ name: "Kim's party", shownTo: "everyone" })]);
  });

  it("starts from nothing, and from a template once the names are back", async () => {
    show("/tasks/projects");
    await press("New Project");
    type("Name", "Winter camp");
    type("Start from", "present");
    fail();
    expect([field("Name").value, alerts()]).toEqual(["Winter camp", [`${LOST} So a Project cannot start from a template now. ${KEPT}`]]);
    await press("Add");
    expect(sent("projectTemplates:start")).toEqual([]);
    mend();
    await press("Add");
    expect(sent("projectTemplates:start")).toEqual([expect.objectContaining({ name: "Winter camp", shownTo: "owner" })]);
  });

  it("is added without a template", async () => {
    show("/tasks/projects");
    await press("New Project");
    type("Name", "Winter camp");
    fail();
    await press("Add");
    expect(sent("projects:add")).toEqual([expect.objectContaining({ name: "Winter camp" })]);
  });
});

describe.each(["/tasks", "/tasks/project/trip"])("a new Task on %s", (at) => {
  it("stays with what is typed, and is added for whom it was", async () => {
    show(at);
    type("Add a Task", "Find the map");
    type("For", "theo");
    fail();
    expect(alerts()).toEqual([LOST]);
    expect([field("Add a Task").value, field("For").value, picked("For")]).toEqual(["Find the map", "theo", "A name that is not here"]);
    backend.answers["members:list"] = "loading";
    refresh();
    expect([alerts(), picked("For")]).toEqual([[], "Loading…"]);
    await press("Add");
    expect(sent("tasks:add")).toEqual([expect.objectContaining({ title: "Find the map", assigneeId: "theo" })]);
  });

  it("names each one once", () => {
    show(at);
    type("Add a Task", "Find the map");
    const all = ["Me", "Anyone", "Kim Marlowe", "Theo Marlowe", "Mia Marlowe"];
    type("For", "theo");
    expect(names("For")).toEqual(all);
    type("For", "dana");
    fail();
    expect(names("For")).toEqual(["Me", "Anyone"]);
  });
});

// Whom it is for is chosen by who sees the Project, and nobody looks at that again.
describe("a new Task in a Project that nobody else sees", () => {
  it("stays for oneself when the names go", async () => {
    show("/tasks/project/surprise");
    type("Add a Task", "Blow up the balloons");
    expect(picked("For")).toBe("Me");
    fail();
    expect([alerts(), picked("For")]).toEqual([[LOST], "Me"]);
    await press("Add");
    expect(sent("tasks:add")).toEqual([expect.objectContaining({ assigneeId: "dana", shownTo: "owner" })]);
  });

  it.each(["loading", new Error("Server Error")])("is for oneself when the names never came: %s", async (answer) => {
    backend.answers["members:list"] = answer;
    show("/tasks/project/surprise");
    type("Add a Task", "Blow up the balloons");
    expect(picked("For")).toBe("Me");
    await press("Add");
    expect(sent("tasks:add")).toEqual([expect.objectContaining({ assigneeId: "dana" })]);
  });

  it("is for Anyone where others see the Project, also when the names never came", async () => {
    backend.answers["members:list"] = new Error("Server Error");
    show("/tasks/project/trip");
    type("Add a Task", "Find the map");
    expect(picked("For")).toBe("Anyone");
    await press("Add");
    expect(sent("tasks:add")[0]).not.toHaveProperty("assigneeId");
  });

  it("is for Anyone in that of a Child, which the Parents see", async () => {
    backend.viewer = theo;
    backend.projects = [project("hut", "Tree hut", { ownerId: "theo", shownTo: "owner" })];
    backend.answers["members:list"] = new Error("Server Error");
    show("/tasks/project/hut");
    type("Add a Task", "Find a rope");
    expect(picked("For")).toBe("Anyone");
    mend();
    expect(picked("For")).toBe("Anyone");
  });

  it("stays for oneself in one for the Parents when there is no other", async () => {
    backend.answers["members:list"] = [dana, theo];
    backend.projects = [...backend.projects, project("roof", "The roof", { shownTo: "parents" })];
    show("/tasks/project/roof");
    type("Add a Task", "Call the roofer");
    expect(picked("For")).toBe("Me");
    fail();
    expect(picked("For")).toBe("Me");
  });
});

describe("a template", () => {
  it("is made of a Project once the names are back", async () => {
    show("/tasks/project/trip");
    await press("Save as a template");
    type("Name of the template", "Every trip");
    fail();
    expect([field("Name of the template").value, alerts()]).toEqual(["Every trip", [`${LOST} So nothing can be saved as a template now. ${KEPT}`]]);
    await press("Save");
    expect(sent("projectTemplates:save")).toEqual([]);
    mend();
    await press("Save");
    expect(sent("projectTemplates:save")).toEqual([expect.objectContaining({ name: "Every trip" })]);
  });

  it("is saved when nobody new sees it", async () => {
    show("/tasks/template/camping");
    await press("Change");
    type("Name", "Camping by the sea");
    fail();
    expect([field("Name").value, alerts()]).toEqual(["Camping by the sea", []]);
    await press("Save");
    expect(sent("projectTemplates:change")).toEqual([expect.objectContaining({ name: "Camping by the sea" })]);
  });

  it("is shown to nobody new until the names are back", async () => {
    show("/tasks/template/present");
    await press("Change");
    type("Name", "Birthdays");
    type("Who sees it", "everyone");
    fail();
    expect([field("Name").value, alerts()]).toEqual(["Birthdays", [`${LOST} So you cannot change who sees this template now. ${KEPT}`]]);
    expect(button("Save")).toHaveAttribute("aria-disabled", "true");
    await press("Save");
    expect([sent("projectTemplates:change"), asked]).toEqual([[], []]);
    mend();
    await press("Save");
    expect(asked).toEqual([expect.stringContaining("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see")]);
    expect(sent("projectTemplates:change")).toEqual([expect.objectContaining({ shownTo: "everyone" })]);
  });
});

describe("a pasted list", () => {
  const LIST = "Your list, one Task a line";
  it("is brought in for oneself, and for others once the names are back", async () => {
    show("/tasks/import");
    type(LIST, "Buy a kite\nPack the bags");
    type("Who sees them", "everyone");
    fail();
    expect([field(LIST).value, alerts()]).toEqual(["Buy a kite\nPack the bags", [`${LOST} So nobody else can see these Tasks from the start. ${KEPT}`]]);
    expect(button("Bring in 2 Tasks")).toHaveAttribute("aria-disabled", "true");
    await press("Bring in 2 Tasks");
    expect([sent("taskImports:bringIn"), asked]).toEqual([[], []]);
    type("Who sees them", "owner");
    expect(alerts()).toEqual([]);
    await press("Bring in 2 Tasks");
    expect(asked).toEqual([]);
    expect(sent("taskImports:bringIn")).toEqual([expect.objectContaining({ shownTo: "owner" })]);
  });

  it("waits in a Child's own Project, which the Child sees, and not for one that went", async () => {
    backend.projects = [...backend.projects, project("hut", "Tree hut", { ownerId: "theo", shownTo: "owner" })];
    show("/tasks/import");
    type(LIST, "Buy a kite");
    type("Who sees them", "everyone");
    type("Project", "hut");
    fail();
    expect(alerts()).toEqual([`${LOST} So nobody else can see these Tasks from the start. ${KEPT}`]);
    await press("Bring in 1 Task");
    expect([sent("taskImports:bringIn"), asked]).toEqual([[], []]);
    backend.projects = [];
    refresh();
    await press("Bring in 1 Task");
    expect(alerts()).toEqual(["You can no longer put them in that Project. Pick another one"]);
  });
});
