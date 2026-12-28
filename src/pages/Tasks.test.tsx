import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { leftBehind } from "../test/leftBehind";
import { backend, dana, kim, mia, refresh, startBackend, task, theo, type Stored } from "../test/taskBackend";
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
const AT_FOUR = { dueMinutes: 16 * 60, timeZone: "America/New_York" };

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const quick = () => screen.getByRole("textbox", { name: "Add a Task" }) as HTMLInputElement;
const type = (value: string) => fireEvent.change(quick(), { target: { value } });
const pick = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const options = (label: string) => [...field(label).querySelectorAll("option")].map((o) => o.textContent);
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const box = (title: string) => screen.getByRole("checkbox", { name: `Done: ${title}` });
// A tap or a click, which the browser counts; one by a key has 0.
const tick = (title: string) => act(async () => void fireEvent.click(box(title), { detail: 1 }));
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
// Each list of the page by its name, with what its rows say.
const lists = () =>
  Object.fromEntries(
    within(screen.getByRole("main"))
      .queryAllByRole("list")
      .map((list) => [list.getAttribute("aria-label"), within(list).getAllByRole("listitem").map((row) => row.textContent!.replaceAll("\u202f", " "))]),
  );
// What another Member does meanwhile, on their own phone.
const elsewhere = (id: string, over: Partial<Stored>) => {
  backend.tasks = backend.tasks.map((t) => (t._id === id ? { ...t, ...over } : t));
  refresh();
};
const leaves = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

