// "Make it a Chore" on the page of a Task, and what that page says after it. What the
// backend does is in convex/taskChores.test.ts. All Members and Tasks are made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { fromLocalInput, toLocalInput } from "../lib/time";
import { backend, dana, kim, mia, project, refresh, startBackend, task, theo, type Stored } from "../test/taskBackend";

vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: () => {} }) }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

// A Saturday, 10:00 in New York.
const NOW = Date.UTC(2026, 11, 26, 15);
const TODAY = Date.UTC(2026, 11, 26) / 86_400_000;

const GONE = "The Task Take out the bins cannot be opened any more, so it did not become a Chore. What you typed is not saved.";

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const form = () => screen.queryByRole("form", { name: "Make it a Chore" });
const stored = (id: string) => backend.tasks.find(({ _id }) => _id === id)!;
const made = () => backend.calls.filter(([name]) => name === "tasks:makeChore").map(([, args]) => args as Record<string, unknown>);
// As a change by somebody else, or on another device.
const elsewhere = (id: string, over: Partial<Stored> | null, isTick = false) => {
  backend.tasks = backend.tasks.flatMap((t) => (t._id !== id ? [t] : over ? [{ ...t, ...over, version: t.version + (isTick ? 0 : 1) }] : []));
  refresh();
};
const madeElsewhere = (id: string) => {
  backend.chores = [{ taskId: id, title: "Bins", points: 9, assigneeId: "theo" }];
  elsewhere(id, { doneAt: NOW, doneById: "kim" }, true);
};

function show(at = "/tasks/task/bins", viewer = dana) {
  backend.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}
// The button is in the page, and then in the form.
const open = () => press("Make it a Chore");
const send = () => press("Make it a Chore");

