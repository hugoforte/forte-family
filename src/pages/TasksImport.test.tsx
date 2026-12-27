// The page on which a Parent pastes a list, sees what comes of it, brings it in and
// takes it back. What a line becomes is in src/lib/pastedLines.test.ts, and what the
// backend does with it in convex/taskImports.test.ts. All Members and Tasks are made
// up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Lines } from "../../convex/lib/taskRules";
import App from "../App";
import { backend, dana, kim, project, refresh, startBackend, task, theo, type StoredProject } from "../test/taskBackend";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/taskBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));

const NOW = Date.UTC(2026, 11, 26, 15);
const LIST = "Your list, one Task a line";

const show = (at = "/tasks/import", viewer = dana) => {
  backend.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
};
const main = () => within(screen.getByRole("main"));
const field = () => main().getByRole("textbox", { name: LIST }) as HTMLTextAreaElement;
const paste = (text: string) => act(async () => void fireEvent.change(field(), { target: { value: text } }));
const select = (name: string) => main().getByRole("combobox", { name }) as HTMLSelectElement;
const pick = (name: string, option: string) => act(async () => void fireEvent.change(select(name), { target: { value: [...select(name).options].find((o) => o.textContent === option)!.value } }));
const picked = (name: string) => select(name).selectedOptions[0].textContent;
const button = (name: string | RegExp) => main().getByRole("button", { name });
const noButton = (name: string | RegExp) => expect(main().queryByRole("button", { name })).toBeNull();
// A list goes in parts, each after the answer to the one before: all of them are in
// once nothing is left to do.
const settled = () => new Promise((done) => setTimeout(done));
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(button(name));
    await settled();
  });
const tick = (name: string | RegExp) => act(async () => void fireEvent.click(main().getByRole("checkbox", { name })));
const rows = (name: string) => within(main().getByRole("list", { name })).getAllByRole("listitem").map((row) => row.textContent);
const comes = () => (main().queryByRole("list", { name: "What comes in" }) ? rows("What comes in") : []);
const leftOut = () => (main().queryByRole("list", { name: "Left out" }) ? rows("Left out") : []);
const lists = () => (main().queryByRole("list", { name: "Lists that you brought in" }) ? rows("Lists that you brought in") : []);
const status = () => main().getAllByRole("status").map((one) => one.textContent);
const sent = () => backend.calls.filter(([name]) => name === "taskImports:bringIn").map(([, args]) => args as Lines);
const titles = () => backend.tasks.map(({ title }) => title);
const asksToLeave = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
// A change waits for its answer until it is let go.
function hold() {
  let letGo = () => {};
  backend.answer = new Promise((done) => (letGo = done));
  return () =>
    act(async () => {
      backend.answer = null;
      letGo();
      await settled();
    });
}
const elsewhere = (id: string, over: Partial<StoredProject> | null) => {
  backend.projects = backend.projects.flatMap((p) => (p._id !== id ? [p] : over ? [{ ...p, ...over }] : []));
  refresh();
};
const many = (count: number) => Array.from({ length: count }, (_, i) => `Line ${i + 1}`);

let logged: ReturnType<typeof vi.spyOn>;
let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  localStorage.clear();
  signOut.mockReset();
  startBackend(
    [task("bread", "Bread", { shownTo: "owner" }), task("rake", "Rake", { projectId: "shed", ownerId: "kim", assigneeId: undefined }), task("kims", "Kim's own", { ownerId: "kim", assigneeId: "kim" })],
    [project("shed", "The shed", { ownerId: "kim", sections: [{ id: "buy", name: "Buy" }] }), project("present", "A present", { shownTo: "owner" }), project("kims", "Kim's plan", { ownerId: "kim", shownTo: "owner" })],
  );
});
afterEach(() => {
  // No word of a Task in the log, whatever a test did.
  expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Milk|Bread|Line \d/);
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the way to it", () => {
  it("is on a Parent's lists, and not on a Child's", async () => {
    const router = show("/tasks");
    await act(async () => void fireEvent.click(main().getByRole("link", { name: "Bring in a list" })));
    expect(router.state.location.pathname).toBe("/tasks/import");
    expect(main().getByRole("heading", { level: 1 })).toHaveTextContent("Bring in a list");
    cleanup();
    show("/tasks", theo);
    expect(main().queryByRole("link", { name: "Bring in a list" })).toBeNull();
  });

  it("leads a Child who has the address to nothing but a word", () => {
    show("/tasks/import", theo);
    expect(main().getByText("Only a Parent brings in a list of Tasks.")).toBeInTheDocument();
    expect(main().queryByRole("textbox")).toBeNull();
    expect(lists()).toEqual([]);
  });
});

