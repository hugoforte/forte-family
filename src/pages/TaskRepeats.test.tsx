// A Task that repeats, on its page, in its form and on the lists. When the next
// one is due is in convex/lib/taskRepeats.test.ts. All Members and Tasks are made
// up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskRule } from "../../convex/lib/taskRepeats";
import App from "../App";
import { backend, dana, project, refresh, startBackend, task, theo, type Stored } from "../test/taskBackend";
import { UNDO_MS } from "./taskTicks";

vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: vi.fn() }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

// A Saturday, 10:00 in New York.
const NOW = Date.UTC(2026, 11, 26, 15);
const TODAY = Date.UTC(2026, 11, 26) / 86_400_000;
const WEEKLY: TaskRule = { every: "week", from: "due", timeZone: "America/New_York", firstDay: TODAY };

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const box = (title: string) => screen.getAllByRole("checkbox", { name: `Done: ${title}` })[0];
const tick = (title: string) => act(async () => void fireEvent.click(box(title)));
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const facts = () =>
  Object.fromEntries([...document.querySelectorAll("dl.kv > div")].map((fact) => [fact.querySelector("dt")!.textContent, fact.querySelector("dd")!.textContent!.replaceAll("\u202f", " ")]));
const stored = (id: string) => backend.tasks.find(({ _id }) => _id === id);
const elsewhere = (id: string, over: Partial<Stored>, version = 1) => {
  backend.tasks = backend.tasks.map((t) => (t._id === id ? { ...t, ...over, version: t.version + version } : t));
  refresh();
};
const FROM_DONE = "Count from the day it is done, not from the due day";
const rows = () => screen.getAllByRole("link", { name: /trash|plants/ }).map((row) => row.textContent);