let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.clear();
  startBackend(
    [
      task("bins", "Take out the bins", { assigneeId: "theo", dueDay: TODAY + 1 }),
      task("shed", "Sweep the shed", { assigneeId: "theo", projectId: "yard", notes: "The broom is in the attic.", subtasks: [{ id: "s1", title: "Shelves", done: false }] }),
      task("cat", "Feed the cat", { assigneeId: "mia", dueDay: TODAY, repeats: { every: "week", from: "due", firstDay: TODAY, timeZone: "America/New_York" } }),
      task("gift", "Wrap the gift", { ownerId: "theo", assigneeId: "theo", shownTo: "owner" }),
      task("lamp", "Fix the lamp", { assigneeId: "kim" }),
      task("milk", "Buy milk", { assigneeId: undefined }),
    ],
    [project("yard", "Yard", { shownTo: "parents" })],
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Make it a Chore", () => {
  it("asks for the Points, takes the rest from the Task, and says what comes of it", async () => {
    show();
    await open();
    expect(screen.getByRole("heading", { name: "Make it a Chore" })).toHaveFocus();
    // In the place of the other buttons.
    for (const name of ["Change", "Delete"]) noButton(name);
    expect(field("Chore").value).toBe("Take out the bins");
    expect(field("Points").value).toBe("");
    // The Task has a day alone.
    expect(field("Due (optional)").value).toBe("2026-12-27T18:00");
    expect(form()).toHaveTextContent("Theo Marlowe does it, a Parent confirms it, and only then come the Points. This Task is done at once.");
    expect(form()).toHaveTextContent("Everyone who uses Chores sees it, and so does each Agent that a Parent lets see Chores.");
    type("Points", "5");
    type("Chore", " Bins to the street ");
    await send();
    expect(made()).toEqual([
      { taskId: "bins", version: 1, shownTo: "everyone", title: "Bins to the street", points: 5, dueAt: fromLocalInput("2026-12-27T18:00"), timeZone: "America/New_York" },
    ]);
    // Everyone saw the Task already.
    expect(confirmed).not.toHaveBeenCalled();
    const said = screen.getByText("“Bins to the street” is a Chore now, for Theo Marlowe: 5 Points once a Parent confirms it.");
    expect(said).toHaveFocus();
    expect(form()).toBeNull();
  });

  it("sends nothing without Points", async () => {
    show();
    await open();
    await send();
    expect(made()).toEqual([]);
    expect(form()).toBeInTheDocument();
  });

  it("takes the time of the Task when it has one, and none when it has no day", async () => {
    elsewhere("bins", { dueDay: TODAY, dueMinutes: 16 * 60, timeZone: "America/New_York" });
    show();
    await open();
    expect(field("Due (optional)").value).toBe(toLocalInput(Date.UTC(2026, 11, 26, 21)));
    cleanup();
    elsewhere("bins", { dueDay: undefined, dueMinutes: undefined, timeZone: undefined });
    show();
    await open();
    expect(field("Due (optional)").value).toBe("");
    type("Points", "1");
    await send();
    expect(made()[0].dueAt).toBeUndefined();
    expect(screen.getByText(/: 1 Point once a Parent confirms it\.$/)).toBeInTheDocument();
  });

  it("says before it what a Chore does not hold, and asks about each who did not see the Task, by name", async () => {
    show("/tasks/task/shed");
    await open();
    expect(form()).toHaveTextContent("What a Chore does not hold stays with this Task: its notes, subtasks, and Project.");
    type("Points", "10");
    confirmed.mockReturnValue(false);
    await send();
    expect(confirmed).toHaveBeenLastCalledWith("Theo Marlowe and Mia Marlowe will see the Chore. Go on?");
    expect(made()).toEqual([]);
    expect(field("Points").value).toBe("10");
    confirmed.mockReturnValue(true);
    await send();
    expect(made()).toEqual([expect.objectContaining({ shownTo: "parents", points: 10 })]);
  });

  it("cuts nothing off a title that is too long for a Chore, and says so", async () => {
    const title = "Rake the leaves ".repeat(8).trim();
    elsewhere("bins", { title });
    show();
    await open();
    expect(field("Chore").value).toBe(title);
    expect(field("Chore")).toHaveAccessibleDescription("127 of 100 characters: make it shorter. The Task keeps its own title.");
    type("Points", "5");
    await send();
    expect(screen.getByRole("alert")).toHaveTextContent("A Chore's title is at most 100 characters");
    expect(made()).toEqual([]);
    type("Chore", "Rake the leaves");
    expect(screen.queryByText(/of 100 characters/)).toBeNull();
    await send();
    expect(made()).toHaveLength(1);
  });

  it("is given up with Cancel, which gives the focus back", async () => {
    show();
    await open();
    await press("Cancel");
    expect(form()).toBeNull();
    expect(button("Make it a Chore")).toHaveFocus();
    expect(made()).toEqual([]);
  });

  it("is sent once, however often it is pressed, and says without a connection that it waits", async () => {
    show();
    await open();
    type("Points", "5");
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    await send();
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    await press("Saving…");
    backend.connection = { isWebSocketConnected: false, connectionRetries: 3 };
    refresh();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(form()).toHaveTextContent("No connection. This is saved as soon as there is one: keep this page open.");
    await act(async () => answer());
    expect(made()).toHaveLength(1);
    expect(form()).toBeNull();
  });

  it("waits until it knows whom it has to ask about", async () => {
    backend.answers = { "members:list": "loading" };
    show("/tasks/task/shed");
    await open();
    type("Points", "5");
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await press("Loading…");
    expect(made()).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
    backend.answers = {};
    refresh();
    await send();
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(made()).toHaveLength(1);
  });

  it("says what was made, also when the page shows the Chore before the answer is there", async () => {
    show();
    await open();
    type("Points", "5");
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    await send();
    const { tasks } = backend;
    backend.chores = [{ taskId: "bins", title: "Take out the bins", points: 5, assigneeId: "theo" }];
    act(() => elsewhere("bins", { doneAt: NOW, doneById: "dana" }));
    expect(form()).toBeInTheDocument();
    // The made-up backend makes the change only now.
    Object.assign(backend, { tasks, chores: [] });
    await act(async () => answer());
    expect(form()).toBeNull();
    expect(screen.getByText("“Take out the bins” is a Chore now, for Theo Marlowe: 5 Points once a Parent confirms it.")).toBeInTheDocument();
  });

  it("takes away what the page said before, and an error while it is sent again", async () => {
    show();
    await press("Change");
    await press("Save");
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    await open();
    expect(screen.queryByText("Saved.")).toBeNull();
    type("Points", "5");
    backend.failure = new ConvexError("A Family has at most 200 Chores to do at once");
    await send();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    backend.answer = new Promise(() => {});
    await send();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps what is typed when it is not saved, and can be sent again", async () => {
    show();
    await open();
    type("Points", "5");
    backend.failure = new ConvexError("A Family has at most 200 Chores to do at once");
    await send();
    expect(screen.getByRole("alert")).toHaveTextContent("A Family has at most 200 Chores to do at once");
    expect(field("Points").value).toBe("5");
    expect(stored("bins").doneAt).toBeUndefined();
    backend.failure = null;
    type("Points", "06");
    await send();
    expect(screen.getByText("“Take out the bins” is a Chore now, for Theo Marlowe: 6 Points once a Parent confirms it.")).toBeInTheDocument();
  });

  it("says that no Reminder comes when the time is past, as for a Task that is due today, at seven in the evening", async () => {
    const said = /That time is past, so no Reminder comes for it\./;
    vi.setSystemTime(new Date(2026, 11, 27, 19));
    show();
    await open();
    expect(field("Due (optional)")).toHaveAccessibleDescription(said);
    type("Due (optional)", "2026-12-31T18:00");
    expect(field("Due (optional)")).not.toHaveAccessibleDescription();
    type("Due (optional)", "");
    expect(form()).not.toHaveTextContent(said);
  });

  it("says that it is one when the answer got lost", async () => {
    show();
    await open();
    type("Points", "5");
    backend.losesAnswer = true;
    await send();
    expect(screen.getByText("“Take out the bins” is a Chore now. Look under Chores whether its Points are right.")).toBeInTheDocument();
    expect(form()).toBeNull();
    expect(backend.chores).toHaveLength(1);
    // The page has its other buttons again.
    expect(button("Delete")).toBeInTheDocument();
  });
});