describe("the preview", () => {
  it("is not there before something is pasted, and nothing is sent of what is", async () => {
    show();
    expect(main().queryByText("What comes in")).toBeNull();
    expect(button("Bring in")).toHaveAttribute("aria-disabled", "true");
    await paste("Milk\nEggs");
    expect(status()).toEqual(["2 Tasks in no Project"]);
    expect(button("Bring in 2 Tasks")).toHaveAttribute("aria-disabled", "false");
    expect(backend.calls).toEqual([]);
  });

  it("starts at the Parent alone, whatever they picked for a new Task last", async () => {
    localStorage.setItem("ff-task-shown-to:dana", "everyone");
    show();
    await paste("Milk");
    expect(picked("Who sees them")).toBe("Only me");
    expect(main().getByText(/^Seen by/)).toHaveTextContent("Seen by: Only you. They are for Anyone and have no day yet. Nobody gets a notice.");
    await pick("Who sees them", "The Parents");
    expect(main().getByText(/^Seen by/)).toHaveTextContent("Seen by: The Parents.");
  });

  it("offers the open Projects that the Parent sees, and says who sees each", async () => {
    show();
    await paste("Milk");
    expect([...select("Project").options].map((o) => o.textContent)).toEqual(["None", "The shed", "A present"]);
    await pick("Project", "The shed");
    expect(main().queryByRole("combobox", { name: "Who sees them" })).toBeNull();
    expect(status()).toEqual(["1 Task in the Project The shed"]);
    expect(main().getByText(/^Seen by/)).toHaveTextContent("Seen by: Everyone, as its whole Project.");
    await pick("Project", "A present");
    expect(main().getByText(/^Seen by/)).toHaveTextContent("Seen by: Only you, as its whole Project.");
    expect(main().queryByRole("combobox", { name: "Section" })).toBeNull();
  });

  it("shows each Task with what was taken away from its line", async () => {
    show();
    await paste("1. [ ] Milk\n- Eggs\u200B\nSalt\u200B\u200B\nRice");
    expect(comes()).toEqual(["MilkWithout “1. [ ]”", "EggsWithout “-” and a sign that cannot be seen", "SaltWithout 2 signs that cannot be seen", "Rice"]);
    await tick(/^Take away bullets/);
    expect(comes()).toEqual(["1. [ ] Milk", "- EggsWithout a sign that cannot be seen", "SaltWithout 2 signs that cannot be seen", "Rice"]);
    expect(leftOut()).toEqual([]);
  });

  it("offers no choice about bullets where there is none", async () => {
    show();
    await paste("Milk");
    expect(main().queryByRole("checkbox")).toBeNull();
  });

  it("says what is left out, why, and which lines", async () => {
    show();
    const long = "x".repeat(300);
    await paste(`Milk\n\n---\n[x] Eggs\n${long}\nbread\nMilk\nSalt`);
    expect(comes()).toEqual(["Milk", "Salt"]);
    expect(main().getByRole("heading", { level: 3 })).toHaveTextContent("6 lines left out");
    expect(leftOut()).toEqual([
      "2 lines without a word.",
      "1 line ticked already: line 4 “Eggs”.",
      `1 line with more than 250 characters: line 5 “${"x".repeat(60)}…” (300). Make it shorter to bring it in.`,
      "2 lines that say the same as an open Task there or as a line above: line 6 “bread”, line 7 “Milk”.",
    ]);
  });

  it("brings in what says the same too, when somebody wants it", async () => {
    show();
    await paste("Milk\nMilk\nBread");
    expect(status()).toEqual(["1 Task in no Project"]);
    await tick("Bring in what says the same too: 2 lines");
    expect(status()).toEqual(["3 Tasks in no Project"]);
    expect(leftOut()).toEqual([]);
    await press("Bring in 3 Tasks");
    expect(titles().slice(-3)).toEqual(["Milk", "Milk", "Bread"]);
  });

  it("looks for the same words where the list goes, and names a few of many", async () => {
    show();
    await paste("Rake\nBread\nBread\nBread\nBread\nBread");
    expect(comes()).toEqual(["Rake"]);
    expect(leftOut()).toEqual(["5 lines that say the same as an open Task there or as a line above: line 2 “Bread”, line 3 “Bread”, line 4 “Bread” and 2 more."]);
    await pick("Project", "The shed");
    expect(comes()).toEqual(["Bread"]);
  });

  it("says that there is no room for the last ones, and where", async () => {
    backend.tasks = many(498).map((title) => task(title, `There ${title}`));
    show();
    await paste("Milk\nEggs\nSalt\nRice");
    expect(comes()).toEqual(["Milk", "Eggs"]);
    expect(leftOut()).toEqual(["2 lines at the end, because you have at most 500 open Tasks in no Project: line 3 “Salt”, line 4 “Rice”."]);
    backend.tasks = many(199).map((title) => task(title, `There ${title}`, { projectId: "shed" }));
    await pick("Project", "The shed");
    expect(leftOut()).toEqual(["3 lines at the end, because a Project has at most 200 open Tasks, and 2,000 with the done ones: line 2 “Eggs”, line 3 “Salt”, line 4 “Rice”."]);
  });

  it("shows the first twenty of many, and all of them when asked", async () => {
    show();
    await paste(many(45).join("\n"));
    expect(comes()).toHaveLength(20);
    await press("Show all 45");
    expect(comes()).toHaveLength(45);
    await press("Show fewer");
    expect(comes()).toHaveLength(20);
  });

  it("brings in nothing when nothing is left of the list", async () => {
    show();
    await paste("Bread\n\n");
    expect(status()).toEqual(["No Task in no Project"]);
    await press("Bring in");
    expect(sent()).toEqual([]);
    expect(field().value).toBe("Bread\n\n");
  });

  it.each(["taskImports:place", "members:list"])("waits for what is there already, and for the Family: %s", async (name) => {
    backend.answers[name] = "loading";
    show();
    expect(button("Bring in")).toHaveAttribute("aria-disabled", "true");
    await paste("Milk\nBread");
    expect(status()).toEqual(["Looking at what is there already…"]);
    expect(button("Loading…")).toHaveAttribute("aria-disabled", "true");
    await press("Loading…");
    expect(main().queryByRole("alert")).toBeNull();
    expect(sent()).toEqual([]);
    delete backend.answers[name];
    refresh();
    expect(status()).toEqual(["1 Task in no Project"]);
    await press("Bring in 1 Task");
    expect(sent()).toHaveLength(1);
  });

  it("waits for the Projects when one was picked before the page came back", async () => {
    const router = show();
    await paste("Milk");
    await pick("Project", "The shed");
    await act(async () => void router.navigate("/tasks"));
    backend.answers["projects:list"] = "loading";
    await act(async () => void router.navigate("/tasks/import"));
    await press("Loading…");
    expect(main().queryByRole("alert")).toBeNull();
    delete backend.answers["projects:list"];
    refresh();
    await press("Bring in 1 Task");
    expect(sent()).toMatchObject([{ projectId: "shed" }]);
  });

  it("says so when what is there could not load", async () => {
    show();
    await paste("Milk");
    backend.answers["taskImports:place"] = new Error("Server Error");
    refresh();
    await press("Bring in 1 Task");
    expect(main().getByRole("alert")).toHaveTextContent("What is there already could not load. Try again in a moment");
    delete backend.answers["taskImports:place"];
    await pick("Project", "The shed");
    backend.answers["projects:list"] = new Error("Server Error");
    refresh();
    await press("Bring in 1 Task");
    expect(main().getByRole("alert")).toHaveTextContent("The Projects could not load. Try again in a moment");
    expect(sent()).toEqual([]);
  });

  it("keeps the list when its Project is gone meanwhile, and asks for another", async () => {
    show();
    await paste("Milk");
    await pick("Project", "The shed");
    elsewhere("shed", null);
    expect(picked("Project")).toBe("One that is gone");
    await press("Bring in 1 Task");
    expect(main().getByRole("alert")).toHaveTextContent("You can no longer put them in that Project. Pick another one");
    expect(field().value).toBe("Milk");
    expect(sent()).toEqual([]);
  });
});