function show(at = "/tasks/task/trash", viewer = dana) {
  backend.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.clear();
  startBackend([
    task("trash", "Put the trash out", {
      dueDay: TODAY,
      repeats: WEEKLY,
      subtasks: [
        { id: "s1", title: "Paper", done: true },
        { id: "s2", title: "Glass", done: false },
      ],
    }),
    task("plants", "Water the plants", { dueDay: TODAY + 2 }),
  ]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a Task that repeats, on its page", () => {
  it("says how often, and when the next one comes", () => {
    show();
    expect(facts()).toMatchObject({ Due: "Today", Repeats: "Every week", "The next one": "Sat, Jan 2, 2027" });
  });

  it("names a day nearby as the due day does, also in the link once it is done", async () => {
    show();
    elsewhere("trash", { repeats: { ...WEEKLY, every: "day" } });
    expect(facts()).toMatchObject({ Due: "Today", "The next one": "Tomorrow" });
    await tick("Put the trash out");
    expect(screen.getByRole("link", { name: "Tomorrow" })).toBeInTheDocument();
  });

  it("leads to the next one once it is done, says its day to a screen reader, and repeats no more itself", async () => {
    const router = show();
    await tick("Put the trash out");
    expect(screen.getByText("Put the trash out: done. The next one is due Sat, Jan 2, 2027.")).toHaveClass("sr-only");
    expect(facts().Repeats).toBeUndefined();
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Sat, Jan 2, 2027" })));
    expect(router.state.location.pathname).toMatch(/^\/tasks\/task\/next/);
    expect(facts()).toMatchObject({ Due: "Sat, Jan 2, 2027", Repeats: "Every week" });
    expect(box("Paper")).not.toBeChecked();
  });

  it("is not done, but the next one is there, when somebody skipped it before the tick arrived", async () => {
    let connect = () => {};
    backend.answer = new Promise<void>((resolve) => (connect = resolve));
    show();
    await tick("Put the trash out");
    expect(backend.calls).toEqual([["tasks:tick", { taskId: "trash", done: true, dueDay: TODAY }]]);
    elsewhere("trash", { dueDay: TODAY + 7 });
    await act(async () => connect());
    expect(screen.getByRole("alert")).toHaveTextContent("“Put the trash out” is not saved as done. This Task changed since; look at it again");
    expect(facts().Due).toBe("Sat, Jan 2, 2027");
    expect(box("Put the trash out")).not.toBeChecked();
    // The one that is on the screen now can be ticked, and that taken back.
    await later(1000);
    await tick("Put the trash out");
    await later(1000);
    await press("Undo: Put the trash out");
    expect(backend.calls.slice(1)).toEqual([["tasks:tick", { taskId: "trash", done: true, dueDay: TODAY + 7 }], ["tasks:tick", { taskId: "trash", done: false, doneAt: NOW + 1000 }]]);
  });

  it("is as it was when that is taken back", async () => {
    show();
    const before = structuredClone(backend.tasks);
    await tick("Put the trash out");
    await later(1000);
    await press("Undo: Put the trash out");
    expect(backend.tasks.map(({ nextId: _, doneAt: __, doneById: ___, ...t }) => t)).toEqual(before);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(facts().Repeats).toBe("Every week");
  });

  it("says so when the next one stays because somebody changed it", async () => {
    show();
    await tick("Put the trash out");
    elsewhere(stored("trash")!.nextId!, { title: "Put both bins out" });
    await later(1000);
    await press("Undo: Put the trash out");
    expect(screen.getByRole("alert")).toHaveTextContent("“Put the trash out” is open again. The next one, due Sat, Jan 2, 2027, stays too, because somebody changed it. That one repeats, and this one no longer does.");
    expect(facts()).toMatchObject({ Due: "Today", "The next one": "Sat, Jan 2, 2027" });
  });

  it("is skipped after a question that says the new day, once", async () => {
    show();
    confirmed.mockReturnValueOnce(false);
    await press("Skip this time");
    expect(backend.calls).toEqual([]);
    await act(async () => {
      fireEvent.click(button("Skip this time"));
      fireEvent.click(button("Skip this time"));
    });
    expect(confirmed).toHaveBeenLastCalledWith("Skip Put the trash out this time? It is due Sat, Jan 2, 2027 then. Its subtasks are open again.");
    expect(backend.calls).toEqual([["tasks:skip", { taskId: "trash", version: 1 }]]);
    expect(screen.getByText("This one is left out. The page shows the next one now.")).toBeInTheDocument();
    expect(facts().Due).toBe("Sat, Jan 2, 2027");
    expect(box("Paper")).not.toBeChecked();
    await press("Skip this time");
    expect(confirmed).toHaveBeenLastCalledWith("Skip Put the trash out this time? It is due Sat, Jan 9, 2027 then.");
  });

  it("asks which ones to delete, and keeps them on a no", async () => {
    show();
    await press("Delete");
    const question = screen.getByRole("region", { name: "This Task repeats. Which ones do you want to delete?" });
    expect(within(question).getByRole("heading")).toHaveFocus();
    expect(question).toHaveTextContent("Without this one, the next one is due Sat, Jan 2, 2027. The done ones stay.");
    await press("Keep it");
    expect(button("Delete")).toHaveFocus();
    expect([backend.calls, confirmed.mock.calls]).toEqual([[], []]);
  });

  it("deletes only this one: the next one is there", async () => {
    show();
    await press("Delete");
    await press("Only this one");
    expect(backend.calls).toEqual([["tasks:skip", { taskId: "trash", version: 1 }]]);
    expect(screen.getByText("This one is left out. The page shows the next one now.")).toHaveFocus();
    expect(facts()).toMatchObject({ Due: "Sat, Jan 2, 2027", Repeats: "Every week" });
  });

  it("deletes it and all to come, and leads to the list", async () => {
    const router = show();
    await press("Delete");
    await press("This one and all to come");
    expect(backend.calls).toEqual([["tasks:remove", { taskId: "trash", version: 1, andAllToCome: true }]]);
    expect(router.state.location.pathname).toBe("/tasks");
    // The button went with its page, and the focus with it.
    expect(screen.getByText("“Put the trash out” was deleted.")).toHaveFocus();
    expect(stored("trash")).toBeUndefined();
  });

  it("asks as ever before it deletes a done one, and the next one stays", async () => {
    show();
    await tick("Put the trash out");
    await later(UNDO_MS);
    await press("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete the Task Put the trash out?");
    expect(backend.calls.at(-1)).toEqual(["tasks:remove", { taskId: "trash", version: 1 }]);
    expect(backend.tasks.map((t) => [t.title, t.repeats?.every])).toEqual([["Water the plants", undefined], ["Put the trash out", "week"]]);
  });

  it("offers a Child to ask for what is not theirs", async () => {
    show("/tasks/task/trash", theo);
    await press("Ask a Parent to skip it");
    expect(confirmed).toHaveBeenLastCalledWith("Ask a Parent to skip this Task this time? It is due Sat, Jan 2, 2027 then. Its subtasks are open again.");
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    await press("Ask a Parent to delete it");
    expect(screen.getByRole("region")).toHaveTextContent("A Parent looks at it first.");
    await press("This one and all to come");
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    expect(stored("trash")).toMatchObject({ dueDay: TODAY, repeats: WEEKLY });
  });

  it("is done from the moment it is ticked, before that is saved: not skipped, and deleted alone", async () => {
    backend.answer = new Promise(() => {});
    show();
    await tick("Put the trash out");
    expect(screen.queryByRole("button", { name: "Skip this time" })).toBeNull();
    confirmed.mockReturnValueOnce(false);
    await press("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete the Task Put the trash out?");
    expect(screen.queryByRole("region")).toBeNull();
    // Whether or not the tick is saved then, a yes to that is not one to all to come.
    await press("Delete");
    expect(backend.calls.slice(1)).toEqual([["tasks:remove", { taskId: "trash", version: 1 }]]);
  });

  it("ticks a subtask of the one on the screen, and not of the next one, when somebody skipped it before that arrived", async () => {
    let connect = () => {};
    backend.answer = new Promise<void>((resolve) => (connect = resolve));
    show();
    await tick("Glass");
    elsewhere("trash", { dueDay: TODAY + 7, subtasks: stored("trash")!.subtasks.map((s) => ({ ...s, done: false })) });
    await act(async () => connect());
    expect(screen.getByRole("alert")).toHaveTextContent("“Glass” is not saved as done. This Task changed since; look at it again");
    expect(box("Glass")).not.toBeChecked();
    await later(1000);
    await tick("Glass");
    expect(box("Glass")).toBeChecked();
    await later(1000);
    await tick("Glass");
    expect(backend.calls).toEqual([
      ["tasks:tick", { taskId: "trash", subtaskId: "s2", done: true, dueDay: TODAY }],
      ["tasks:tick", { taskId: "trash", subtaskId: "s2", done: true, dueDay: TODAY + 7 }],
      ["tasks:tick", { taskId: "trash", subtaskId: "s2", done: false }],
    ]);
  });

  it("is not done by a tick from before it repeated, once somebody let it repeat and skipped it", async () => {
    let connect = () => {};
    backend.answer = new Promise<void>((resolve) => (connect = resolve));
    show("/tasks/task/plants");
    await tick("Water the plants");
    elsewhere("plants", { dueDay: TODAY + 9, repeats: WEEKLY }, 2);
    await act(async () => connect());
    expect(screen.getByRole("alert")).toHaveTextContent("“Water the plants” is not saved as done. This Task changed since; look at it again");
    expect(stored("plants")?.doneAt).toBeUndefined();
  });

  it("is still done by a late tick when it does not repeat, on whichever day it is due by now", async () => {
    let connect = () => {};
    backend.answer = new Promise<void>((resolve) => (connect = resolve));
    show("/tasks/task/plants");
    await tick("Water the plants");
    elsewhere("plants", { dueDay: TODAY + 9 });
    await act(async () => connect());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(stored("plants")?.doneAt).toBe(NOW);
  });

  it("says to a Parent on which day a Child saw it that asks to have it marked done", async () => {
    backend.tasks = backend.tasks.map((t) => (t._id === "trash" ? { ...t, assigneeId: "kim" } : t));
    show("/tasks/task/trash", theo);
    await press("Ask a Parent to mark it done");
    expect(backend.calls).toEqual([["tasks:tick", { taskId: "trash", done: true, dueDay: TODAY }]]);
  });

  it("asks no more which ones to delete once somebody finished it", async () => {
    show();
    await press("Delete");
    elsewhere("trash", { doneAt: NOW, doneById: "kim" }, 0);
    expect(screen.queryByRole("region")).toBeNull();
    expect(button("Delete")).toBeInTheDocument();
  });

  it("has only all to delete, and nothing to skip, when there is no later day", async () => {
    show();
    elsewhere("trash", { dueDay: 100_000 });
    expect(facts()["The next one"]).toBe("None: there is no later day");
    expect(screen.queryByRole("button", { name: "Skip this time" })).toBeNull();
    await press("Delete");
    expect(screen.getByRole("region")).toHaveTextContent("There is no later one. The done ones stay.");
    expect(screen.queryByRole("button", { name: "Only this one" })).toBeNull();
  });

  it("offers nothing to press to a Member who may only see", () => {
    backend.levels.theo = "see";
    show("/tasks/task/trash", theo);
    expect(facts().Repeats).toBe("Every week");
    expect(screen.queryByRole("button", { name: /[Ss]kip|[Dd]elete/ })).toBeNull();
  });

  it("has nothing of this for one that does not repeat", () => {
    show("/tasks/task/plants");
    expect(Object.keys(facts())).toEqual(["For", "Due", "Seen by", "Added by"]);
    expect(screen.queryByRole("button", { name: /[Ss]kip/ })).toBeNull();
  });
});