describe("a Task that somebody did something to while the form is open", () => {
  const start = async () => {
    show();
    await open();
    type("Points", "5");
  };

  it("is shown as it is now, and the form begins again from that", async () => {
    await start();
    elsewhere("bins", { title: "Bins and boxes", assigneeId: "mia" });
    expect(screen.getByRole("alert")).toHaveTextContent("This Task was changed while you were editing it.");
    const now = screen.getByRole("group", { name: "The Task as it is now" });
    expect(now).toHaveTextContent("Bins and boxes");
    expect(now).toHaveTextContent("Mia Marlowe");
    await press("Load the current version");
    expect(field("Chore").value).toBe("Bins and boxes");
    expect(field("Points").value).toBe("");
    expect(form()).toHaveTextContent("Mia Marlowe does it");
  });

  it("is not made one behind the back of whoever sees its Project now", async () => {
    show("/tasks/task/shed");
    await open();
    backend.projects = backend.projects.map((p) => ({ ...p, shownTo: "everyone", version: 2 }));
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("This Task was changed while you were editing it.");
  });

  it("is done by now: the form says who did it, and then why there is no Chore", async () => {
    await start();
    elsewhere("bins", { doneAt: NOW, doneById: "theo" }, true);
    expect(screen.getByRole("group", { name: "The Task as it is now" })).toHaveTextContent("Done by Theo Marlowe");
    await press("Load the current version");
    expect(screen.getByRole("heading", { name: "This Task cannot become a Chore" })).toHaveFocus();
    expect(screen.getByText("It is done by now, or no Child has it any more.")).toBeInTheDocument();
    await press("OK");
    expect(screen.queryByRole("heading", { name: "This Task cannot become a Chore" })).toBeNull();
    noButton("Make it a Chore");
  });

  it("is a Chore already: the form goes, and says so", async () => {
    await start();
    madeElsewhere("bins");
    expect(form()).toBeNull();
    expect(screen.getByText("“Take out the bins” is a Chore now. Look under Chores whether its Points are right.")).toBeInTheDocument();
    expect(made()).toEqual([]);
  });

  it("is gone: the page says that nothing was saved", async () => {
    await start();
    elsewhere("bins", null);
    expect(screen.getByText(GONE)).toBeInTheDocument();
  });
});

