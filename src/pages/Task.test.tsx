import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { CAME_OF_PARENTS } from "../../convex/lib/familyMeetingRules";
import { leftBehind } from "../test/leftBehind";
import { backend, dana, kim, project, refresh, startBackend, task, theo, type Stored } from "../test/taskBackend";
import { UNDO_MS } from "./taskTicks";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));
const zone = vi.hoisted(() => ({ is: "America/New_York" }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => zone.is }));

// A Saturday, 10:00 in New York.
const NOW = Date.UTC(2026, 11, 26, 15);
const TODAY = Date.UTC(2026, 11, 26) / 86_400_000;

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const options = (label: string) => [...field(label).querySelectorAll("option")].map((o) => o.textContent);
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const box = (title: string) => screen.getByRole("checkbox", { name: `Done: ${title}` });
const tick = (title: string) => act(async () => void fireEvent.click(box(title)));
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const heading = (name: string) => screen.queryByRole("heading", { name });
const facts = (within_: HTMLElement = document.body) =>
  Object.fromEntries([...within_.querySelectorAll("dl.kv > div")].map((fact) => [fact.querySelector("dt")!.textContent, fact.querySelector("dd")!.textContent!.replaceAll("\u202f", " ")]));
const lines = () => screen.queryAllByRole("textbox", { name: /^Subtask / }).map((line) => (line as HTMLInputElement).value);
const leaves = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const stored = (id: string) => backend.tasks.find(({ _id }) => _id === id);
// As a change by somebody else, or on another device.
const elsewhere = (id: string, over: Partial<Stored> | null) => {
  backend.tasks = backend.tasks.flatMap((t) => (t._id !== id ? [t] : over ? [{ ...t, ...over, version: t.version + 1 }] : []));
  refresh();
};