describe("bringing it in", () => {
  it("asks nobody when the Parent alone sees them, says what came, and starts anew", async () => {
    show();
    await paste("- Milk\n- Eggs\n- Bread");
    await press("Bring in 2 Tasks");
    expect(confirmed).not.toHaveBeenCalled();
    expect(sent()).toEqual([{ key: expect.stringMatching(/^[\w-]{12,}$/), from: 0, total: 2, titles: ["Milk", "Eggs"], again: false, shownTo: "owner" }]);
    expect(status()[0]).toBe("2 Tasks came in.");
    expect(main().getAllByRole("status")[0]).toHaveFocus();
    expect(field().value).toBe("");
    expect(asksToLeave()).toBe(false);
    expect(lists()).toEqual([expect.stringMatching(/2 Tasks · In no ProjectTake it back$/)]);
  });

  it("asks by name before others see them, and does nothing without a yes", async () => {
    show();
    await paste("Milk\nEggs");
    await pick("Who sees them", "Everyone");
    confirmed.mockReturnValueOnce(false);
    await press("Bring in 2 Tasks");
    expect(confirmed).toHaveBeenLastCalledWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see these 2 Tasks. Go on?");
    expect(sent()).toEqual([]);
    expect(field().value).toBe("Milk\nEggs");
    await press("Bring in 2 Tasks");
    expect(sent()).toMatchObject([{ shownTo: "everyone" }]);
    // The next one starts at the Parent alone again.
    expect(picked("Who sees them")).toBe("Only me");
  });

  it("asks the same for a Project, and sends whom it is shown to", async () => {
    show();
    await paste("Milk");
    await pick("Project", "The shed");
    await pick("Section", "Buy");
    await press("Bring in 1 Task");
    expect(confirmed).toHaveBeenCalledWith("Kim Marlowe, Theo Marlowe, and Mia Marlowe will see this Task. Go on?");
    expect(sent()).toMatchObject([{ projectId: "shed", sectionId: "buy", shownTo: "everyone" }]);
    expect(main().getByRole("link", { name: "The shed" })).toHaveAttribute("href", "/tasks/project/shed");
  });

  it("takes no section along into another Project", async () => {
    show();
    await paste("Milk");
    await pick("Project", "The shed");
    await pick("Section", "Buy");
    await pick("Project", "A present");
    await press("Bring in 1 Task");
    expect(sent()[0]).toMatchObject({ projectId: "present", shownTo: "owner" });
    expect(sent()[0]).not.toHaveProperty("sectionId");
  });

  it("says nothing more of the last one while the next one is on its way", async () => {
    show();
    await paste("Milk");
    await press("Bring in 1 Task");
    await paste("Eggs");
    hold();
    await press("Bring in 1 Task");
    expect(status()).toEqual(["0 of 1 line…"]);
  });

  it("sends parts of fifty, one after another, and says how far it is", async () => {
    show();
    await paste(many(120).join("\n"));
    const letGo = hold();
    await press("Bring in 120 Tasks");
    expect(sent()).toHaveLength(1);
    expect(main().getByRole("heading", { name: "Bringing it in" })).toHaveFocus();
    expect(status()).toContain("0 of 120 lines…");
    await letGo();
    expect(sent().map(({ from, total, titles }) => [from, total, titles.length])).toEqual([[0, 120, 50], [50, 120, 50], [100, 120, 20]]);
    expect(new Set(sent().map(({ key }) => key)).size).toBe(1);
    expect(titles().slice(-120)).toEqual(many(120));
    expect(status()[0]).toBe("120 Tasks came in.");
  });

  it("sends a list once for two taps", async () => {
    show();
    await paste("Milk");
    const letGo = hold();
    const there = button("Bring in 1 Task");
    await act(async () => {
      fireEvent.click(there);
      fireEvent.click(there);
    });
    await letGo();
    expect(sent()).toHaveLength(1);
  });

  it("stops where it failed, and goes on from there with the same key", async () => {
    show();
    await paste(many(120).join("\n"));
    backend.failure = new ConvexError("Who sees that Project changed since; look at it again");
    backend.failsAfter = 1;
    await press("Bring in 120 Tasks");
    expect(main().getByRole("alert")).toHaveTextContent("Who sees that Project changed since; look at it again");
    expect(status()).toContain("50 of 120 lines read. 50 Tasks came in.");
    expect(main().getByRole("heading", { name: "It stopped" })).toHaveFocus();
    expect(asksToLeave()).toBe(true);
    backend.failure = null;
    await press("Go on with the last 70 lines");
    expect(sent().map(({ from }) => from)).toEqual([0, 50, 50, 100]);
    expect(new Set(sent().map(({ key }) => key)).size).toBe(1);
    expect(titles().slice(-120)).toEqual(many(120));
    expect(status()[0]).toBe("120 Tasks came in.");
  });

  it("brings each line in once when an answer was lost on the way", async () => {
    show();
    await paste(many(3).join("\n"));
    backend.losesAnswer = true;
    await press("Bring in 3 Tasks");
    expect(titles().slice(-3)).toEqual(many(3));
    expect(status()).toContain("0 of 3 lines read. No Task came in.");
    backend.losesAnswer = false;
    await press("Go on with the last 3 lines");
    expect(backend.tasks).toHaveLength(6);
    expect(status()[0]).toBe("3 Tasks came in.");
  });

  it("stops half way: what came in is there, and the rest of the list still in the field", async () => {
    show();
    await paste(many(70).join("\n"));
    backend.failure = new Error("offline");
    backend.failsAfter = 1;
    await press("Bring in 70 Tasks");
    backend.failure = null;
    expect(status()).toContain("50 of 70 lines read. 50 Tasks came in.");
    expect(main().getByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    // The row of this one says nothing while it can go on.
    noButton(/^Take it back/);
    expect(lists()).toEqual([expect.stringMatching(/50 Tasks · In no Project$/)]);
    await press("Stop here");
    expect(status()[0]).toBe("50 Tasks came in. Your list is still here.");
    expect(main().getAllByRole("status")[0]).toHaveFocus();
    expect(status()).toContain("20 Tasks in no Project");
    expect(lists()).toEqual([expect.stringContaining("Only 50 of 70 lines came in. Bring in the same list again for the rest. A line whose Task is done or was changed by then comes in once more.")]);
    await press("Bring in 20 Tasks");
    expect(titles().slice(-70)).toEqual(many(70));
  });

  it("says so when the start of the list is not known any more, and brings in the rest as a new one", async () => {
    show();
    await paste(many(70).join("\n"));
    backend.failure = new Error("offline");
    backend.failsAfter = 1;
    await press("Bring in 70 Tasks");
    backend.failure = null;
    // Many others came in from another device.
    backend.imports = [];
    await press("Go on with the last 20 lines");
    expect(main().getByRole("alert")).toHaveTextContent("What came in of this list so far is not known any more. Stop here and bring in the rest anew");
    await press("Stop here");
    await press("Bring in 20 Tasks");
    expect(titles().slice(-70)).toEqual(many(70));
    expect(lists()).toEqual([expect.stringMatching(/20 Tasks · In no ProjectTake it back$/)]);
  });

  it("does not bring in again what came before it stopped, also when lines may say the same", async () => {
    show();
    await paste(["Bread", ...many(69)].join("\n"));
    await tick(/^Bring in what says the same/);
    backend.failure = new Error("offline");
    backend.failsAfter = 1;
    await press("Bring in 70 Tasks");
    await press("Stop here");
    expect(status()).toContain("20 Tasks in no Project");
    // Taken back as far as it came, there is no rest to speak of.
    backend.failure = null;
    await press(/^Take it back/);
    expect(lists()).toEqual([expect.stringMatching(/50 Tasks, 50 taken back · In no Project$/)]);
  });

  it("says what was there by the time that it came in, and what found no room", async () => {
    backend.tasks = many(497).map((title) => task(title, `There ${title}`));
    show();
    await paste("Milk\nEggs\nSalt");
    // Another tab was faster, and this one did not hear of it yet.
    backend.tasks = [...backend.tasks, task("milk", "Milk"), task("tape", "Tape")];
    await press("Bring in 3 Tasks");
    expect(status()[0]).toBe("1 Task came in. 1 line said the same as a Task that was there already. For the last 1 line there was no room. Your list is still here.");
    expect(titles().slice(-3)).toEqual(["Milk", "Tape", "Eggs"]);
    // What found none is still in the field, and nothing comes in twice.
    expect(field().value).toBe("Milk\nEggs\nSalt");
    expect(comes()).toEqual([]);
    expect(leftOut().at(-1)).toContain("line 3 “Salt”");
  });

  it("keeps the list when the preview had no room for all of it, and says so after", async () => {
    backend.tasks = many(498).map((title) => task(title, `There ${title}`));
    show();
    await paste("Milk\nMilk\nEggs\nSalt\nRice");
    await tick(/^Bring in what says the same/);
    await press("Bring in 2 Tasks");
    expect(titles().slice(-2)).toEqual(["Milk", "Milk"]);
    expect(status()[0]).toBe("2 Tasks came in. For the last 3 lines there was no room. Your list is still here.");
    expect(field().value).toBe("Milk\nMilk\nEggs\nSalt\nRice");
    expect(asksToLeave()).toBe(true);
    // Once there is room, only those come.
    backend.tasks = backend.tasks.slice(10);
    refresh();
    expect(comes()).toEqual(["Eggs", "Salt", "Rice"]);
  });

  it("goes on while the Parent looks at another page, and is there when they come back", async () => {
    const router = show();
    await paste(many(60).join("\n"));
    const letGo = hold();
    await press("Bring in 60 Tasks");
    await act(async () => void router.navigate("/tasks"));
    expect(asksToLeave()).toBe(true);
    await letGo();
    expect(sent()).toHaveLength(2);
    await act(async () => void router.navigate("/tasks/import"));
    expect(status()[0]).toBe("60 Tasks came in.");
    await act(async () => void router.navigate("/tasks"));
    await act(async () => void router.navigate("/tasks/import"));
    expect(main().queryByText("60 Tasks came in.")).toBeNull();
  });

  it("says that it waits when there is no connection", async () => {
    show();
    await paste("Milk");
    hold();
    await press("Bring in 1 Task");
    backend.connection = { isWebSocketConnected: false, connectionRetries: 3 };
    refresh();
    expect(status()).toContain("No connection. The rest comes in as soon as there is one: keep this page open.");
  });

  it("sends no more once the Parent signed out", async () => {
    show();
    await paste(many(60).join("\n"));
    const letGo = hold();
    await press("Bring in 60 Tasks");
    backend.signedIn = false;
    refresh();
    await letGo();
    expect(sent()).toHaveLength(1);
  });
});

describe("what is pasted", () => {
  it("is still there after a look at another page, and the browser asks before it is lost", async () => {
    const router = show();
    expect(asksToLeave()).toBe(false);
    await paste("Milk");
    await pick("Project", "The shed");
    expect(asksToLeave()).toBe(true);
    await act(async () => void router.navigate("/tasks"));
    await act(async () => void router.navigate("/tasks/import"));
    expect(field().value).toBe("Milk");
    expect(picked("Project")).toBe("The shed");
    // Nowhere else on the device.
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("Milk");
    expect(document.title).not.toContain("Milk");
  });

  it("is asked about before a sign-out", async () => {
    show("/tasks/import");
    await paste("Milk");
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: /sign out/i })[0]));
    expect(document.body).toHaveTextContent("What you wrote about a list of Tasks is not saved.");
    expect(signOut).not.toHaveBeenCalled();
  });

  it("goes no further once they sign out all the same", async () => {
    show();
    await paste(many(60).join("\n"));
    const letGo = hold();
    await press("Bring in 60 Tasks");
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: /sign out/i })[0]));
    await press("Sign out and lose it");
    await letGo();
    expect(signOut).toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
  });
});