describe("what is typed about the Chore", () => {
  const WAITS = "You wrote this and did not save it yet.";
  const typeIt = async () => {
    const router = show();
    await open();
    type("Points", "5");
    type("Chore", "Bins to the street");
    return router;
  };
  const go = (router: ReturnType<typeof show>, to: string) => act(async () => router.navigate(to));

  it("waits for a Parent who leaves the page, and is sent then", async () => {
    const router = await typeIt();
    expect(screen.queryByText(WAITS)).toBeNull();
    await go(router, "/tasks");
    expect(form()).toBeNull();
    await go(router, "/tasks/task/bins");
    expect(screen.getByRole("heading", { name: "Make it a Chore" })).toHaveFocus();
    expect(screen.getByText(WAITS)).toBeInTheDocument();
    expect([field("Chore").value, field("Points").value]).toEqual(["Bins to the street", "5"]);
    await send();
    expect(made()).toEqual([expect.objectContaining({ taskId: "bins", version: 1, title: "Bins to the street", points: 5 })]);
    expect(form()).toBeNull();
    expect(screen.getByText("“Bins to the street” is a Chore now, for Theo Marlowe: 5 Points once a Parent confirms it.")).toBeInTheDocument();
  });

  it.each([["Points", "5"], ["Chore", "Bins to the street"], ["Due (optional)", "2027-01-09T09:00"]])("waits when it is the %s alone", async (label, value) => {
    const router = show();
    await open();
    type(label, value);
    await go(router, "/tasks");
    await go(router, "/tasks/task/bins");
    expect(field(label).value).toBe(value);
  });

  it("does not wait when it is nothing", async () => {
    const router = show();
    await open();
    await go(router, "/tasks");
    await go(router, "/tasks/task/bins");
    expect(form()).toBeNull();
    expect(button("Make it a Chore")).toBeInTheDocument();
  });

  it("is not lost to another Task, whose page leads to it and can be changed all the same", async () => {
    const router = await typeIt();
    await go(router, "/tasks/task/shed");
    noButton("Make it a Chore");
    expect(button("Change")).toBeInTheDocument();
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Go back to it" })));
    expect(field("Points").value).toBe("5");
    // No Chore can come of this one, so its page has no word of the other.
    await go(router, "/tasks/task/lamp");
    expect(screen.queryByRole("link", { name: "Go back to it" })).toBeNull();
  });

  it("is given up with Cancel only when the Parent says so", async () => {
    await typeIt();
    confirmed.mockReturnValue(false);
    await press("Cancel");
    expect(confirmed).toHaveBeenLastCalledWith("Leave this without saving what you wrote?");
    expect(field("Points").value).toBe("5");
    confirmed.mockReturnValue(true);
    await press("Cancel");
    expect(form()).toBeNull();
    expect(button("Make it a Chore")).toHaveFocus();
  });

  it("is asked about at a sign-out, which leads back to it, and is gone with the session", async () => {
    const router = await typeIt();
    await go(router, "/chores");
    await press("Sign out");
    expect(screen.getByText(/^What you wrote about a Chore is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/tasks/task/bins");
    expect(field("Points").value).toBe("5");
    backend.signedIn = false;
    refresh();
    expect(document.body.textContent).not.toMatch(/Bins/);
  });

  it("is compared with the Task as it is once the Parent is back", async () => {
    const router = await typeIt();
    await go(router, "/tasks");
    elsewhere("bins", { title: "Bins and boxes" });
    await go(router, "/tasks/task/bins");
    expect(field("Points").value).toBe("5");
    expect(screen.getByRole("alert")).toHaveTextContent("This Task was changed while you were editing it.");
    await press("Load the current version");
    expect([field("Chore").value, field("Points").value]).toEqual(["Bins and boxes", ""]);
    expect(screen.queryByText(WAITS)).toBeNull();
  });

  it("is not called lost while its answer is on the way, also when the Task goes meanwhile", async () => {
    await typeIt();
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    await send();
    const { tasks } = backend;
    elsewhere("bins", null);
    expect(screen.queryByText(GONE)).toBeNull();
    // The Chore was made a moment before the Task went.
    backend.tasks = tasks;
    await act(async () => answer());
    expect(made()).toHaveLength(1);
    expect(screen.queryByText(GONE)).toBeNull();
  });

  it("goes once the Task is a Chore meanwhile, or gone, and the page says so", async () => {
    let router = await typeIt();
    await go(router, "/tasks");
    madeElsewhere("bins");
    await go(router, "/tasks/task/bins");
    expect(form()).toBeNull();
    expect(screen.getByText(/is a Chore now\. Look under Chores/)).toBeInTheDocument();
    cleanup();
    backend.chores = [];
    elsewhere("bins", { doneAt: undefined });
    router = await typeIt();
    await go(router, "/tasks");
    elsewhere("bins", null);
    await go(router, "/tasks/task/bins");
    expect(screen.getByText(GONE)).toBeInTheDocument();
    // Nothing is left to ask about.
    await press("Sign out");
    expect(screen.queryByText(/^What you wrote about/)).toBeNull();
  });

  it("stays while the Task does not load", async () => {
    await typeIt();
    backend.answers["tasks:task"] = new Error("Server Error");
    refresh();
    expect(form()).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("This Task could not load. Try again in a moment.");
    delete backend.answers["tasks:task"];
    refresh();
    expect(field("Points").value).toBe("5");
  });

  it("waits with what was wrong when the answer comes after the Parent left", async () => {
    const router = await typeIt();
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    backend.failure = new ConvexError("A Family has at most 200 Chores to do at once");
    await send();
    await go(router, "/tasks");
    await act(async () => answer());
    await go(router, "/tasks/task/bins");
    expect(screen.getByRole("alert")).toHaveTextContent("A Family has at most 200 Chores to do at once");
    expect(field("Points").value).toBe("5");
  });
});

describe("a Task that cannot become a Chore", () => {
  it("says why in the place of the form, and the focus goes back", async () => {
    for (const [id, whyNot] of [
      ["cat", "This Task repeats, so it cannot become a Chore. Add a new Chore, which can repeat every day or every week, then delete this Task."],
      ["gift", "This Task is Private, and everyone sees a Chore. Show it to everyone first."],
    ]) {
      show(`/tasks/task/${id}`);
      await open();
      expect(screen.getByRole("heading", { name: "This Task cannot become a Chore" })).toHaveFocus();
      expect(screen.getByText(whyNot)).toBeInTheDocument();
      expect(form()).toBeNull();
      await press("OK");
      expect(button("Make it a Chore")).toHaveFocus();
      cleanup();
    }
    expect(made()).toEqual([]);
  });

  it("says that the Child does not use Chores", async () => {
    backend.noChores = ["theo"];
    show();
    await open();
    expect(screen.getByText("The Child who has this Task does not use Chores: their Access is Off.")).toBeInTheDocument();
  });

  it("has no button where a Chore is out of the question: it is a Parent's, Anyone's or done, or a Child looks at it", () => {
    elsewhere("shed", { doneAt: NOW, doneById: "theo" }, true);
    for (const [id, viewer] of [["lamp", dana], ["milk", dana], ["shed", dana], ["bins", theo], ["cat", mia]] as const) {
      show(`/tasks/task/${id}`, viewer);
      expect(screen.getAllByRole("heading").length).toBeGreaterThan(0);
      expect(screen.queryByRole("alert")).toBeNull();
      noButton("Make it a Chore");
      cleanup();
    }
  });

  it("has none from the moment that it is ticked, and has it again with Undo", async () => {
    show();
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    await act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: "Done: Take out the bins" })));
    expect(stored("bins").doneAt).toBeUndefined();
    noButton("Make it a Chore");
    await act(async () => answer());
    noButton("Make it a Chore");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Undo/ })));
    expect(button("Make it a Chore")).toBeInTheDocument();
  });
});