function show(at = "/tasks/task/lake", viewer = dana) {
  backend.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

let logged: ReturnType<typeof vi.spyOn>;
let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.clear();
  signOut.mockReset();
  zone.is = "America/New_York";
  startBackend([
    task("lake", "Pack for the lake", {
      dueDay: TODAY + 1,
      dueMinutes: 16 * 60,
      timeZone: "America/New_York",
      shownTo: "parents",
      notes: "The tent is in the attic.\nTake the lamp.",
      subtasks: [
        { id: "s1", title: "Towels", done: true },
        { id: "s2", title: "Boots", done: false },
      ],
    }),
    task("plants", "Water the plants", { ownerId: "kim", assigneeId: undefined, dueDay: TODAY - 1 }),
    task("speech", "Practice the speech", { ownerId: "theo", assigneeId: "theo", shownTo: "owner" }),
    task("cat", "Feed the cat", { assigneeId: "mia" }),
    task("ring", "Pick up the ring", { ownerId: "kim", assigneeId: "kim", shownTo: "owner" }),
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the page of a Task", () => {
  it("says all that there is of it", () => {
    show();
    expect(heading("Pack for the lake")).toBeInTheDocument();
    expect(facts()).toEqual({ For: "You", Due: "Tomorrow, 4:00 PM", "Seen by": "The Parents", "Added by": "You" });
    expect(within(screen.getByRole("list", { name: "Subtasks" })).getAllByRole("checkbox").map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-checked")])).toEqual([
      ["Done: Towels", "true"],
      ["Done: Boots", "false"],
    ]);
    expect(screen.getByText(/The tent is in the attic\./).textContent).toBe("The tent is in the attic.\nTake the lamp.");
    expect(screen.getByRole("link", { name: "Back to Tasks" })).toHaveAttribute("href", "/tasks");
  });

  it("says that it is late, for whom it is and who added it", () => {
    show("/tasks/task/plants");
    expect(facts()).toEqual({ For: "Anyone", Due: "Yesterday (late)", "Seen by": "Everyone", "Added by": "Kim Marlowe" });
    expect(heading("Subtasks")).toBeNull();
    expect(heading("Notes")).toBeNull();
  });

  it.each([
    ["a Parent's Private Task", "/tasks/task/ring"],
    ["one that was deleted or never was", "/tasks/task/nothing"],
  ])("says the same of %s, and no word of what it is", (_, at) => {
    show(at);
    expect(screen.getByRole("alert")).toHaveTextContent(/^There is no such Task, or you may not open it$/);
    expect(heading("Task")).toBeInTheDocument();
    expect(within(screen.getByRole("main")).queryAllByRole("button")).toEqual([]);
    expect(screen.getByRole("main").textContent).toBe("TaskThere is no such Task, or you may not open it");
  });

  it("goes with the Access", () => {
    show();
    backend.levels.dana = "off";
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Tasks");
    expect(screen.getByRole("main").textContent).not.toMatch(/lake|tent/);
  });

  it("says in plain words that it could not load", () => {
    backend.answers["tasks:task"] = new Error("[CONVEX Q(tasks:task)] Server Error");
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("This Task could not load. Try again in a moment.");
  });

  it("finishes it and takes that back", async () => {
    show();
    await tick("Pack for the lake");
    expect(backend.calls).toEqual([["tasks:tick", { taskId: "lake", done: true, dueDay: TODAY + 1 }]]);
    expect(screen.getByText(/^Done by Dana Marlowe/)).toBeInTheDocument();
    await later(1000);
    await press("Undo: Pack for the lake");
    expect(screen.getByText("Not done yet")).toBeInTheDocument();
    expect(stored("lake")?.doneAt).toBeUndefined();
    await tick("Pack for the lake");
    expect(box("Pack for the lake")).not.toBeChecked();
    await later(1000);
    await tick("Pack for the lake");
    await later(UNDO_MS);
    noButton(/Undo/);
    expect(box("Pack for the lake")).toBeChecked();
  });

  it("offers no Undo for a tick that somebody else set at the same moment", async () => {
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    show();
    await tick("Pack for the lake");
    noButton(/Undo/);
    backend.tasks = backend.tasks.map((t) => (t._id === "lake" ? { ...t, doneAt: Date.now(), doneById: "kim" } : t));
    await act(async () => answer());
    refresh();
    expect(screen.getByText(/^Done by Kim Marlowe/)).toBeInTheDocument();
    noButton(/Undo/);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ticks a subtask at once, one time for two taps in a hurry, and puts it back when it is not saved", async () => {
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    show();
    await tick("Boots");
    expect(box("Boots")).toBeChecked();
    expect(leaves()).toBe(false);
    await act(async () => answer());
    await tick("Boots");
    expect(backend.calls).toEqual([["tasks:tick", { taskId: "lake", subtaskId: "s2", done: true, dueDay: TODAY + 1 }]]);
    expect(stored("lake")!.subtasks[1].done).toBe(true);
    await later(1000);
    backend.failure = new ConvexError("That subtask is gone");
    await tick("Boots");
    expect(box("Boots")).toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent("“Boots” is not saved as open. That subtask is gone");
  });

  it("asks before it deletes, then leads to the list, where back does not lead to it", async () => {
    const router = show();
    await act(async () => router.navigate("/tasks/task/plants"));
    confirmed.mockReturnValueOnce(false);
    await press("Delete");
    expect(backend.calls).toEqual([]);
    await press("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete the Task Water the plants?");
    expect(backend.calls).toEqual([["tasks:remove", { taskId: "plants", version: 1 }]]);
    expect(router.state.location.pathname).toBe("/tasks");
    expect(router.state.historyAction).toBe("REPLACE");
    expect(screen.getByText("“Water the plants” was deleted.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("deletes it as the page shows it, and says no refusal once it is gone and the answer is not here", async () => {
    backend.answer = new Promise(() => {});
    show("/tasks/task/plants");
    elsewhere("plants", { title: "Water all plants" });
    await press("Delete");
    expect(backend.calls).toEqual([["tasks:remove", { taskId: "plants", version: 2 }]]);
    elsewhere("plants", null);
    expect(screen.getByText("Deleting…")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not call a done one late", () => {
    show("/tasks/task/plants");
    elsewhere("plants", { doneAt: NOW, doneById: "kim" });
    expect(facts().Due).toBe("Yesterday");
  });

  it("asks at a sign-out about the tick of a subtask that is not saved", async () => {
    backend.answer = new Promise(() => {});
    show();
    await tick("Boots");
    await press("Sign out");
    expect(screen.getByText(/^A tick of a Task is not saved\./)).toBeInTheDocument();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("says why when it is not deleted", async () => {
    show();
    backend.failure = new ConvexError("This Task changed since; look at it again");
    await press("Delete");
    expect(screen.getByText("This Task changed since; look at it again")).toHaveFocus();
    expect(heading("Pack for the lake")).toBeInTheDocument();
  });

  it("offers a Member who may only see nothing to press", () => {
    backend.levels.kim = "see";
    show("/tasks/task/lake", kim);
    expect(facts()).toMatchObject({ For: "Dana Marlowe", "Seen by": "The Parents" });
    expect(within(screen.getByRole("main")).queryAllByRole("button")).toEqual([]);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    // What is done is told in words, too.
    expect(screen.getByRole("list", { name: "Subtasks" }).textContent).toBe("Towels, doneBoots");
  });
});

describe("a Child on the page of a Task", () => {
  it("does all with their own, which the Parents see", async () => {
    show("/tasks/task/speech", theo);
    expect(facts()["Seen by"]).toBe("Only you and your Parents");
    expect(box("Practice the speech")).toBeInTheDocument();
    await press("Change");
    expect(options("Who sees it")).toEqual(["Everyone", "Only me and my Parents"]);
    type("Notes", "Slowly");
    await press("Save");
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(stored("speech")).toMatchObject({ notes: "Slowly", shownTo: "owner" });
  });

  it("asks a Parent about one that is somebody else's", async () => {
    show("/tasks/task/cat", theo);
    expect(screen.queryByRole("checkbox")).toBeNull();
    await press("Ask a Parent to mark it done");
    expect(backend.calls).toEqual([["tasks:tick", { taskId: "cat", done: true }]]);
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    await press("Ask a Parent to delete it");
    expect(confirmed).toHaveBeenLastCalledWith("Ask a Parent to delete this Task?");
    expect(heading("Feed the cat")).toBeInTheDocument();
    await press("Change");
    // Who sees it is the Owner's to say.
    expect(screen.queryByLabelText("Who sees it")).toBeNull();
    type("Task", "Feed both cats");
    expect(screen.getByText("A Parent looks at it first. Nothing changes until a Parent says yes.")).toBeInTheDocument();
    await press("Send to a Parent");
    expect(backend.calls.at(-1)![1]).not.toHaveProperty("shownTo");
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    expect(stored("cat")).toMatchObject({ title: "Feed the cat", version: 1 });
  });

  it("asks once, however often it is pressed", async () => {
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    show("/tasks/task/cat", theo);
    await press("Ask a Parent to mark it done");
    await press("Ask a Parent to mark it done");
    expect(backend.calls).toHaveLength(1);
    await act(async () => answer());
    // A later one is another ask.
    await press("Ask a Parent to mark it done");
    expect(backend.calls).toHaveLength(2);
  });

  it("asks a Parent to give their own to someone else", async () => {
    show("/tasks/task/speech", theo);
    await press("Change");
    expect(button("Save")).toBeInTheDocument();
    type("For", "mia");
    expect(button("Send to a Parent")).toBeInTheDocument();
    type("For", "");
    expect(button("Save")).toBeInTheDocument();
  });

  it("is told in a Parent's form who sees their Private Task", async () => {
    show("/tasks/task/speech", dana);
    await press("Change");
    expect(options("Who sees it")).toEqual(["Everyone", "Theo Marlowe and the Parents"]);
    expect(field("Who sees it").value).toBe("owner");
  });

  it("has no Task that is shown to the Parents and not to them", async () => {
    show("/tasks/task/speech", dana);
    elsewhere("speech", { shownTo: "parents" });
    await press("Change");
    type("Notes", "Slowly");
    await press("Save");
    expect(stored("speech")?.shownTo).toBe("owner");
  });
});

describe("the form of a Task", () => {
  it("keeps one Private whose word for who sees it this page does not know", async () => {
    show();
    elsewhere("lake", { shownTo: "neighbors" });
    await press("Change");
    expect(field("Who sees it").value).toBe("owner");
  });

  it("does not close over a subtask that is typed and not saved", async () => {
    show();
    await press("Change");
    type("Subtask 2", "Rain boots");
    expect(leaves()).toBe(true);
    confirmed.mockReturnValueOnce(false);
    await press("Cancel");
    expect(lines()).toEqual(["Towels", "Rain boots"]);
  });

  it("gives the focus back to its button when it closes before the Task loaded again, unless the Member went on", async () => {
    for (const goesOn of [false, true]) {
      const router = show();
      await press("Change");
      type("Subtask 2", "Rain boots");
      await act(async () => void router.navigate("/chores"));
      backend.answers["tasks:task"] = "loading";
      await act(async () => void router.navigate(-1));
      await press("Cancel");
      expect(screen.getByText("Loading…")).toBeInTheDocument();
      if (goesOn) screen.getByRole("link", { name: "Back to Tasks" }).focus();
      delete backend.answers["tasks:task"];
      refresh();
      expect(goesOn ? screen.getByRole("link", { name: "Back to Tasks" }) : button("Change")).toHaveFocus();
      cleanup();
    }
  });

  it("opens with what the Task holds, and saves what was changed", async () => {
    show();
    await press("Change");
    expect(heading("Change a Task")).toHaveFocus();
    expect(["Task", "For", "Who sees it", "Due (optional)", "At (optional)"].map((label) => field(label).value)).toEqual(["Pack for the lake", "dana", "parents", "2026-12-27", "16:00"]);
    type("Task", " Pack for the weekend ");
    type("For", "kim");
    type("Due (optional)", "2026-12-28");
    type("Notes", "Take the lamp.");
    await press("Save");
    expect(backend.calls).toEqual([
      [
        "tasks:change",
        {
          taskId: "lake",
          version: 1,
          title: "Pack for the weekend",
          assigneeId: "kim",
          dueDay: TODAY + 2,
          dueMinutes: 960,
          timeZone: "America/New_York",
          notes: "Take the lamp.",
          shownTo: "parents",
          subtasks: [
            { id: "s1", title: "Towels" },
            { id: "s2", title: "Boots" },
          ],
        },
      ],
    ]);
    expect(heading("Pack for the weekend")).toBeInTheDocument();
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    // What was ticked stays so.
    expect(box("Towels")).toBeChecked();
  });

  it("leaves the time in its own zone when nobody touched it, on a device in another one", async () => {
    zone.is = "America/Los_Angeles";
    show();
    await press("Change");
    expect(field("At (optional)").value).toBe("13:00");
    type("Notes", "");
    await press("Save");
    expect(stored("lake")).toMatchObject({ dueMinutes: 960, timeZone: "America/New_York", notes: undefined });
  });

  it("asks for the day of a time, and keeps what is typed", async () => {
    show();
    await press("Change");
    type("Due (optional)", "");
    type("Notes", "Call first");
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("Say on which day, too");
    expect(backend.calls).toEqual([]);
    expect(field("Notes").value).toBe("Call first");
  });

  it("adds a line for a subtask with Enter, takes one away, and leaves out empty ones", async () => {
    show();
    await press("Change");
    const line = (n: number) => screen.getByRole("textbox", { name: `Subtask ${n}` });
    fireEvent.keyDown(line(1), { key: "Enter" });
    expect(lines()).toEqual(["Towels", "", "Boots"]);
    expect(line(2)).toHaveFocus();
    // An empty line makes no more of them, and the browser does not send the form.
    expect(fireEvent.keyDown(line(2), { key: "Enter" })).toBe(false);
    expect(lines()).toHaveLength(3);
    type("Subtask 2", "Lamp");
    await press("Remove subtask 1");
    expect(lines()).toEqual(["Lamp", "Boots"]);
    expect(line(1)).toHaveFocus();
    await press("Add a subtask");
    expect(line(3)).toHaveFocus();
    expect(backend.calls).toEqual([]);
    await press("Save");
    expect((backend.calls[0][1] as { subtasks: unknown }).subtasks).toEqual([{ title: "Lamp" }, { id: "s2", title: "Boots" }]);
  });

  it("goes to the button once the last line is taken away", async () => {
    show("/tasks/task/plants");
    await press("Change");
    await press("Add a subtask");
    await press("Remove subtask 1");
    expect(button("Add a subtask")).toHaveFocus();
    // A line that was added and left empty is nothing to lose.
    await press("Add a subtask");
    expect(leaves()).toBe(false);
    await press("Cancel");
    expect(confirmed).not.toHaveBeenCalled();
    expect(button("Change")).toHaveFocus();
  });

  it("takes an Enter that ends a word of another script for no more than that", async () => {
    show();
    await press("Change");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Subtask 1" }), { key: "Enter", isComposing: true });
    expect(lines()).toHaveLength(2);
  });

  it("counts long notes, and cuts nothing off", async () => {
    show();
    await press("Change");
    type("Notes", "a".repeat(3800));
    expect(screen.queryByText(/characters/)).toBeNull();
    type("Notes", "a".repeat(4100));
    expect(field("Notes").value).toHaveLength(4100);
    expect(field("Notes")).toHaveAccessibleDescription("4,100 of 4,000 characters.");
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("A Task's notes are at most 4000 characters");
    expect(field("Notes").value).toHaveLength(4100);
  });

  it("keeps each word when it is not saved", async () => {
    show();
    await press("Change");
    type("Notes", "Call first");
    type("Subtask 2", "Rain boots");
    backend.failure = new Error("[CONVEX M(tasks:change)] Server Error");
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    expect([field("Notes").value, ...lines()]).toEqual(["Call first", "Towels", "Rain boots"]);
    backend.failure = null;
    await press("Save");
    expect(stored("lake")).toMatchObject({ notes: "Call first" });
  });

  it("is saved once, however often it is pressed, and says without a connection that it waits", async () => {
    let connect = () => {};
    backend.answer = new Promise((resolve) => (connect = resolve));
    show();
    await press("Change");
    type("Notes", "Call first");
    backend.connection = { isWebSocketConnected: false, connectionRetries: 1 };
    await press("Save");
    await press("Saving…");
    refresh();
    expect(screen.getByText("No connection. This is saved as soon as there is one: keep this page open.")).toBeInTheDocument();
    expect(field("Notes")).toHaveAttribute("readonly");
    expect(backend.calls).toHaveLength(1);
    await act(async () => connect());
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });

  it("warns as soon as somebody else changed the Task, with what it says now, and loads that when asked", async () => {
    show();
    await press("Change");
    type("Notes", "Mine");
    elsewhere("lake", { title: "Pack for the mountains", assigneeId: "kim" });
    expect(screen.getByRole("alert")).toHaveTextContent("This Task was changed while you were editing it.");
    const now = screen.getByRole("group", { name: "The Task as it is now" });
    expect(facts(now)).toEqual({ Task: "Pack for the mountains", For: "Kim Marlowe", Due: "Tomorrow, 4:00 PM", "Seen by": "The Parents", Subtasks: "Towels, Boots", Notes: "The tent is in the attic.\nTake the lamp." });
    expect(field("Notes").value).toBe("Mine");
    // A save in spite of it changes nothing.
    await press("Save");
    expect(stored("lake")?.title).toBe("Pack for the mountains");
    expect(field("Notes").value).toBe("Mine");
    await press("Load the current version");
    expect(field("Task").value).toBe("Pack for the mountains");
    expect(screen.getByText("This is the current version. Make your changes again, then save.")).toHaveFocus();
  });

  it("does not warn when somebody ticks it meanwhile, and saves over nothing of that", async () => {
    show();
    await press("Change");
    type("Notes", "Mine");
    backend.tasks = backend.tasks.map((t) => (t._id === "lake" ? { ...t, subtasks: t.subtasks.map((s) => ({ ...s, done: true })) } : t));
    refresh();
    expect(screen.queryByRole("alert")).toBeNull();
    await press("Save");
    expect(stored("lake")!.subtasks.map(({ done }) => done)).toEqual([true, true]);
  });

  it.each([
    ["deleted", null],
    ["hidden from them", { shownTo: "owner", ownerId: "kim" }],
  ])("keeps the text of a Task that was %s, and goes on as a new one", async (_, over) => {
    show();
    await press("Change");
    type("Notes", "Mine");
    elsewhere("lake", over);
    expect(screen.getByRole("alert")).toHaveTextContent("You can no longer open this Task. What you wrote is still here: add it as a new Task, or cancel.");
    noButton("Save");
    await press("Make it a new Task");
    expect(heading("Add a Task")).toBeInTheDocument();
    expect(field("Notes").value).toBe("Mine");
    await press("Add");
    expect(backend.calls.at(-1)).toEqual(["tasks:add", expect.objectContaining({ title: "Pack for the lake", notes: "Mine", shownTo: "parents", subtasks: [{ title: "Towels" }, { title: "Boots" }] })]);
    expect(screen.getByText("Added as a new Task.")).toBeInTheDocument();
  });

  it("does not say that the Task is gone for want of an answer", async () => {
    show();
    await press("Change");
    type("Notes", "Mine");
    backend.answers["tasks:task"] = new Error("Server Error");
    refresh();
    expect(screen.queryByText(/no longer open/)).toBeNull();
    expect(button("Save")).toBeInTheDocument();
  });

  it("asks before Cancel loses what is typed", async () => {
    show();
    await press("Change");
    type("Notes", "Mine");
    confirmed.mockReturnValueOnce(false);
    await press("Cancel");
    expect(field("Notes").value).toBe("Mine");
    await press("Cancel");
    expect(confirmed).toHaveBeenLastCalledWith("Leave this without saving what you wrote?");
    expect(heading("Pack for the lake")).toBeInTheDocument();
    expect(backend.calls).toEqual([]);
  });

  it("waits on its page for a Member who left it, and is closed when nothing is typed", async () => {
    const router = show();
    await press("Change");
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate("/tasks/task/lake"));
    expect(heading("Change a Task")).toBeNull();
    await press("Change");
    type("Notes", "Mine");
    expect(leaves()).toBe(true);
    await act(async () => router.navigate("/tasks"));
    await act(async () => router.navigate("/tasks/task/lake"));
    expect(field("Notes").value).toBe("Mine");
    expect(screen.getByText("You wrote this and did not save it yet.")).toBeInTheDocument();
  });

  it("is not lost to the form of another Task, whose page leads to it", async () => {
    const router = show();
    await press("Change");
    type("Notes", "Mine");
    await act(async () => router.navigate("/tasks/task/plants"));
    expect(heading("Water the plants")).toBeInTheDocument();
    noButton("Change");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Go back to it" })));
    expect(field("Notes").value).toBe("Mine");
  });

  it("is asked about at a sign-out, which leads back to it, and is gone with the session", async () => {
    const router = show();
    await press("Change");
    type("Notes", "Mine alone");
    await act(async () => router.navigate("/chores"));
    await press("Sign out");
    expect(screen.getByText(/^What you wrote about a Task is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/tasks/task/lake");
    expect(field("Notes").value).toBe("Mine alone");
    expect(signOut).not.toHaveBeenCalled();
    backend.signedIn = false;
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("Your session ended before what you wrote or marked was saved");
    expect(document.body.textContent).not.toMatch(/Mine alone|lake/);
  });

  it("still names a Member who left the Family since", async () => {
    show("/tasks/task/cat");
    backend.answers["members:list"] = [dana];
    await press("Change");
    expect(options("For")).toEqual(["Me", "Anyone", "Mia Marlowe"]);
    expect(field("For").value).toBe("mia");
  });
});

describe("a Task and its Project", () => {
  const PROJECTS = [
    project("shed", "Paint the shed", {
      sections: [
        { id: "buy", name: "Buy" },
        { id: "do", name: "Do" },
      ],
    }),
    project("party", "Kim's surprise", { shownTo: "owner" }),
    project("taxes", "Taxes", { ownerId: "kim", shownTo: "parents" }),
    project("hut", "Tree hut", { ownerId: "theo", shownTo: "owner" }),
    project("trip", "Trip to the lake", { finishedAt: NOW }),
  ];
  const inside = (projectId: string, over: Partial<Stored> = {}) => {
    startBackend([task("paint", "Buy green paint", { projectId, ...over })], PROJECTS);
  };
  const change = async (at = "/tasks/task/paint", viewer = dana) => {
    const router = show(at, viewer);
    await press("Change");
    return router;
  };
  const sent = () => backend.calls.at(-1)?.[1] as Record<string, unknown>;

  it("says which it is in and leads there, also once that is finished", () => {
    inside("shed", { sectionId: "buy", ownerId: "kim" });
    show("/tasks/task/paint");
    expect(facts()).toEqual({ Project: " Paint the shed", Section: "Buy", For: "You", Due: "No date", "Seen by": "Everyone", "Added by": "Kim Marlowe" });
    expect(screen.getByRole("link", { name: "Open the Project" })).toHaveAttribute("href", "/tasks/project/shed");
    cleanup();
    inside("trip", { sectionId: "gone" });
    show("/tasks/task/paint");
    expect(facts().Project).toBe(" Trip to the lake");
    expect(facts()).not.toHaveProperty("Section");
  });

  it("is seen as the Project is, whoever added it", () => {
    inside("hut", { ownerId: "dana" });
    show("/tasks/task/paint");
    expect(facts()["Seen by"]).toBe("Theo Marlowe and the Parents");
  });

  it("goes back to the Project once it is deleted", async () => {
    inside("shed");
    const router = show("/tasks/task/paint");
    await press("Delete");
    expect(router.state.location.pathname).toBe("/tasks/project/shed");
    expect(screen.getByText("“Buy green paint” was deleted.")).toBeInTheDocument();
  });

  it("goes to another section, and nobody is asked", async () => {
    inside("shed", { sectionId: "buy" });
    await change();
    expect(["Project", "Section"].map((label) => field(label).value)).toEqual(["shed", "buy"]);
    expect(options("Section")).toEqual(["None", "Buy", "Do"]);
    expect(screen.queryByLabelText("Who sees it")).toBeNull();
    expect(screen.getByText("Seen by: Everyone, as its whole Project.")).toBeInTheDocument();
    type("Section", "do");
    expect(leaves()).toBe(true);
    await press("Save");
    expect(confirmed).not.toHaveBeenCalled();
    expect(sent()).toEqual({ taskId: "paint", version: 1, title: "Buy green paint", assigneeId: "dana", projectId: "shed", sectionId: "do", shownTo: "everyone", subtasks: [] });
  });

  it("asks before it goes to a Project that more people see, by name, and saves nothing on a no", async () => {
    startBackend([task("paint", "Buy green paint", { shownTo: "owner" })], PROJECTS);
    await change();
    expect(options("Project")).toEqual(["None", "Paint the shed", "Kim's surprise", "Taxes", "Tree hut"]);
    type("Project", "shed");
    confirmed.mockReturnValue(false);
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Task. Go on?");
    expect(backend.calls).toEqual([]);
    expect(field("Project").value).toBe("shed");
    confirmed.mockReturnValue(true);
    await press("Save");
    expect(sent()).toMatchObject({ projectId: "shed", shownTo: "everyone" });
    expect(facts().Project).toBe(" Paint the shed");
  });

  // Whoever stands beside a Parent who signs out reads nothing of a Parents' Meeting.
  it.each([
    ["Sign out", "What you wrote about a Task is not saved."],
    [/Tasks$/, "Buy green paint"],
  ])("asks nothing about a Parents' Meeting once its page is gone by “%s”, and saves nothing", async (leave, said) => {
    startBackend([task("paint", "Buy green paint", { shownTo: "parents" })], PROJECTS);
    await change();
    type("Task", "Buy paint");
    type("Who sees it", "everyone");
    confirmed.mockClear();
    backend.failure = new ConvexError(CAME_OF_PARENTS);
    // The answer comes after the page went.
    fireEvent.click(button("Save"));
    fireEvent.click(typeof leave === "string" ? button(leave) : screen.getAllByRole("link", { name: leave })[0]);
    await act(async () => {});
    expect(document.body.textContent).toContain(said);
    expect(confirmed.mock.calls.flat().join()).not.toMatch(/Parents' Meeting/);
    expect(backend.calls).toHaveLength(1);
    expect(stored("paint")).toMatchObject({ title: "Buy green paint", shownTo: "parents" });
  });

  it("asks when its words came of a Parents' Meeting, and keeps what was typed on a no", async () => {
    startBackend([task("paint", "Buy green paint", { shownTo: "parents" })], PROJECTS);
    await change();
    type("Task", "Buy paint");
    type("Who sees it", "everyone");
    confirmed.mockReturnValueOnce(false);
    backend.failure = new ConvexError(CAME_OF_PARENTS);
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^Some of this came of a Parents' Meeting, .*A Child will read the title, .*\. Nothing says where it came from\./));
    expect(backend.calls).toHaveLength(1);
    expect(sent()).not.toHaveProperty("isTold");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field("Task").value).toBe("Buy paint");
    // The server refuses once, and takes the answer.
    confirmed.mockImplementationOnce(() => {
      backend.failure = null;
      return true;
    });
    await press("Save");
    await act(async () => {});
    expect(sent()).toMatchObject({ title: "Buy paint", shownTo: "everyone", isTold: true });
  });

  it("asks before it goes out of the sight of others", async () => {
    inside("shed", { sectionId: "buy" });
    await change();
    type("Project", "taxes");
    // Its section stays behind.
    expect(screen.queryByLabelText("Section")).toBeNull();
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Theo Marlowe and Mia Marlowe will no longer see this Task. Go on?");
    expect(sent()).toMatchObject({ projectId: "taxes", shownTo: "parents" });
    expect(sent()).not.toHaveProperty("sectionId");
  });

  it("does not ask where the same people see it", async () => {
    startBackend([task("paint", "Buy green paint")], PROJECTS);
    await change();
    type("Project", "shed");
    type("Section", "do");
    await press("Save");
    expect(confirmed).not.toHaveBeenCalled();
    expect(sent()).toMatchObject({ projectId: "shed", sectionId: "do" });
  });

  it("comes out of a Project with a word of its own for who sees it", async () => {
    inside("shed");
    await change();
    type("Project", "");
    expect(field("Who sees it").value).toBe("everyone");
    type("Who sees it", "owner");
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will no longer see this Task. Go on?");
    expect(sent()).toMatchObject({ projectId: null, shownTo: "owner" });
    expect(facts()).not.toHaveProperty("Project");
  });

  it("comes out of somebody else's Project as its own Owner's", async () => {
    inside("hut");
    await change();
    type("Project", "");
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Kim Marlowe and Theo Marlowe will no longer see this Task. Go on?");
  });

  it("that is back in its Project as it was has nothing to save", async () => {
    inside("shed");
    await change();
    type("Project", "");
    type("Who sees it", "owner");
    expect(leaves()).toBe(true);
    type("Project", "shed");
    expect(leaves()).toBe(false);
  });

  it("whose section is gone is in none, and can be changed", async () => {
    inside("shed", { sectionId: "gone" });
    await change();
    expect(options("Section")).toEqual(["None", "Buy", "Do"]);
    type("Notes", "Mine");
    await press("Save");
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });

  it("still says for whom it is when they do not see the Project that is picked", async () => {
    startBackend([task("paint", "Buy green paint", { assigneeId: "theo" })], PROJECTS);
    await change();
    type("Project", "taxes");
    expect(options("For")).toEqual(["Me", "Anyone", "Kim Marlowe", "Theo Marlowe"]);
    expect(field("For").value).toBe("theo");
  });

  it("goes only where the same people see it, for who does not say who sees it", async () => {
    startBackend([task("paint", "Buy green paint", { ownerId: "kim", assigneeId: undefined })], PROJECTS);
    await change();
    expect(options("Project")).toEqual(["None", "Paint the shed"]);
    cleanup();
    inside("shed", { ownerId: "kim" });
    await change();
    expect(options("Project")).toEqual(["Paint the shed"]);
  });

  it("of a Child is not offered a Project where they would not see it", async () => {
    startBackend([task("paint", "Buy green paint", { ownerId: "theo", assigneeId: "theo" })], PROJECTS);
    await change();
    expect(options("Project")).toEqual(["None", "Paint the shed", "Tree hut"]);
  });

  it("is given only to who sees the Project", async () => {
    inside("taxes");
    await change();
    expect(options("For")).toEqual(["Me", "Anyone", "Kim Marlowe"]);
  });

  it("keeps the Project that it is in when that is finished", async () => {
    inside("trip");
    await change();
    expect(options("Project")).toEqual(["None", "Trip to the lake", "Paint the shed", "Kim's surprise", "Taxes", "Tree hut"]);
    type("Notes", "Take the lamp.");
    await press("Save");
    expect(sent()).toMatchObject({ projectId: "trip", shownTo: "everyone" });
  });

  it("is not put in a Project that went meanwhile, and says so", async () => {
    startBackend([task("paint", "Buy green paint")], PROJECTS);
    await change();
    type("Project", "hut");
    backend.projects = PROJECTS.slice(0, 1);
    refresh();
    expect(field("Project").querySelector("option:checked")).toHaveTextContent("One that is gone");
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("You can no longer put it in that Project. Pick another one");
    expect(backend.calls).toEqual([]);
    type("Project", "shed");
    await press("Save");
    expect(sent()).toMatchObject({ projectId: "shed" });
  });

  it.each(["members:list", "projects:list"])("waits with a Project that is picked until its names are here: %s", async (name) => {
    startBackend([task("paint", "Buy green paint", { shownTo: "owner" })], PROJECTS);
    await change();
    type("Project", "shed");
    backend.answers[name] = "loading";
    refresh();
    await press("Loading…");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(backend.calls).toEqual([]);
    delete backend.answers[name];
    refresh();
    await press("Save");
    expect(sent()).toMatchObject({ projectId: "shed" });
  });

  it("waits for the Family when it leaves its Project, and not for other words", async () => {
    inside("shed");
    await change();
    backend.answers["members:list"] = "loading";
    refresh();
    type("Project", "");
    await press("Loading…");
    expect(backend.calls).toEqual([]);
    type("Project", "shed");
    type("Notes", "Mine");
    await press("Save");
    expect(sent()).toMatchObject({ projectId: "shed", notes: "Mine" });
  });

  it("is not saved into a Project that is picked and could not load", async () => {
    startBackend([task("paint", "Buy green paint")], PROJECTS);
    await change();
    type("Project", "shed");
    backend.answers["projects:list"] = new Error("Server Error");
    refresh();
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("The Projects could not load. Try again in a moment");
    expect(backend.calls).toEqual([]);
  });

  it("can still be changed while the Projects do not load, and stays in its own", async () => {
    inside("shed", { sectionId: "buy" });
    backend.answers["projects:list"] = new Error("Server Error");
    await change();
    type("Task", "Buy blue paint");
    await press("Save");
    expect(sent()).toMatchObject({ title: "Buy blue paint", projectId: "shed", sectionId: "buy" });
  });

  it("is not saved as the page told it when who sees the Project changed that moment", async () => {
    inside("shed", { sectionId: "buy" });
    await change();
    type("Notes", "Mine");
    backend.projects = PROJECTS.map((p) => (p._id === "shed" ? { ...p, shownTo: "parents" } : p));
    await press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("Who sees that Project changed since; look at it again");
    expect(field("Notes").value).toBe("Mine");
    refresh();
    await press("Save");
    expect(sent()).toMatchObject({ shownTo: "parents" });
  });

  it("asks before what was written goes to more people than saw the Project when the form opened", async () => {
    inside("party");
    await change();
    type("Notes", "It is under the stairs");
    backend.projects = PROJECTS.map((p) => (p._id === "party" ? { ...p, shownTo: "everyone" } : p));
    refresh();
    confirmed.mockReturnValue(false);
    await press("Save");
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Task. Go on?");
    expect(backend.calls).toEqual([]);
    expect(field("Notes").value).toBe("It is under the stairs");
    confirmed.mockReturnValue(true);
    await press("Save");
    expect(sent()).toMatchObject({ projectId: "party", shownTo: "everyone", notes: "It is under the stairs" });
  });

  it("asks the same when it goes to another Project, for each who did not see both", async () => {
    inside("party");
    await change();
    type("Notes", "It is under the stairs");
    type("Project", "shed");
    // Kim sees the Task by now, but not what is typed.
    backend.projects = PROJECTS.map((p) => (p._id === "party" ? { ...p, shownTo: "parents" } : p));
    refresh();
    confirmed.mockReturnValue(false);
    await press("Save");
    expect(confirmed).toHaveBeenLastCalledWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Task. Go on?");
    backend.projects = PROJECTS.map((p) => (p._id === "party" ? { ...p, shownTo: "everyone" } : p));
    refresh();
    await press("Save");
    expect(confirmed).toHaveBeenCalledTimes(2);
    expect(confirmed).toHaveBeenLastCalledWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Task. Go on?");
    expect(backend.calls).toEqual([]);
    // Who no longer sees it is who sees it now.
    type("Project", "taxes");
    await press("Save");
    expect(confirmed).toHaveBeenLastCalledWith("Kim Marlowe will see this Task. Theo Marlowe and Mia Marlowe will no longer see this Task. Go on?");
  });

  it("says nothing of Projects where there are none", async () => {
    show();
    await press("Change");
    expect(screen.queryByLabelText("Project")).toBeNull();
    type("Notes", "Mine");
    await press("Save");
    expect(sent()).not.toHaveProperty("projectId");
  });

  it("loads its place anew when somebody else moved it", async () => {
    inside("shed", { sectionId: "buy" });
    await change();
    type("Notes", "Mine");
    elsewhere("paint", { projectId: "party", sectionId: undefined });
    expect(facts(screen.getByRole("group", { name: "The Task as it is now" })).Project).toBe(" Kim's surprise");
    await press("Load the current version");
    expect(field("Project").value).toBe("party");
  });
});

describe("a Task of a Project on a list", () => {
  it("has the name of its Project, and not the name of its section or of who sees it twice", async () => {
    startBackend([task("paint", "Buy green paint", { projectId: "shed" }), task("open", "Left open", { projectId: "trip" })], [project("shed", "Paint the shed"), project("trip", "Trip", { finishedAt: NOW })]);
    show("/tasks");
    expect(screen.getAllByRole("link").map((l) => l.textContent)).toContain("Buy green paint  Paint the shed ");
    expect(screen.queryByText("Left open")).toBeNull();
  });
});

it("leaves no word of a Task in the title, the address, the history, the storage or a log", async () => {
  const written = [vi.spyOn(Storage.prototype, "setItem"), vi.spyOn(history, "pushState"), vi.spyOn(history, "replaceState")];
  const router = show();
  await press("Change");
  type("Notes", "Mine alone");
  backend.failure = new Error("Server Error");
  await press("Save");
  await act(async () => router.navigate("/tasks"));
  await act(async () => router.navigate("/tasks/task/lake"));
  backend.failure = null;
  await press("Save");
  await press("Delete");
  const kept = leftBehind(document.title, router.state.location, { ...localStorage }, { ...sessionStorage }, written.map((spy) => spy.mock.calls), logged.mock.calls);
  expect(kept).not.toMatch(/Mine alone|Pack|tent|Towels/);
});