function show(at = "/tasks", viewer = dana) {
  backend.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.clear();
  signOut.mockReset();
  zone.is = "America/New_York";
  startBackend([
    task("bread", "Buy bread", { dueDay: TODAY }),
    task("plumber", "Call the plumber", { dueDay: TODAY, ...AT_FOUR, shownTo: "parents" }),
    task("insurance", "Renew the car insurance", { dueDay: TODAY - 2, notes: "The papers are in the desk", shownTo: "owner" }),
    task("lake", "Pack for the lake", { dueDay: TODAY + 1, ownerId: "kim", subtasks: [{ id: "s1", title: "Towels", done: true }, { id: "s2", title: "Boots", done: false }] }),
    task("passport", "Renew the passport", { dueDay: TODAY + 40 }),
    task("shelf", "Fix the shelf", { assigneeId: undefined }),
    task("plants", "Water the plants", { ownerId: "kim", assigneeId: undefined, dueDay: TODAY }),
    task("speech", "Practice the speech", { ownerId: "theo", assigneeId: "theo", shownTo: "owner" }),
    task("ring", "Pick up the ring", { ownerId: "kim", assigneeId: "kim", shownTo: "owner" }),
    task("mail", "Bring in the mail", { doneAt: NOW - 3_600_000, doneById: "kim" }),
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the page of Tasks", () => {
  it("shows a Member their own by when they are due, and the last ones done", () => {
    show();
    expect(lists()).toEqual({
      Late: ["Renew the car insurance Thu, Dec 24 · Notes · Only you"],
      Today: ["Call the plumber Today, 4:00 PM · The Parents", "Buy bread "],
      "Next 7 days": ["Pack for the lake From Kim Marlowe · Tomorrow · 1 of 2 subtasks"],
      Later: ["Renew the passport Thu, Feb 4, 2027"],
      "No date": ["Fix the shelf Anyone"],
      "Done lately": ["Bring in the mail Done by Kim Marlowe, 1 h ago"],
    });
  });

  it("shows the Tasks of everyone, with whose each is, and leaves the own Private ones to the own list", async () => {
    show();
    await press("Everyone's");
    expect(button("Everyone's")).toHaveAttribute("aria-pressed", "true");
    expect(button("Mine")).toHaveAttribute("aria-pressed", "false");
    expect(lists().Today).toEqual(["Call the plumber You · Today, 4:00 PM · The Parents", "Buy bread You", "Water the plants Anyone"]);
    expect(lists()["No date"]).toEqual(["Fix the shelf Anyone", "Practice the speech Theo Marlowe · Theo Marlowe and the Parents"]);
    expect(document.body.textContent).not.toMatch(/insurance/);
  });

  it("knows nothing of another Parent's Private Task, on either list", async () => {
    show();
    await press("Everyone's");
    expect(document.body.innerHTML).not.toMatch(/the ring|"ring"/);
    await press("Mine");
    expect(document.body.innerHTML).not.toMatch(/the ring|"ring"/);
    cleanup();
    // It is there to be found.
    show("/tasks", kim);
    expect(document.body.innerHTML).toMatch(/the ring/);
  });

  it("shows a time by the clock of this device, and is late from that moment on", async () => {
    zone.is = "America/Los_Angeles";
    show();
    expect(lists().Today).toContain("Call the plumber Today, 1:00 PM · The Parents");
    cleanup();
    vi.setSystemTime(NOW + 6 * 3_600_000 + 60_000);
    show();
    expect(lists().Late).toContain("Call the plumber Today, 1:00 PM · The Parents");
  });

  it("goes along when this device comes to another time zone, in the words of a row as in the lists", () => {
    // 21:00 in New York is the next day in Paris.
    vi.setSystemTime(NOW + 11 * 3_600_000);
    show();
    expect(lists()["Next 7 days"]).toContain("Pack for the lake From Kim Marlowe · Tomorrow · 1 of 2 subtasks");
    zone.is = "Europe/Paris";
    vi.setSystemTime(Date.now() + 1000);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(lists().Today).toEqual(["Pack for the lake From Kim Marlowe · 1 of 2 subtasks"]);
  });

  it("leads from a Task to its page, and only its box ticks it", async () => {
    const router = show();
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: /^Buy bread/ })));
    expect(router.state.location.pathname).toBe("/tasks/task/bread");
    expect(backend.calls).toEqual([]);
  });

  it("says when there is nothing to do", async () => {
    startBackend([]);
    show();
    expect(screen.getByText("Nothing to do.")).toBeInTheDocument();
    await press("Everyone's");
    expect(screen.getByText("Nobody has anything to do.")).toBeInTheDocument();
    expect(lists()).toEqual({});
  });

  it("shows more when asked, and keeps what is there while it loads", async () => {
    startBackend(Array.from({ length: 60 }, (_, i) => task(`t${i}`, `Task ${i}`)));
    show();
    expect(lists()["No date"]).toHaveLength(50);
    backend.answers["tasks:list"] = "loading";
    await press("Show more");
    expect(lists()["No date"]).toHaveLength(50);
    delete backend.answers["tasks:list"];
    refresh();
    expect(lists()["No date"]).toHaveLength(60);
    expect(backend.limits).toEqual([50, 100]);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    // The other list starts short again.
    await press("Everyone's");
    expect(backend.limits).toEqual([50, 100, 50]);
  });

  it("does not show one list under the name of the other while that loads", async () => {
    show();
    backend.answers["tasks:list"] = "loading";
    await press("Everyone's");
    expect(lists()).toEqual({});
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    // What is typed in between is kept.
    expect(quick()).toBeInTheDocument();
  });

  it("keeps the picked list while the Member looks at another page", async () => {
    const router = show();
    await press("Everyone's");
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate("/tasks"));
    expect(button("Everyone's")).toHaveAttribute("aria-pressed", "true");
  });

  it("says why there is nothing where a Parent turned Tasks Off", () => {
    backend.levels.theo = "off";
    show("/tasks", theo);
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Tasks");
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("a new Task", () => {
  it("is one line until something is typed, then says for whom, by when and who sees it", () => {
    show();
    expect(screen.queryByLabelText("Who sees it")).toBeNull();
    type("Buy milk");
    expect([field("Who sees it").value, field("For").value, field("Due (optional)").value]).toEqual(["everyone", "dana", ""]);
    expect(options("Who sees it")).toEqual(["Everyone", "The Parents", "Only me"]);
    expect(options("For")).toEqual(["Me", "Anyone", "Kim Marlowe", "Theo Marlowe", "Mia Marlowe"]);
    expect(quick()).toHaveAccessibleDescription("Seen by: Everyone");
  });

  it("is added as it stands, and the line is ready for the next one", async () => {
    show();
    type("  Buy milk ");
    pick("Due (optional)", "2026-12-27");
    await press("Add");
    expect(backend.calls).toEqual([["tasks:add", { title: "Buy milk", assigneeId: "dana", dueDay: TODAY + 1, shownTo: "everyone", subtasks: [] }]]);
    expect(lists()["Next 7 days"]).toContain("Buy milk Tomorrow");
    expect(screen.getByText("“Buy milk” was added.")).toHaveAttribute("role", "status");
    expect(quick().value).toBe("");
    expect(quick()).toHaveFocus();
    expect(leaves()).toBe(false);
    type("Next");
    expect(field("Due (optional)").value).toBe("");
  });

  it("is for Anyone when it is added to the list of everyone", async () => {
    show();
    await press("Everyone's");
    type("Sweep the porch");
    expect(field("For").value).toBe("");
    await press("Add");
    expect(backend.calls[0][1]).toEqual({ title: "Sweep the porch", shownTo: "everyone", subtasks: [] });
    expect(lists()["No date"]).toContain("Sweep the porch Anyone");
  });

  it.each([
    ["Mine", "For", "kim", "“Buy milk” was added to Everyone's."],
    ["Mine", "For", "", "“Buy milk” was added."],
    ["Everyone's", "Who sees it", "owner", "“Buy milk” was added to Mine."],
    ["Everyone's", "Who sees it", "parents", "“Buy milk” was added."],
  ])("on %s with %s set to %j says where it went, which is true", async (list, label, value, said) => {
    show();
    if (list !== "Mine") await press(list);
    type("Buy milk");
    pick(label, value);
    await press("Add");
    expect(screen.getByText(said)).toBeInTheDocument();
    const isHere = !said.includes("added to");
    expect(JSON.stringify(lists()).includes("Buy milk")).toBe(isHere);
    if (!isHere) await press(list === "Mine" ? "Everyone's" : "Mine");
    expect(JSON.stringify(lists())).toContain("Buy milk");
  });

  it("starts with who saw the last one, for this Member alone, also on another day", async () => {
    show();
    type("Buy a present");
    pick("Who sees it", "owner");
    await press("Add");
    type("Wrap it");
    expect(field("Who sees it").value).toBe("owner");
    cleanup();
    show("/tasks", kim);
    type("Buy milk");
    expect(field("Who sees it").value).toBe("everyone");
    cleanup();
    show();
    type("Buy a card");
    expect(field("Who sees it").value).toBe("owner");
  });

  it("starts with Everyone where the browser keeps nothing", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Full");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Not here");
    });
    show();
    type("Buy milk");
    expect(field("Who sees it").value).toBe("everyone");
    await press("Add");
    expect(screen.getByText("“Buy milk” was added.")).toBeInTheDocument();
  });

  it("is not sent without a word in it", async () => {
    show();
    type("   ");
    await act(async () => void fireEvent.submit(screen.getByRole("form", { name: "Add a Task" })));
    expect(backend.calls).toEqual([]);
    expect(quick()).toHaveFocus();
  });

  it("is sent once, however often it is pressed", async () => {
    backend.answer = new Promise(() => {});
    show();
    type("Buy milk");
    await press("Add");
    await press("Saving…");
    expect(backend.calls).toHaveLength(1);
    expect(quick()).toHaveAttribute("readonly");
  });

  it.each([
    ["in the words of the backend", new ConvexError("Dana Marlowe has 500 open Tasks, which is the most. Finish or delete some first"), "Dana Marlowe has 500 open Tasks, which is the most. Finish or delete some first"],
    ["in plain words", new Error("[CONVEX M(tasks:add)] Server Error"), "Something went wrong. Try again."],
  ])("keeps what is typed when it is not saved, and says so %s", async (_, failure, words) => {
    show();
    type("Buy milk");
    pick("Who sees it", "owner");
    pick("Due (optional)", "2026-12-27");
    backend.failure = failure;
    await press("Add");
    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect([quick().value, field("Who sees it").value, field("Due (optional)").value]).toEqual(["Buy milk", "owner", "2026-12-27"]);
    expect(leftBehind(logged.mock.calls)).not.toMatch(/milk/);
    backend.failure = null;
    await press("Add");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(lists()["Next 7 days"]).toContain("Buy milk Tomorrow · Only you");
  });

  it("says without a connection that it waits, and is added once there is one", async () => {
    let connect = () => {};
    backend.answer = new Promise((resolve) => (connect = resolve));
    show();
    type("Buy milk");
    backend.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    await press("Add");
    expect(screen.getByText("No connection. What you changed is saved as soon as there is one: keep this page open.")).toBeInTheDocument();
    expect(quick().value).toBe("Buy milk");
    backend.connection = { isWebSocketConnected: true, connectionRetries: 0 };
    await act(async () => connect());
    expect(screen.getByText("“Buy milk” was added.")).toBeInTheDocument();
    expect(screen.queryByText(/No connection/)).toBeNull();
  });

  it("waits for a Member who looks at another page, and the browser asks before it goes", async () => {
    const router = show();
    expect(leaves()).toBe(false);
    type("Buy milk");
    pick("For", "kim");
    expect(leaves()).toBe(true);
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate("/tasks"));
    expect([quick().value, field("For").value]).toEqual(["Buy milk", "kim"]);
  });

  it("is asked about at a sign-out, and is gone after it", async () => {
    show();
    type("Buy milk");
    await press("Sign out");
    expect(screen.getByText(/^What you wrote about a new Task is not saved\./)).toBeInTheDocument();
    expect(signOut).not.toHaveBeenCalled();
    await press("Sign out and lose it");
    expect(document.body.innerHTML).not.toContain("Buy milk");
    expect(signOut).toHaveBeenCalledOnce();
  });

  it("has its message until the Member goes elsewhere", async () => {
    const router = show();
    type("Buy milk");
    await press("Add");
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate("/tasks"));
    expect(screen.queryByText(/was added/)).toBeNull();
  });

  it("points a Parent to Chores for what earns Points, and not a Child", () => {
    show();
    type("Buy milk");
    expect(screen.getByRole("link", { name: "Does it earn Points? Then add a Chore" })).toHaveAttribute("href", "/chores");
    cleanup();
    show("/tasks", theo);
    type("Buy milk");
    expect(screen.queryByText(/earn Points/)).toBeNull();
  });

  it("goes to a Parent first from a Member who may only suggest", async () => {
    backend.levels.kim = "suggest";
    show("/tasks", kim);
    type("Buy milk");
    expect(screen.getByText("A Parent looks at it first.")).toBeInTheDocument();
    await press("Ask");
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
    expect(quick().value).toBe("");
  });

  it("is not offered to a Member who may only see", () => {
    backend.levels.kim = "see";
    show("/tasks", kim);
    expect(lists()["No date"]).toEqual(["Pick up the ring Only you"]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("a tick", () => {
  it("shows at once, keeps its place with Undo, and moves to what is done after a few seconds", async () => {
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    show();
    await tick("Call the plumber");
    expect(box("Call the plumber")).toBeChecked();
    expect(screen.getByText("Call the plumber: done.")).toHaveAttribute("role", "status");
    await act(async () => answer());
    expect(backend.calls).toEqual([["tasks:tick", { taskId: "plumber", done: true, dueDay: TODAY }]]);
    expect(lists().Today).toEqual(["Call the plumber Today, 4:00 PM · The ParentsUndo", "Buy bread "]);
    await later(UNDO_MS - 1);
    expect(lists().Today).toHaveLength(2);
    await later(1);
    expect(lists().Today).toEqual(["Buy bread "]);
    expect(lists()["Done lately"][0]).toMatch(/^Call the plumber Done by Dana Marlowe, /);
  });

  it("moves nothing while the Member goes on ticking others", async () => {
    show();
    await tick("Call the plumber");
    await later(4000);
    await tick("Buy bread");
    await later(4000);
    expect(lists().Today).toHaveLength(2);
    await later(2000);
    expect(lists().Today).toBeUndefined();
    expect(lists()["Done lately"]).toHaveLength(3);
  });

  it("leaves its row where it stood among others that are due alike", async () => {
    startBackend(["Oats", "Milk", "Eggs"].flatMap((title) => [task(`${title}-today`, `${title} today`, { dueDay: TODAY }), task(title, title)]));
    show();
    await tick("Oats today");
    await tick("Milk");
    expect(lists()).toEqual({ Today: ["Oats today Undo", "Milk today ", "Eggs today "], "No date": ["Oats ", "Milk Undo", "Eggs "] });
  });

  describe("on a list that changed under the finger", () => {
    const MISSED = "The list changed just as you tapped, so that tap did not count. Look at it, then tap again.";
    // Where each row is on the page, one under the other, and a notice above them
    // pushes them down, which jsdom does not know.
    const layOut = () =>
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        return { top: 60 * [...document.querySelectorAll("[data-task], [role=alert]")].indexOf(this) } as DOMRect;
      });
    const kimTicks = (id: string) => {
      backend.tasks = backend.tasks.map((t) => (t._id === id ? { ...t, doneAt: Date.now(), doneById: "kim" } : t));
      refresh();
    };

    it("does not count for the row that came there, until it was there for a moment", async () => {
      layOut();
      show();
      kimTicks("plumber");
      await tick("Buy bread");
      expect(backend.calls).toEqual([]);
      expect(screen.getByRole("alert")).toHaveTextContent(MISSED);
      await later(700);
      await tick("Buy bread");
      expect(backend.calls).toHaveLength(1);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("counts again that moment later, for the notice moves no row", async () => {
      layOut();
      show();
      kimTicks("plumber");
      await later(500);
      await tick("Buy bread");
      expect(screen.getByRole("alert")).toHaveTextContent(MISSED);
      await later(200);
      await tick("Buy bread");
      expect(backend.calls).toHaveLength(1);
    });

    it("counts right after a tick that was not saved", async () => {
      layOut();
      show();
      backend.failure = new ConvexError("There is no such Task, or you may not open it");
      await tick("Call the plumber");
      expect(screen.getByRole("alert")).toHaveTextContent("“Call the plumber” is not saved as done.");
      backend.failure = null;
      await tick("Buy bread");
      expect(backend.calls).toHaveLength(2);
    });

    it("does not open again what somebody else finished that moment", async () => {
      show();
      kimTicks("bread");
      await tick("Buy bread");
      expect(backend.calls).toEqual([]);
      expect(box("Buy bread")).toBeChecked();
    });

    it("counts for a key, whose focus moves along with its row", async () => {
      layOut();
      show();
      kimTicks("plumber");
      await act(async () => void fireEvent.click(box("Buy bread"), { detail: 0 }));
      expect(backend.calls).toHaveLength(1);
    });

    it("counts for a row that stayed where it was", async () => {
      layOut();
      show();
      kimTicks("bread");
      await tick("Call the plumber");
      expect(backend.calls).toHaveLength(1);
    });

    it("counts at once on a list that was just opened or picked", async () => {
      layOut();
      show();
      await press("Everyone's");
      await tick("Water the plants");
      expect(backend.calls).toHaveLength(1);
    });
  });

  it("is taken back in the same place with Undo", async () => {
    show();
    await tick("Call the plumber");
    await later(2000);
    await press("Undo: Call the plumber");
    expect(box("Call the plumber")).not.toBeChecked();
    // The button that was pressed is gone.
    expect(box("Call the plumber")).toHaveFocus();
    expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
    expect(screen.getByText("Call the plumber: open again.")).toBeInTheDocument();
    expect(backend.calls.map(([, args]) => (args as { done: boolean }).done)).toEqual([true, false]);
    // The time of the first tick is not up for the second one.
    await later(UNDO_MS);
    expect(lists().Today).toEqual(["Call the plumber Today, 4:00 PM · The Parents", "Buy bread "]);
  });

  it("that somebody else set at the same moment shows as done, with no Undo of theirs and no word about it", async () => {
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    show();
    await tick("Buy bread");
    elsewhere("bread", { doneAt: NOW, doneById: "kim" });
    await act(async () => answer());
    expect(box("Buy bread")).toBeChecked();
    expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(lists().Today).toHaveLength(2);
    await later(UNDO_MS);
    expect(lists()["Done lately"][0]).toMatch(/^Buy bread Done by Kim Marlowe, /);
    expect(backend.calls).toHaveLength(1);
  });

  it("is named by its Undo, which leaves alone what somebody else did again since, and says so", async () => {
    show();
    await tick("Buy bread");
    await later(1000);
    elsewhere("bread", { doneAt: NOW + 900, doneById: "kim" });
    await press("Undo: Buy bread");
    expect(backend.calls[1]).toEqual(["tasks:tick", { taskId: "bread", done: false, doneAt: NOW }]);
    expect(screen.getByRole("alert")).toHaveTextContent("“Buy bread” is not saved as open. This Task changed since; look at it again");
    expect(box("Buy bread")).toBeChecked();
  });

  it("has its Undo once it is saved, in a place that is kept free for it", async () => {
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    show();
    await tick("Buy bread");
    const width = () => box("Buy bread").closest("li")!.querySelector(".btn")!.className.replace(" invisible", "");
    expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
    const kept = width();
    await act(async () => answer());
    expect(button("Undo: Buy bread")).toBeInTheDocument();
    expect(width()).toBe(kept);
  });

  it("of a backend from before has no Undo, and a tap on its box still takes it back", async () => {
    backend.isBefore = true;
    show();
    await tick("Buy bread");
    expect(box("Buy bread")).toBeChecked();
    expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
    await later(1000);
    await tick("Buy bread");
    expect(backend.calls[1]).toEqual(["tasks:tick", { taskId: "bread", done: false }]);
    expect(box("Buy bread")).not.toBeChecked();
  });

  it("is one for two taps in a hurry, and a later tap takes it back", async () => {
    show();
    await tick("Buy bread");
    await later(200);
    await tick("Buy bread");
    expect(backend.calls).toHaveLength(1);
    expect(box("Buy bread")).toBeChecked();
    await later(1000);
    await tick("Buy bread");
    expect(box("Buy bread")).not.toBeChecked();
    expect(backend.calls).toHaveLength(2);
  });

  it("opens one that is done again, which stays a moment under the finger", async () => {
    show();
    await tick("Bring in the mail");
    expect(box("Bring in the mail")).not.toBeChecked();
    expect(lists()["Done lately"]).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
    await later(700);
    expect(lists()["Done lately"]).toBeUndefined();
    expect(lists()["No date"]).toContain("Bring in the mail ");
  });

  it("goes back when it is not saved, and says which and why", async () => {
    show();
    backend.failure = new ConvexError("There is no such Task, or you may not open it");
    await tick("Buy bread");
    expect(box("Buy bread")).not.toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent("“Buy bread” is not saved as done. There is no such Task, or you may not open it");
    expect(screen.queryByText("Buy bread: done.")).toBeNull();
    backend.failure = null;
    await tick("Buy bread");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box("Buy bread")).toBeChecked();
  });

  it("waits without a connection, says so, and goes no sooner than it is saved", async () => {
    let connect = () => {};
    backend.answer = new Promise((resolve) => (connect = resolve));
    show();
    backend.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    await tick("Buy bread");
    refresh();
    expect(screen.getByText("No connection. What you changed is saved as soon as there is one: keep this page open.")).toBeInTheDocument();
    await later(UNDO_MS * 3);
    expect(box("Buy bread")).toBeChecked();
    expect(lists().Today).toHaveLength(2);
    await press("Sign out");
    expect(screen.getByText(/^A tick of a Task is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    await act(async () => connect());
    await later(UNDO_MS);
    expect(lists().Today).toEqual(["Call the plumber Today, 4:00 PM · The Parents"]);
  });

  it.each([["just before the six seconds are up", UNDO_MS - 100], ["long after them", UNDO_MS * 3]])("that is saved %s has its six seconds for Undo from then on, and none when somebody else set it", async (_, wait) => {
    for (const isKims of [false, true]) {
      let answer = () => {};
      backend.answer = new Promise((resolve) => (answer = resolve));
      const title = isKims ? "Call the plumber" : "Buy bread";
      show();
      await tick(title);
      if (isKims) elsewhere("plumber", { doneAt: Date.now(), doneById: "kim" });
      await later(wait);
      expect(screen.queryByRole("button", { name: /Undo/ })).toBeNull();
      await act(async () => answer());
      await later(isKims ? 100 : UNDO_MS - 1);
      expect(screen.queryByRole("button", { name: `Undo: ${title}` }) !== null).toBe(!isKims);
      if (!isKims) await later(1);
      expect(lists().Today?.some((row: string) => row.startsWith(title)) ?? false).toBe(false);
      cleanup();
    }
  });

  it("leads back to the page that it was made on, when a sign-out asks about it elsewhere", async () => {
    backend.answer = new Promise(() => {});
    for (const [at, list] of [["/tasks/task/bread", undefined], ["/tasks", "Everyone's"], ["/tasks", "Mine"]] as const) {
      const router = show(at);
      if (list) await press(list);
      await tick("Buy bread");
      await act(async () => router.navigate("/chores"));
      await press("Sign out");
      await press("Go back to it");
      expect([list, router.state.location.pathname]).toEqual([list, at]);
      cleanup();
    }
  });

  it("is not hurried by an answer that comes late to the one before", async () => {
    const answers: (() => void)[] = [];
    show();
    backend.answer = new Promise((resolve) => answers.push(resolve));
    await tick("Buy bread");
    await later(1000);
    backend.answer = new Promise((resolve) => answers.push(resolve));
    await tick("Buy bread");
    await act(async () => answers[0]());
    await later(1000);
    expect(box("Buy bread")).not.toBeChecked();
    await act(async () => answers[1]());
    await later(1000);
    expect(box("Buy bread")).not.toBeChecked();
    expect(backend.tasks.find(({ _id }) => _id === "bread")?.doneAt).toBeUndefined();
  });

  it("that was taken back says nothing when it could not be saved", async () => {
    const answers: (() => void)[] = [];
    show();
    backend.answer = new Promise((resolve) => answers.push(resolve));
    await tick("Buy bread");
    await later(1000);
    backend.answer = new Promise((resolve) => answers.push(resolve));
    await tick("Buy bread");
    backend.failure = new Error("Server Error");
    await act(async () => answers[0]());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Buy bread: open again.")).toBeInTheDocument();
  });

  it("on the own list stays off the list of everyone", async () => {
    show();
    await tick("Renew the car insurance");
    await press("Everyone's");
    expect(document.body.textContent).not.toMatch(/Renew the car insurance (Thu|Done)/);
    expect(screen.queryByRole("checkbox", { name: /insurance/ })).toBeNull();
  });

  it("says what went wrong also after a look at another page", async () => {
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    const router = show();
    await tick("Buy bread");
    await act(async () => router.navigate("/chores"));
    backend.failure = new Error("Server Error");
    await act(async () => answer());
    await act(async () => router.navigate("/tasks"));
    expect(screen.getByRole("alert")).toHaveTextContent("“Buy bread” is not saved as done. Something went wrong. Try again.");
  });

  // Whether the focus came by the keyboard, which jsdom does not know.
  const focusComesBy = (by: "keyboard" | "tap") =>
    vi.spyOn(HTMLElement.prototype, "matches").mockImplementation(function (this: HTMLElement, selector: string) {
      return selector === ":focus-visible" ? by === "keyboard" && this === document.activeElement : Element.prototype.matches.call(this, selector);
    });

  it("moves its row on time after a tap, which leaves the focus there too", async () => {
    show();
    focusComesBy("tap");
    box("Buy bread").focus();
    await tick("Buy bread");
    await later(UNDO_MS);
    expect(lists().Today).toHaveLength(1);
  });

  it("by the keyboard has its full time for Undo, also after one that was taken back", async () => {
    show();
    focusComesBy("keyboard");
    box("Buy bread").focus();
    await tick("Buy bread");
    await press("Undo: Buy bread");
    await later(1500);
    await tick("Buy bread");
    box("Call the plumber").focus();
    await later(3000);
    expect(button("Undo: Buy bread")).toBeInTheDocument();
    await later(3000);
    expect(lists().Today).toHaveLength(1);
  });

  it("does not take its row from under the keyboard", async () => {
    show();
    box("Buy bread").focus();
    focusComesBy("keyboard");
    await tick("Buy bread");
    await later(UNDO_MS * 2);
    expect(box("Buy bread")).toHaveFocus();
    expect(lists().Today).toHaveLength(2);
    box("Call the plumber").focus();
    await later(1000);
    expect(lists().Today).toHaveLength(1);
  });

  it("of two Members at once finishes it once, and both see it", async () => {
    show();
    await press("Everyone's");
    // Kim's comes first, while Dana's is on its way.
    let answer = () => {};
    backend.answer = new Promise((resolve) => (answer = resolve));
    await tick("Water the plants");
    backend.tasks = backend.tasks.map((t) => (t._id === "plants" ? { ...t, doneAt: NOW, doneById: "kim" } : t));
    refresh();
    expect(box("Water the plants")).toBeChecked();
    await act(async () => answer());
    await later(UNDO_MS);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(lists()["Done lately"].filter((row: string) => row.startsWith("Water"))).toEqual(["Water the plants Anyone · Done by Kim Marlowe, just now"]);
  });

  it("is not offered for what is not the Member's to tick", async () => {
    show("/tasks", theo);
    await press("Everyone's");
    expect(screen.queryByRole("checkbox", { name: "Done: Buy bread" })).toBeNull();
    expect(screen.getByRole("link", { name: /^Buy bread/ })).toBeInTheDocument();
    expect(box("Water the plants")).toBeInTheDocument();
  });
});

describe("a Child's Tasks", () => {
  it("are their own first, with the way to their Chores", () => {
    show("/tasks", theo);
    expect(lists()).toEqual({ "No date": ["Practice the speech Only you and your Parents"] });
    expect(screen.getByRole("link", { name: "Your Chores" })).toHaveAttribute("href", "/chores");
    cleanup();
    show("/tasks", dana);
    expect(screen.queryByRole("link", { name: "Your Chores" })).toBeNull();
  });

  it("have no way to Chores where those are Off", () => {
    backend.answers["chores:list"] = new ConvexError("No Access to Chores");
    show("/tasks", theo);
    expect(lists()["No date"]).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "Your Chores" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("say that the Parents see also what is Private", async () => {
    show("/tasks", mia);
    type("Buy a present");
    expect(options("Who sees it")).toEqual(["Everyone", "Only me and my Parents"]);
    // Picked by them as a Parent, or by a page of before: it is kept Private.
    localStorage.setItem("ff-task-shown-to:mia", "parents");
    cleanup();
    show("/tasks", mia);
    type("Buy a present");
    expect(field("Who sees it").value).toBe("owner");
  });

  it("go to a Parent first when they are for someone else, and not when they are for Anyone", async () => {
    show("/tasks", theo);
    type("Feed the cat");
    pick("For", "");
    expect(button("Add")).toBeInTheDocument();
    pick("For", "mia");
    expect(screen.getByText("A Parent looks at it first.")).toBeInTheDocument();
    await press("Ask");
    expect(screen.getByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
  });
});

it("leaves no word of a Task in the title, the address, the history, the storage or a log", async () => {
  const written = [vi.spyOn(Storage.prototype, "setItem"), vi.spyOn(history, "pushState"), vi.spyOn(history, "replaceState")];
  const router = show();
  type("Buy a present");
  pick("Who sees it", "owner");
  backend.failure = new Error("Server Error");
  await press("Add");
  await tick("Renew the car insurance");
  backend.failure = null;
  await press("Add");
  await act(async () => void fireEvent.click(screen.getByRole("link", { name: /^Renew the car insurance/ })));
  await act(async () => router.navigate("/tasks"));
  const kept = leftBehind(document.title, router.state.location, { ...localStorage }, { ...sessionStorage }, written.map((spy) => spy.mock.calls), logged.mock.calls);
  expect(kept).not.toMatch(/present|insurance/i);
});