describe("a Task that is a Chore now", () => {
  beforeEach(() => {
    backend.chores = [{ taskId: "bins", title: "Take out the bins", points: 5, assigneeId: "theo" }];
    elsewhere("bins", { doneAt: NOW, doneById: "dana" }, true);
  });

  it("has no box to untick, and tells a Parent the way back", () => {
    show();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText(/^Done by Dana Marlowe/)).toBeInTheDocument();
    expect(screen.getByText("This Task is a Chore now. To have the Task back, delete the Chore first, then come here and open the Task again.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the Chores" })).toHaveAttribute("href", "/chores");
  });

  it("leads the Child to the Chore, and tells the others no more than that it is one", () => {
    show(undefined, theo);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("This Task is a Chore now.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the Chores" })).toBeInTheDocument();
    cleanup();
    show(undefined, mia);
    expect(screen.getByText("This Task is a Chore now.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open the Chores" })).toBeNull();
    noButton(/^Ask a Parent to open it again/);
  });

  it("can be opened again once the Chore is gone", async () => {
    show();
    backend.chores = [];
    refresh();
    await act(async () => void fireEvent.click(screen.getByRole("checkbox", { name: "Done: Take out the bins" })));
    expect(stored("bins").doneAt).toBeUndefined();
    expect(button("Make it a Chore")).toBeInTheDocument();
  });

  it("says so on a list of done ones, where it has no box either until the Chore is over", async () => {
    show("/tasks", kim);
    await press("Everyone's");
    const row = () => screen.getByRole("link", { name: /^Take out the bins/ }).closest("li")!;
    expect(row()).toHaveTextContent(/^Take out the bins .* · A Chore now/);
    expect(within(row()).queryByRole("checkbox")).toBeNull();
    backend.chores = [];
    refresh();
    expect(row()).not.toHaveTextContent("Chore");
    expect(within(row()).getByRole("checkbox", { name: "Done: Take out the bins" })).toBeInTheDocument();
  });

  it("stays done on a list that did not know it yet, which says why", async () => {
    const { chores } = backend;
    backend.chores = [];
    show("/tasks", kim);
    await press("Everyone's");
    backend.chores = chores;
    const done = screen.getByRole("checkbox", { name: "Done: Take out the bins" });
    await act(async () => void fireEvent.click(done));
    expect(stored("bins").doneAt).toBe(NOW);
    expect(within(document.body).getByText(/“Take out the bins” is not saved as open\. This Task is a Chore now\. To have the Task back, a Parent deletes the Chore first/)).toBeInTheDocument();
  });
});