describe("taking a list back", () => {
  const bringIn = async (text = "Milk\nEggs\nSalt") => {
    const router = show();
    await paste(text);
    await press(/^Bring in \d/);
    return router;
  };

  it("says so until the Parent goes to another page", async () => {
    const router = await bringIn();
    await press(/^Take it back/);
    await act(async () => void router.navigate("/tasks"));
    await act(async () => void router.navigate("/tasks/import"));
    expect(main().queryByRole("status")).toBeNull();
  });

  it("says how many go, deletes them, and says so", async () => {
    await bringIn();
    await press(/^Take it back/);
    expect(confirmed).toHaveBeenLastCalledWith("Delete 3 Tasks that came in with this list?");
    expect(titles()).toEqual(["Bread", "Rake", "Kim's own"]);
    expect(status()[0]).toBe("3 Tasks were taken back.");
    expect(lists()).toEqual([expect.stringMatching(/3 Tasks, 3 taken back · In no Project$/)]);
    noButton(/^Take it back/);
  });

  it("does nothing without a yes", async () => {
    await bringIn();
    confirmed.mockReturnValueOnce(false);
    await press(/^Take it back/);
    expect(titles()).toHaveLength(6);
    expect(button(/^Take it back/)).toHaveAttribute("aria-disabled", "false");
  });

  it("says how many stay, and why, before and after", async () => {
    await bringIn();
    backend.tasks = backend.tasks.map((t) => (t.title === "Eggs" ? { ...t, version: 2 } : t));
    await press(/^Take it back/);
    expect(confirmed).toHaveBeenLastCalledWith("Delete 2 Tasks that came in with this list? 1 stays, because somebody ticked, changed or moved them since, or asked a Parent to.");
    expect(status()[0]).toBe("2 Tasks were taken back. 1 stays.");
    expect(titles()).toEqual(["Bread", "Rake", "Kim's own", "Eggs"]);
    // Then there is nothing left to take back.
    await press(/^Take it back/);
    expect(confirmed).toHaveBeenCalledTimes(1);
    expect(status()[0]).toBe("None of these Tasks goes. 1 Task stays, because somebody ticked, changed or moved them since, or asked a Parent to.");
    backend.tasks = [];
    await press(/^Take it back/);
    expect(status()[0]).toBe("None of these Tasks is there any more.");
  });

  it("says so when they changed while it asked", async () => {
    await bringIn();
    confirmed.mockImplementationOnce(() => {
      backend.tasks = backend.tasks.map((t) => (t.title === "Eggs" ? { ...t, version: 2 } : t));
      return true;
    });
    await press(/^Take it back/);
    expect(status()[0]).toBe("Some of these Tasks changed since; look at them again");
    expect(titles()).toHaveLength(6);
    await press(/^Take it back/);
    expect(titles()).toHaveLength(4);
  });

  it("says so when one that was to stay went while it asked", async () => {
    await bringIn();
    backend.tasks = backend.tasks.map((t) => (t.title === "Eggs" ? { ...t, version: 2 } : t));
    confirmed.mockImplementationOnce(() => {
      backend.tasks = backend.tasks.filter((t) => t.title !== "Eggs");
      return true;
    });
    await press(/^Take it back/);
    expect(status()[0]).toBe("Some of these Tasks changed since; look at them again");
    expect(titles()).toHaveLength(5);
    await press(/^Take it back/);
    expect(status()[0]).toBe("2 Tasks were taken back.");
  });

  it("asks once for two taps", async () => {
    await bringIn();
    const letGo = hold();
    await press(/^Take it back/);
    await press(/^Take it back/);
    expect(button(/^Take it back/)).toHaveTextContent("One moment…");
    await letGo();
    expect(confirmed).toHaveBeenCalledTimes(1);
  });

  it("is for the lists of this Parent alone", async () => {
    await bringIn();
    cleanup();
    show("/tasks/import", kim);
    expect(lists()).toEqual([]);
  });
});