describe("the form", () => {
  it("lets a Task repeat, and says before it is saved when the next ones come", async () => {
    show("/tasks/task/plants");
    await press("Change");
    expect([field("Repeats").value, screen.queryByLabelText(FROM_DONE)]).toEqual(["", null]);
    type("Repeats", "month");
    expect(field("Repeats")).toHaveAccessibleDescription(
      "Once it is done, the next one is due Thu, Jan 28, 2027, then Sun, Feb 28, 2027. If it is done late, the days that passed are left out. The last 30 done ones stay.",
    );
    type("Due (optional)", "2026-12-31");
    expect(field("Repeats")).toHaveAccessibleDescription(/is due Sun, Jan 31, 2027, then Sun, Feb 28, 2027\./);
    fireEvent.click(field(FROM_DONE));
    expect(field("Repeats")).toHaveAccessibleDescription(/^If it is done today, the next one is due Tue, Jan 26, 2027\./);
    await press("Save");
    expect(backend.calls[0][1]).toMatchObject({ taskId: "plants", dueDay: TODAY + 5, repeats: { every: "month", from: "done", timeZone: "America/New_York" } });
    expect(facts().Repeats).toBe("Every month, counted from the day it is done");
  });

  it("asks for a due day, and keeps what is typed", async () => {
    show("/tasks/task/plants");
    await press("Change");
    type("Repeats", "weekday");
    type("Due (optional)", "");
    expect(field("Repeats")).toHaveAccessibleDescription(/^A Task that repeats needs a due day: pick one above\./);
    await press("Save");
    expect(backend.calls).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent("A Task that repeats needs a due day");
    expect(field("Repeats").value).toBe("weekday");
  });

  it("sends nothing of the repeat when that is as it was, and ends it when asked", async () => {
    show();
    await press("Change");
    expect(field("Repeats").value).toBe("week");
    type("Task", "Put the bins out");
    await press("Save");
    expect(backend.calls[0][1]).not.toHaveProperty("repeats");
    expect(stored("trash")?.repeats).toEqual(WEEKLY);
    await press("Change");
    type("Repeats", "");
    await press("Save");
    expect(backend.calls[1][1]).toMatchObject({ repeats: null });
    expect(facts().Repeats).toBeUndefined();
  });

  it("asks before Cancel loses another repeat, and not for a box that counts for nothing", async () => {
    show("/tasks/task/plants");
    await press("Change");
    type("Repeats", "day");
    fireEvent.click(field(FROM_DONE));
    type("Repeats", "");
    await press("Cancel");
    expect(confirmed).not.toHaveBeenCalled();
    await press("Change");
    type("Repeats", "day");
    await press("Cancel");
    expect(confirmed).toHaveBeenCalledWith("Leave this without saving what you wrote?");
  });

  it("shows how it repeats by now when somebody else changed that", async () => {
    show();
    await press("Change");
    type("Task", "Put the bins out");
    elsewhere("trash", { repeats: { ...WEEKLY, every: "day" } });
    expect(facts().Repeats).toBe("Every day");
  });

  it("asks before another repeat goes to more people than saw its Project when the form opened, moved or not", async () => {
    const party = project("party", "Kim's surprise", { shownTo: "owner" });
    startBackend([task("trash", "Put the trash out", { projectId: "party", dueDay: TODAY, repeats: WEEKLY })], [party, project("shed", "Paint the shed")]);
    show();
    await press("Change");
    type("Repeats", "day");
    backend.projects = backend.projects.map((p) => (p._id === "party" ? { ...p, shownTo: "everyone" } : p));
    refresh();
    confirmed.mockReturnValue(false);
    await press("Save");
    type("Project", "shed");
    await press("Save");
    expect(confirmed.mock.calls).toEqual(Array(2).fill(["Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Task. Go on?"]));
    expect([backend.calls, field("Repeats").value]).toEqual([[], "day"]);
    confirmed.mockReturnValue(true);
    await press("Save");
    expect(backend.calls).toMatchObject([["tasks:change", { projectId: "shed", shownTo: "everyone", repeats: { every: "day" } }]]);
    expect(stored("trash")).toMatchObject({ projectId: "shed", repeats: { every: "day" } });
  });

  it("warns that the next one is there when somebody finishes it meanwhile", async () => {
    show();
    await press("Change");
    type("Task", "Put the bins out");
    expect(screen.queryByText(/meanwhile/)).toBeNull();
    elsewhere("trash", { doneAt: NOW, doneById: "kim" }, 0);
    expect(screen.getByRole("alert")).toHaveTextContent("Somebody finished this one meanwhile. The next one is there already, and does not get what you write here.");
  });

  it("warns of no next one for a Task that does not repeat", async () => {
    show("/tasks/task/plants");
    await press("Change");
    elsewhere("plants", { doneAt: NOW, doneById: "kim" }, 0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says of a time without a day that a day is needed", async () => {
    show("/tasks/task/plants");
    await press("Change");
    type("Repeats", "day");
    type("At (optional)", "18:00");
    type("Due (optional)", "");
    expect(field("Repeats")).toHaveAccessibleDescription(/^A Task that repeats needs a due day/);
  });

  it("goes on from the 31st in February, and keeps the time zone in which the days were set", async () => {
    show();
    elsewhere("trash", { dueDay: TODAY + 64, repeats: { every: "month", from: "due", timeZone: "Asia/Tokyo", firstDay: TODAY + 36 } });
    await press("Change");
    expect(field("Repeats")).toHaveAccessibleDescription(/is due Wed, Mar 31, 2027, then Fri, Apr 30, 2027\./);
    type("Repeats", "week");
    await press("Save");
    expect(backend.calls[0][1]).toMatchObject({ repeats: { every: "week", timeZone: "Asia/Tokyo" } });
  });

  it("saves, and does not lose, what it counts from alone", async () => {
    show();
    await press("Change");
    fireEvent.click(field(FROM_DONE));
    confirmed.mockReturnValueOnce(false);
    await press("Cancel");
    expect(confirmed).toHaveBeenCalledWith("Leave this without saving what you wrote?");
    await press("Save");
    expect(backend.calls[0][1]).toMatchObject({ repeats: { every: "week", from: "done" } });
    await press("Change");
    expect(field(FROM_DONE)).toBeChecked();
  });

  it("takes the repeat along to a new Task once this one is gone", async () => {
    show();
    await press("Change");
    type("Task", "Put the bins out");
    backend.tasks = backend.tasks.filter((t) => t._id !== "trash");
    refresh();
    await press("Make it a new Task");
    await press("Add");
    expect(backend.calls).toEqual([["tasks:add", expect.objectContaining({ title: "Put the bins out", dueDay: TODAY, repeats: { every: "week", from: "due", timeZone: "America/New_York" } })]]);
  });

  it("leads nowhere away from what is typed when a done one was changed", async () => {
    show();
    await tick("Put the trash out");
    await later(UNDO_MS);
    await press("Change");
    type("Task", "Put the bins out");
    elsewhere("trash", { notes: "Both of them" });
    expect(facts()).toMatchObject({ Notes: "Both of them" });
    expect(facts()["The next one"]).toBeUndefined();
  });

  it("offers no repeat for a done one", async () => {
    show();
    await tick("Put the trash out");
    await later(UNDO_MS);
    await press("Change");
    expect(screen.queryByLabelText("Repeats")).toBeNull();
  });

  it("says what is wrong when the backend refuses it", async () => {
    show();
    await press("Change");
    type("Repeats", "day");
    backend.failure = new ConvexError("This Task is done. Open it again to let it repeat");
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("This Task is done. Open it again to let it repeat");
    expect(field("Repeats").value).toBe("day");
  });
});

describe("the lists", () => {
  it("say how often one repeats, and show the next one as soon as this one is ticked", async () => {
    show("/tasks");
    expect(rows()).toEqual(["Put the trash out Every week · 1 of 2 subtasks", "Water the plants Mon, Dec 28"]);
    await tick("Put the trash out");
    expect(rows()).toEqual(["Put the trash out Every week · 1 of 2 subtasks", "Water the plants Mon, Dec 28", "Put the trash out Sat, Jan 2, 2027 · Every week · 0 of 2 subtasks"]);
    expect(button("Undo: Put the trash out")).toBeInTheDocument();
    await later(1000);
    await press("Undo: Put the trash out");
    await later(UNDO_MS);
    expect(rows()).toEqual(["Put the trash out Every week · 1 of 2 subtasks", "Water the plants Mon, Dec 28"]);
  });
});
