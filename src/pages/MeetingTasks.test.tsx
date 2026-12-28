// The Action Items of a Family Meeting on its pages: a line that becomes a Task in two or
// three presses, what the Meeting says of it, and what the next one begins with. All
// Members and all that is said here is made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { END, IMPROVE, LOOK_BACK } from "../../convex/lib/familyMeetingRules";
import { dayOf } from "../../convex/lib/repeat";
import { LATE_MS } from "./shoppingChanges";
import type { StoredAction, StoredLine, StoredMeeting } from "../test/heldMeeting";
import { leftBehind } from "../test/leftBehind";
import { agenda, holdLine, refresh, set, startAgenda, stored } from "../test/meetingBackend";
import { dana, kim, mia, theo } from "../test/taskBackend";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/meetingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));

// Sunday, January 10, at 5:30 in the afternoon in Chicago.
const NOW = Date.UTC(2027, 0, 10, 23, 30);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const TODAY = dayOf(NOW, "America/Chicago");
const DAYS = { weekday: 0, minutes: 17 * 60, timeZone: "America/Chicago", leftOut: [], version: 1 };

const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const press = (name: string | RegExp, inside?: HTMLElement) => act(async () => void fireEvent.click(button(name, inside)));
const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const type = (value: string, name = "Write it down") => fireEvent.change(field(name), { target: { value } });
const form = () => screen.getByRole("form", { name: "Make a Task" });
const hasForm = () => screen.queryByRole("form", { name: "Make a Task" }) !== null;
const picked = (group: string) => within(screen.getByRole("group", { name: group })).getAllByRole("button", { pressed: true }).map((one) => one.textContent);
const choices = (group: string) => within(screen.getByRole("group", { name: group })).getAllByRole("button").map((one) => one.textContent);
const at = () => document.querySelector(".meeting-item")?.textContent;
const list = (name: string) => screen.queryAllByRole("list", { name }).flatMap((ul) => [...ul.children].map((li) => li.textContent));
const row = (said: string) => screen.getByText(said).closest("li")!;
const calls = (name: string) => agenda.calls.filter(([called]) => called === `familyMeeting:${name}`).map(([, args]) => args);
const alerts = () => screen.queryAllByRole("alert").map((alert) => alert.textContent);
const text = () => document.querySelector("main")!.textContent!;
const later = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

function show(viewer = theo, path = "/meetings/now") {
  agenda.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

const ITEMS = [stored("b", "Who feeds the cat", { addedBy: "theo" }), stored("c", "The trip in June", { addedBy: "dana" })];
const meeting = (over: Partial<StoredMeeting> = {}): StoredMeeting => ({ id: "m2", startedAt: NOW - 24 * MINUTE, lastChangeAt: NOW - MINUTE, leaderId: "theo", current: "b", step: 2, ...over });
const over = (over_: Partial<StoredMeeting> = {}): StoredMeeting => meeting({ id: "m1", startedAt: NOW - 7 * DAY, lastChangeAt: NOW - 7 * DAY, endedAt: NOW - 7 * DAY, leaderId: undefined, current: END, ...over_ });
const line = (key: string, said: string, over_: Partial<StoredLine> = {}): StoredLine => ({ meeting: "m2", place: "b", key, kind: "minute", text: said, addedBy: "mia", version: 1, ...over_ });
const action = (id: string, title: string, over_: Partial<StoredAction> = {}): StoredAction => ({ id, meeting: "m1", line: `line-${id}`, title, ownerId: "dana", ...over_ });
const LINES = [line("line-one", "Buy cat food"), line("line-two", "Theo starts", { kind: "decision", addedBy: "theo" })];

let logged: ReturnType<typeof vi.spyOn>;
let confirm: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  signOut.mockReset();
  startAgenda(ITEMS, { meetings: [meeting()], lines: LINES, days: DAYS as never });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a line that becomes a Task", () => {
  it("is one in three presses: for somebody, by the next Meeting", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    await press("Kim");
    await press("Add the Task");
    expect(calls("makeTask")).toEqual([{ meeting: "m2", line: "line-one", title: "Buy cat food", assigneeId: "kim", dueDay: TODAY + 7 }]);
    expect(hasForm()).toBe(false);
    expect(row("Buy cat food").textContent).toBe("Buy cat foodTask for Kim Marlowe, by Sun, Jan 17");
    expect(text()).toContain("It is a Task for Kim Marlowe, by Sun, Jan 17.");
    expect(document.activeElement).toBe(screen.getByText(/^It is a Task for/));
  });

  it("is for Anyone in two, and the form says all of it first, with names and no “me”", async () => {
    show(theo);
    await press("Make a Task", row("Buy cat food"));
    expect(document.activeElement).toBe(form());
    expect(choices("Who does it?")).toEqual(["Anyone", "Dana", "Kim", "Theo", "Mia"]);
    expect(picked("Who does it?")).toEqual(["Anyone"]);
    expect(choices("By when?")).toEqual(["The next Meeting", "Tomorrow", "No day", "Another day"]);
    expect(picked("By when?")).toEqual(["The next Meeting"]);
    expect(form().textContent).toContain("By Sunday, January 17");
    expect(form().textContent).toContain("Everyone sees the Task. It says that Theo added it, and nothing of who wrote the line.");
    await press("Add the Task");
    expect(calls("makeTask")).toEqual([{ meeting: "m2", line: "line-one", title: "Buy cat food", dueDay: TODAY + 7 }]);
    expect(text()).toContain("It is a Task for Anyone, by Sun, Jan 17.");
  });

  it("keeps what is written and chosen while the names of the Family do not load, and adds nothing then", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    await press("Kim");
    await press("Tomorrow");
    type("Buy food for Kim's cat", "What is to do?");
    const named = "There is a name in it.";
    expect(form().textContent).toContain(named);
    for (const answer of [new Error("Server Error"), "loading"]) {
      agenda.answers["members:list"] = answer;
      refresh();
      expect(field("What is to do?").value).toBe("Buy food for Kim's cat");
      expect(picked("By when?")).toEqual(["Tomorrow"]);
      const isLost = answer !== "loading";
      expect(alerts()).toEqual(isLost ? ["The names of the Family could not load. No Task can be added without them. What you wrote is still here. Try again in a moment."] : []);
      expect(button(isLost ? "Add the Task" : "Loading…", form())).toHaveAttribute("aria-disabled", "true");
      await act(async () => void fireEvent.submit(form()));
      expect(calls("makeTask")).toEqual([]);
    }
    delete agenda.answers["members:list"];
    refresh();
    expect(picked("Who does it?")).toEqual(["Kim"]);
    expect(form().textContent).toContain(named);
    expect(alerts()).toEqual([]);
    await press("Add the Task");
    expect(calls("makeTask")).toEqual([{ meeting: "m2", line: "line-one", title: "Buy food for Kim's cat", assigneeId: "kim", dueDay: TODAY + 1 }]);
  });

  it("asks a Parent for a Child's Task for somebody else, and says so without the names too", async () => {
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    await press("Kim");
    const said = "A Parent looks at it first.";
    expect(form().textContent).toContain(said);
    agenda.answers["members:list"] = new Error("Server Error");
    refresh();
    expect(form().textContent).toContain(said);
  });

  it("has another day, or none, and other words, with Enter", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    await press("Another day");
    await press("Add the Task");
    expect(alerts()).toEqual(["Say by which day"]);
    fireEvent.change(screen.getByLabelText("By which day"), { target: { value: "2027-01-15" } });
    expect(alerts()).toEqual([]);
    expect(form().textContent).toContain("By Friday, January 15");
    type("Buy two bags of cat food", "What is to do?");
    await act(async () => void fireEvent.keyDown(field("What is to do?"), { key: "Enter", isComposing: true }));
    expect(calls("makeTask")).toEqual([]);
    await act(async () => void fireEvent.keyDown(field("What is to do?"), { key: "Enter" }));
    await press("Make a Task", row("Theo starts"));
    await press("No day");
    await press("Add the Task");
    expect(calls("makeTask")).toEqual([
      { meeting: "m2", line: "line-one", title: "Buy two bags of cat food", dueDay: dayOf(Date.UTC(2027, 0, 15, 12), "UTC") },
      { meeting: "m2", line: "line-two", title: "Theo starts" },
    ]);
  });

  it("is by a week from now while no day of the Meeting is set, and by tomorrow with a press", async () => {
    set({ days: undefined });
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    expect(picked("By when?")).toEqual(["In a week"]);
    expect(form().textContent).toContain("By Sunday, January 17");
    await press("Tomorrow");
    await press("Add the Task");
    expect(calls("makeTask")).toMatchObject([{ dueDay: TODAY + 1 }]);
    expect(row("Buy cat food").textContent).toContain("Task for Anyone, by tomorrow");
  });

  it("is written down and made in one go from the field", async () => {
    show(mia);
    type("Call the dentist");
    await press("Add it as a Task");
    expect(calls("addLine")).toMatchObject([{ place: "b", kind: "minute", text: "Call the dentist" }]);
    expect(field("What is to do?").value).toBe("Call the dentist");
    expect(field("Write it down").value).toBe("");
    await press("Mia");
    await press("Add the Task");
    const [{ key }] = calls("addLine") as { key: string }[];
    expect(calls("makeTask")).toEqual([{ meeting: "m2", line: key, title: "Call the dentist", assigneeId: "mia", dueDay: TODAY + 7 }]);
  });

  it("keeps the form, and the focus in it, when the line of it arrives", async () => {
    show(mia);
    const answer = holdLine();
    type("Call the dentist");
    await press("Add it as a Task");
    const was = field("What is to do?");
    was.focus();
    await answer();
    expect(field("What is to do?")).toBe(was);
    expect(document.activeElement).toBe(was);
  });

  it("says what is wrong with the line in the field, and opens nothing", async () => {
    show(mia);
    await press("Add it as a Task");
    expect(alerts()).toEqual(["Write something first"]);
    expect(hasForm()).toBe(false);
  });

  it("of a Child for somebody else is asked of a Parent, and the button says so before", async () => {
    show(theo);
    await press("Make a Task", row("Buy cat food"));
    await press("Theo");
    expect(has("Add the Task")).toBe(true);
    await press("Mia");
    expect(has("Add the Task")).toBe(false);
    expect(form().textContent).toContain("A Parent looks at it first. Then everyone sees the Task.");
    await press("Ask for the Task");
    expect(text()).toContain("A Parent is asked: it waits under Proposals. After a yes it is a Task for Mia Marlowe, by Sun, Jan 17.");
    expect(row("Buy cat food").textContent).toBe("Buy cat foodA Task waits for a Parent, under Proposals");
    // As in Tasks, there is no way back but a Parent's no.
    expect(has("Take it back")).toBe(false);
  });

  it("is asked for by whoever is at Suggest in Tasks, and not offered at See or Off", async () => {
    set({ tasksLevel: "suggest" });
    show(theo);
    await press("Make a Task", row("Buy cat food"));
    expect(has("Ask for the Task")).toBe(true);
    await press("Cancel");
    for (const tasksLevel of ["see", "off"] as const) {
      set({ tasksLevel });
      expect([tasksLevel, screen.queryAllByRole("button", { name: /Make a Task|Add it as a Task/ })]).toEqual([tasksLevel, []]);
    }
  });

  it("is offered on every line alike, whoever wrote it, and not to whoever only follows", () => {
    for (const viewer of [dana, kim, theo, mia]) {
      show(viewer);
      expect(screen.getAllByRole("button", { name: "Make a Task" })).toHaveLength(2);
      cleanup();
    }
    set({ level: "suggest" });
    show(mia);
    expect(has("Make a Task")).toBe(false);
  });

  it("is one Task when somebody else makes it one meanwhile, and nothing is sent then", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    await press("Kim");
    set({ actions: [action("t1", "Buy cat food", { meeting: "m2", line: "line-one", assigneeId: "mia" })] });
    expect(alerts()).toEqual(["Somebody made a Task of this line meanwhile, so there is one."]);
    expect(has("Add the Task")).toBe(false);
    // It does not wait for the names then: none can be added with them either.
    agenda.answers["members:list"] = new Error("Server Error");
    refresh();
    expect(alerts()).toEqual(["The names of the Family could not load.", "Somebody made a Task of this line meanwhile, so there is one."]);
    await press("Cancel");
    expect(row("Buy cat food").textContent).toBe("Buy cat foodTask for Mia Marlowe");
  });

  it("says that there is one when both pressed at once", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    const answer = holdLine();
    await press("Add the Task");
    agenda.actions = [action("t1", "Buy cat food", { meeting: "m2", line: "line-one" })];
    await answer();
    expect(text()).toContain("Somebody made a Task of this line a moment before, so there is one.");
    expect(has("Take it back")).toBe(false);
    expect(agenda.actions).toHaveLength(1);
  });

  it("keeps what is typed when the server refuses, and says why", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    await press("Mia");
    set({ failure: new ConvexError("Mia does not use Tasks: their Access is Off. Give it to someone else") });
    await press("Add the Task");
    expect(alerts()).toEqual(["Mia does not use Tasks: their Access is Off. Give it to someone else"]);
    expect(picked("Who does it?")).toEqual(["Mia"]);
    await press("Anyone");
    expect(alerts()).toEqual([]);
    await press("Add the Task");
    expect(agenda.actions).toHaveLength(1);
  });

  it("logs a fault without a word of it", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    set({ failure: new Error("Server Error: Buy cat food") });
    await press("Add the Task");
    expect(alerts()).toHaveLength(1);
    expect(logged.mock.calls.flat().map(String).join()).not.toMatch(/cat food/);
  });

  it("says that a title is too long, and that one is needed", async () => {
    set({ lines: [line("line-one", "x".repeat(300))] });
    show(dana);
    await press("Make a Task");
    expect(form().textContent).toContain("A Task has at most 250 characters. Say it shorter.");
    type(" ", "What is to do?");
    await press("Add the Task");
    expect(alerts()).toEqual(["Write what is to do"]);
    expect(calls("makeTask")).toEqual([]);
  });

  it("waits for the names before anything can be pressed", async () => {
    set({ answers: { "members:list": "loading" } });
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    await press("Loading…", form());
    expect(calls("makeTask")).toEqual([]);
    set({ answers: {} });
    expect(has("Add the Task")).toBe(true);
  });

  // The next Meeting shows how it stands, and what somebody wrote into it stands there too.
  it("says so when a name is in its words, which the next Meeting reads out", async () => {
    show(mia);
    const HINT = "There is a name in it. The next Meeting shows these words and whether it is done, so say who does it above, and not here.";
    await press("Make a Task", row("Theo starts"));
    expect(form().textContent).toContain(HINT);
    for (const [words, isNamed] of [["Start", false], ["theo's turn", true], ["Theology homework", false], ["Ask Dana, please", true], ["Theo Marlowe", true], ["Marlowe", false]] as const) {
      type(words, "What is to do?");
      expect([words, form().textContent!.includes(HINT)]).toEqual([words, isNamed]);
    }
    type("Ask Dana, please", "What is to do?");
    await press("Add the Task");
    expect(calls("makeTask")).toMatchObject([{ title: "Ask Dana, please" }]);
  });

  it("says so of a first name of two parts too, and only when both are there", async () => {
    set({ answers: { "members:list": [dana, { ...mia, name: "Anna-Lena Marlowe" }] } });
    show(dana);
    await press("Make a Task", row("Theo starts"));
    for (const [words, isNamed] of [["Ask Anna-Lena", true], ["anna lena's turn", true], ["Ask Anna", false], ["Lena, then Anna", false], ["Hanna-Lena", false]] as const) {
      type(words, "What is to do?");
      expect([words, form().textContent!.includes("There is a name in it.")]).toEqual([words, isNamed]);
    }
  });

  it("is for nobody else when whoever was chosen is not in the Family any more", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    await press("Mia");
    set({ answers: { "members:list": [dana, kim, theo] } });
    await press("Add the Task");
    expect(calls("makeTask")).toEqual([]);
    expect(alerts()).toEqual(["Whoever you chose is not in the Family any more. Say again who does it"]);
    expect(picked("By when?")).toEqual(["The next Meeting"]);
    await press("Anyone");
    await press("Add the Task");
    expect(calls("makeTask")).toMatchObject([{ title: "Buy cat food" }]);
  });

  it("gives the focus back to its button after Cancel", async () => {
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    await press("Cancel");
    expect(document.activeElement).toBe(button("Make a Task", row("Buy cat food")));
  });

  it("names two Members with one first name in full", async () => {
    set({ answers: { "members:list": [dana, mia, { ...theo, _id: "mia2", name: "Mia Rose Marlowe" }] } });
    show(dana);
    await press("Make a Task", row("Buy cat food"));
    expect(choices("Who does it?")).toEqual(["Anyone", "Dana", "Mia Marlowe", "Mia Rose Marlowe"]);
  });
});

describe("while others go on", () => {
  it("the phone stays with the form, and a leader is told before leaving it behind", async () => {
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    expect(at()).toBe("Who feeds the cat");
    expect(text()).toContain("The Meeting went on. This stays here until you are done.");
    await press("Add the Task");
    expect(at()).toBe("The trip in June");
    cleanup();
    set({ meetings: [meeting({ current: "b", step: 4 })], actions: [] });
    show(theo);
    await press("Make a Task", row("Buy cat food"));
    await press("Mia");
    await press("We talked about it");
    expect(calls("goOn")).toEqual([]);
    expect(alerts()).toEqual(["You typed something and did not add it yet. Add it, or clear it, first."]);
    await press("Anyone");
    await press("We talked about it");
    expect(hasForm()).toBe(false);
    expect(at()).toBe("The trip in June");
  });

  it("nobody leaves one that is on its way, whose answer would be lost", async () => {
    show(theo);
    await press("Make a Task", row("Buy cat food"));
    const answer = holdLine();
    await press("Add the Task");
    await press("We talked about it");
    expect(alerts()).toEqual(["Something you wrote is still on its way. Wait a moment."]);
    await press("Saving…", form());
    fireEvent.submit(form());
    await press("The trip in June");
    expect(alerts()).toEqual(["Something you wrote is still on its way. Wait a moment."]);
    expect(screen.getByRole("alert").closest(".col")).toContainElement(screen.getByRole("list", { name: "The agenda" }));
    expect(hasForm()).toBe(true);
    await answer();
    expect(calls("makeTask")).toHaveLength(1);
    expect(calls("goOn")).toEqual([]);
    expect(agenda.actions).toHaveLength(1);
  });

  it("whoever follows cannot let go of one that is on its way", async () => {
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    const answer = holdLine();
    await press("Add the Task");
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    await press("Saving…", screen.getByText(/The Meeting went on/).closest<HTMLElement>(".card")!);
    expect(hasForm()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    await answer();
    expect(at()).toBe("The trip in June");
  });

  it("one form is open at a time, and none is lost without a word", async () => {
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    await press("Kim");
    await press("Make a Task", row("Theo starts"));
    expect(alerts()).toEqual(["Save or cancel what you are writing first."]);
    type("One more");
    await press("Add it as a Task");
    expect(alerts()).toEqual(["Save or cancel what you are writing first."]);
    expect(field("Write it down").value).toBe("One more");
    expect(picked("Who does it?")).toEqual(["Kim"]);
    await press("Anyone");
    await press("Make a Task", row("Theo starts"));
    expect(field("What is to do?").value).toBe("Theo starts");
    await press("Cancel");
    await press("Change a line");
    expect(has("Make a Task")).toBe(false);
    await press("Change", row("Buy cat food"));
    type("Buy dog food", "The line");
    await press("Make a Task", row("Theo starts"));
    expect(alerts()).toEqual(["Save or cancel what you are writing first."]);
    expect(field("The line").value).toBe("Buy dog food");
  });

  it("its form is there also while somebody picks a line to change, or may write no more", async () => {
    show(mia);
    await press("Change a line");
    type("Call the dentist");
    await press("Add it as a Task");
    expect(field("What is to do?").value).toBe("Call the dentist");
    await press("Mia");
    set({ level: "suggest" });
    expect(picked("Who does it?")).toEqual(["Mia"]);
  });

  it("stays, and says so, when the line is deleted or the words are kept nowhere", async () => {
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    await press("Kim");
    set({ lines: LINES.slice(1) });
    expect(alerts()).toEqual(["This line cannot become a Task here any more. You can still add the Task under Tasks."]);
    expect(field("What is to do?").value).toBe("Buy cat food");
    expect(has("Add the Task")).toBe(false);
    await press("Cancel");
    expect(hasForm()).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("can still be added when the Meeting ends meanwhile", async () => {
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    await press("Mia");
    set({ meetings: [meeting({ endedAt: NOW, leaderId: undefined })] });
    expect(text()).toContain("The Meeting is over, and this is not a Task yet.");
    await press("Add the Task");
    expect(agenda.actions).toMatchObject([{ line: "line-one", assigneeId: "mia" }]);
    expect(text()).toContain("It is a Task for Mia Marlowe, by Sun, Jan 17.");
    expect(has("Take it back")).toBe(true);
  });

  it("says what is wrong with it also when the Meeting ended meanwhile, and nothing was typed", async () => {
    const router = show(mia);
    await press("Make a Task", row("Buy cat food"));
    const answer = holdLine();
    await press("Add the Task");
    set({ meetings: [meeting({ endedAt: NOW, leaderId: undefined })], failure: new ConvexError("At most 50 Tasks") });
    await answer();
    expect(alerts()).toEqual(["At most 50 Tasks"]);
    expect(field("What is to do?").value).toBe("Buy cat food");
    // A look at another page does not take it away.
    await act(async () => void (await router.navigate("/more")));
    await act(async () => void (await router.navigate("/meetings/now")));
    expect(alerts()).toEqual(["At most 50 Tasks"]);
    await press("Cancel");
    expect(hasForm()).toBe(false);
  });

  it("stays at the end when the Access changes, as it does under what it is about", async () => {
    set({ meetings: [meeting({ current: END })] });
    show(mia);
    await press("Make a Task");
    await press("Kim");
    set({ level: "suggest" });
    expect(picked("Who does it?")).toEqual(["Kim"]);
    await press("Cancel");
    expect(has("Make a Task")).toBe(false);
  });

  it("the browser asks before it closes on a Task that is on its way or was refused, also when nothing was typed", async () => {
    const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    expect(leaves()).toBe(true);
    const answer = holdLine();
    await press("Add the Task");
    expect(leaves()).toBe(false);
    set({ failure: new ConvexError("At most 50 Tasks") });
    await answer();
    expect(alerts()).toEqual(["At most 50 Tasks"]);
    expect(leaves()).toBe(false);
    set({ failure: null });
    await press("Add the Task");
    expect(leaves()).toBe(true);
  });

  it("is not lost without a word when the Meeting is no more", async () => {
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    await press("Mia");
    set({ meetings: [], lines: [] });
    expect(alerts()).toEqual(["This line cannot become a Task here any more. You can still add the Task under Tasks."]);
    await press("Cancel");
    expect(text()).not.toContain("not a Task yet");
  });

  it("a change of a line that the end cut off is still there to read", async () => {
    show(mia);
    await press("Change a line");
    await press("Change", row("Buy cat food"));
    type("Buy dog food", "The line");
    set({ meetings: [meeting({ endedAt: NOW, leaderId: undefined })] });
    expect(list("Not added yet")).toEqual([expect.stringContaining("Buy dog food")]);
    await press("Let go of it");
    expect(text()).not.toContain("Buy dog food");
  });

  it("says that it is not sent once the answer takes long", async () => {
    show(mia);
    await press("Make a Task", row("Buy cat food"));
    holdLine();
    await press("Add the Task");
    expect(form().textContent).toContain("Saving…");
    await later(LATE_MS);
    expect(form().textContent).toContain("Not sent yet");
  });
});

describe("the way back", () => {
  const make = async (viewer = theo) => {
    const router = show(viewer);
    await press("Make a Task", row("Buy cat food"));
    await press("Add the Task");
    return router;
  };

  it("takes back what was just made, and the line can become one again", async () => {
    await make();
    const [{ id }] = agenda.actions;
    const answer = holdLine();
    await press("Take it back");
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    await answer();
    expect(calls("takeBackTask")).toEqual([{ meeting: "m2", task: id }]);
    expect(agenda.actions).toEqual([]);
    expect(document.activeElement).toBe(screen.getByText("The Task is taken back."));
    expect(has("Take it back")).toBe(false);
    expect(button("Make a Task", row("Buy cat food"))).toBeInTheDocument();
  });

  it("says why it is not taken back", async () => {
    await make();
    agenda.actions = agenda.actions.map((one) => ({ ...one, isTouched: true }));
    await press("Take it back");
    expect(alerts()).toEqual(["Somebody did something with this Task since, so it stays. You find it under Tasks"]);
    expect(agenda.actions).toHaveLength(1);
  });

  it("is gone with the next thing that somebody does, and when the Meeting goes on: the next one at the phone may be another Member", async () => {
    await make(mia);
    type("Something");
    await press("Add it");
    expect(has("Take it back")).toBe(false);
    cleanup();
    set({ actions: [] });
    await make(mia);
    await press("Make a Task", row("Theo starts"));
    expect(text()).not.toMatch(/It is a Task|Take it back/);
    cleanup();
    set({ actions: [] });
    const router = await make(mia);
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    set({ meetings: [meeting({ current: "b", step: 4 })] });
    expect(text()).not.toMatch(/It is a Task|Take it back/);
    set({ actions: [] });
    await press("Make a Task", row("Buy cat food"));
    await press("Add the Task");
    await act(async () => void (await router.navigate("/more")));
    await act(async () => void (await router.navigate("/meetings/now")));
    expect(text()).not.toMatch(/It is a Task|Take it back/);
  });
});

describe("what the Meeting says of its Tasks", () => {
  const MADE = [
    action("t1", "Buy cat food", { meeting: "m2", line: "line-one", assigneeId: "mia", dueDay: TODAY - 1 }),
    action("t2", "Ask Grandma", { meeting: "m2", line: "line-gone", dueDay: TODAY + 1 }),
    action("t3", "For Kim", { meeting: "m2", line: "line-two", isAsked: true }),
    action("t4", "A secret", { meeting: "m2", line: "line-four", shownTo: "owner" }),
  ];

  it("is at the end, for whom and by when, and never how one stands", async () => {
    set({ meetings: [meeting({ current: END })], actions: MADE });
    for (const viewer of [dana, kim, theo, mia]) {
      show(viewer);
      expect(list("Who does what")).toEqual(["Buy cat foodMia Marlowe, by yesterday", "Ask GrandmaAnyone, by tomorrow"]);
      expect(text()).toContain("One more Task waits for a Parent, under Proposals.");
      expect(text()).not.toMatch(/secret|late\b|open|done/i);
      cleanup();
    }
  });

  it("is a link to each Task", () => {
    set({ meetings: [meeting({ current: END })], actions: MADE });
    show(mia);
    expect(screen.getByRole("link", { name: "Ask Grandma" })).toHaveAttribute("href", "/tasks/task/t2");
  });

  it("lets a Decision become one where it is read out", async () => {
    set({ meetings: [meeting({ current: END })], items: [], dealt: [{ meeting: "m2", key: "b", text: "Who feeds the cat" }] });
    show(dana);
    expect(list("What we decided")).toEqual(["Theo startsWho feeds the catMake a Task"]);
    await press("Make a Task");
    await press("Theo");
    await press("Add the Task");
    expect(calls("makeTask")).toMatchObject([{ line: "line-two", assigneeId: "theo" }]);
    expect(list("Who does what")).toEqual(["Theo startsTheo Marlowe, by Sun, Jan 17"]);
    expect(has("Take it back")).toBe(true);
  });

  it("keeps the form at the end when its Decision goes", async () => {
    set({ meetings: [meeting({ current: END })] });
    show(dana);
    await press("Make a Task");
    await press("Theo");
    set({ lines: [] });
    expect(alerts()).toEqual(["This line cannot become a Task here any more. You can still add the Task under Tasks."]);
  });

  const OF_THE_DECISION = action("t5", "Theo starts", { meeting: "m2", line: "line-two" });
  const OF_A_LINE_THAT_IS_GONE = action("t6", "Ask the vet", { meeting: "m2", line: "line-gone", place: "b" });
  const ELSEWHERE = action("t7", "Something else", { meeting: "m2", line: "line-else", place: "c" });

  const [KEEP, DELETE] = ["Keep no words, but keep its Tasks", "Keep no words, and delete its Tasks"];
  const ALWAYS = "Decisions under it stay, with their Tasks. Other things can still have its words: a Task that not everyone sees, or that was for somebody who left, a Chore, and the next Task of one that repeats. The Backups of the app still have it for up to 30 nights.";

  it("goes with the words that it came of when the Parent says so, once it was named, and that of a Decision stays", async () => {
    set({ actions: [MADE[0], OF_THE_DECISION, ELSEWHERE], meetings: [meeting({ leaderId: "dana" })] });
    show(dana);
    await press("Options");
    for (const name of [KEEP, DELETE]) expect(button(name)).toHaveAccessibleDescription("What it says and its lines are deleted. Decisions stay, with their Tasks.");
    confirm.mockReturnValue(false);
    await press(DELETE);
    expect(confirm).toHaveBeenLastCalledWith(`Delete for good what this says, and its lines? The Task that came of it goes too, whatever somebody did with it: “Buy cat food”. If it repeats and is still open, it does not come again. ${ALWAYS}`);
    set({ actions: [MADE[0], OF_THE_DECISION, ELSEWHERE, OF_A_LINE_THAT_IS_GONE] });
    await press(DELETE);
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("The Tasks that came of it go too, whatever somebody did with them: “Buy cat food” and “Ask the vet”. If one of them repeats and is still open, it does not come again."));
    expect(calls("keepNoWords")).toEqual([]);
    confirm.mockReturnValue(true);
    await press(DELETE);
    expect(calls("keepNoWords")).toEqual([{ meeting: "m2", item: "b", tasks: [MADE[0].id, "t6"], asks: [], keepsTasks: false }]);
    expect(at()).toBe("Something we talked about");
    expect(text()).not.toMatch(/cat food|vet/);
    expect(text()).toContain("Theo starts");
  });

  // Somebody may need it: the one that does no harm is the first button.
  it("stays when the Parent says that, with its own words, and the Meeting still says who does it", async () => {
    set({ actions: [MADE[0], { ...MADE[2], line: "line-gone", place: "b" }], meetings: [meeting({ leaderId: "dana" })] });
    show(dana);
    await press("Options");
    expect(screen.getAllByRole("button", { name: /^Keep no words/ }).map((one) => one.textContent)).toEqual([KEEP, DELETE]);
    await press(KEEP);
    expect(confirm).toHaveBeenLastCalledWith(`Delete for good what this says, and its lines? The Task that came of it stays, with its own words: “Buy cat food”. You can change or delete it under Tasks. The question to a Parent for a Task stays too. ${ALWAYS}`);
    expect(calls("keepNoWords")).toEqual([{ meeting: "m2", item: "b", tasks: [MADE[0].id], asks: ["line-gone"], keepsTasks: true }]);
    expect(at()).toBe("Something we talked about");
    expect(list("What we wrote down").join()).not.toContain("cat food");
    await press("The end");
    expect(list("Who does what")).toEqual(["Buy cat foodMia Marlowe, by yesterday"]);
  });

  it("is spoken of to nobody when not everyone sees it, and one button is there", async () => {
    set({ actions: [MADE[3]], meetings: [meeting({ leaderId: "dana" })], lines: [line("line-four", "Something")] });
    show(dana);
    await press("Options");
    expect(screen.getAllByRole("button", { name: /^Keep no words/ }).map((one) => one.textContent)).toEqual(["Keep no words of this"]);
    await press("Keep no words of this");
    expect(confirm).toHaveBeenLastCalledWith(`Delete for good what this says, and its lines? ${ALWAYS}`);
    // One that somebody made meanwhile stays: nobody was asked about it.
    expect(calls("keepNoWords")).toEqual([{ meeting: "m2", item: "b", tasks: [], asks: [], keepsTasks: true }]);
  });

  it("goes also once the Meeting is over, and so does the question to a Parent for one", async () => {
    set({ meetings: [over()], items: [], dealt: [{ meeting: "m1", key: "b", text: "Who feeds the cat" }], lines: [line("line-one", "Buy cat food", { meeting: "m1" })], actions: [action("t1", "Ask Mia for food", { line: "line-one", isAsked: true }), { ...OF_A_LINE_THAT_IS_GONE, meeting: "m1" }] });
    show(dana, "/meetings/past/m1");
    await press("Show: What we talked about");
    await press(DELETE);
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/“Ask the vet”\. If it repeats and is still open, it does not come again\. The question to a Parent for a Task goes too\. Decisions under it stay, with their Tasks\./));
    expect(confirm.mock.lastCall![0]).not.toContain("Mia");
    expect(calls("keepNoWords")).toEqual([{ meeting: "m1", item: "b", tasks: ["t6"], asks: ["line-one"], keepsTasks: false }]);
  });

  it("says how many questions to a Parent go, when that is all that came of it", async () => {
    const asked = (id: string, of: string) => action(id, "Ask Mia for food", { meeting: "m2", line: of, place: "b", isAsked: true });
    set({ actions: [asked("t1", "line-one"), asked("t2", "line-gone")], meetings: [meeting({ leaderId: "dana" })] });
    show(dana);
    await press("Options");
    confirm.mockReturnValue(false);
    await press(DELETE);
    expect(confirm).toHaveBeenLastCalledWith(`Delete for good what this says, and its lines? The 2 questions to a Parent for a Task go too. ${ALWAYS}`);
    await press(KEEP);
    expect(confirm).toHaveBeenLastCalledWith(`Delete for good what this says, and its lines? The 2 questions to a Parent for a Task stay too. ${ALWAYS}`);
  });

  it("is waited for before anybody is asked what goes with the words", async () => {
    set({ meetings: [meeting({ leaderId: "dana" })], answers: { "familyMeeting:tasks": "loading" } });
    show(dana);
    await press("Options");
    const options = screen.getByRole("group", { name: "Options" });
    await press("Loading…", options);
    expect(confirm).not.toHaveBeenCalled();
    set({ answers: {} });
    expect(button("Keep no words of this")).toHaveAttribute("aria-disabled", "false");
  });

  it("stays when its line is changed or deleted, and the form says so", async () => {
    set({ actions: [MADE[0]] });
    show(mia);
    await press("Change a line");
    await press("Change", row("Buy cat food"));
    expect(text()).toContain("Its Task stays as it is. You can change that under Tasks.");
    await press("Delete this line");
    expect(confirm).toHaveBeenLastCalledWith("Delete this line for good? Its Task stays, with the words in it.");
  });
});

describe("what the next Meeting begins with", () => {
  const LAST = [
    action("t1", "Buy cat food", { assigneeId: "mia", dueDay: TODAY - 2 }),
    action("t2", "Ask Grandma", { assigneeId: "theo", stands: "done" }),
    action("t3", "Look at the trip", { dueDay: TODAY }),
    action("t4", "Take out the bins", { assigneeId: "theo", stands: "chore" }),
    action("t5", "Think about it", { assigneeId: "dana" }),
    action("t6", "A secret", { shownTo: "owner" }),
  ];
  const read = () => {
    expect(list("Done")).toEqual(["Ask Grandma"]);
    expect(list("Still open")).toEqual(["Buy cat foodIt was for Fri, Jan 8", "Look at the tripFor today", "Think about it"]);
    expect(list("A Chore now")).toEqual(["Take out the bins"]);
    expect(text()).toMatch(/Ask Grandma.*Still open.*Think about it.*Take out the bins/s);
    expect(text()).toContain("From the Meeting on Sunday, January 3.");
  };
  // Nobody is shown up at the table: no name, no count, and no word that blames.
  const isKind = () => expect(text().replace("Theo Marlowe leads", "")).not.toMatch(/Marlowe|Mia|Theo|Dana|\blate\b|overdue|missed|not done|failed|secret|\d+ of \d+/i);

  it("is there when it starts, on every phone, and the agenda comes after it", async () => {
    set({ meetings: [over()], lines: [line("line-t1", "x", { meeting: "m1" })], actions: LAST });
    show(theo, "/meetings");
    read();
    isKind();
    await press("Start the Meeting");
    expect(at()).toBe("What we said we would do");
    read();
    expect(list("The agenda")).toEqual(["What we said we would doWe are here", "Who feeds the cat", "The trip in June", "How we improve as a family", "The end"]);
    expect(screen.getByText("Next: Who feeds the cat")).toBeInTheDocument();
    cleanup();
    for (const viewer of [dana, kim, mia]) {
      show(viewer);
      read();
      isKind();
      cleanup();
    }
    show(theo);
    await press("Next");
    expect(at()).toBe("Who feeds the cat");
    await press("What we said we would do");
    expect(at()).toBe("What we said we would do");
  });

  it("is still there when a Child held a small Meeting since, and says when it was of several", async () => {
    const small = over({ id: "m3", startedAt: NOW - 6 * DAY, lastChangeAt: NOW - 6 * DAY, endedAt: NOW - 6 * DAY });
    set({ meetings: [over(), small], lines: [line("line-play", "We play Meeting", { meeting: "m3", place: IMPROVE })], actions: LAST });
    show(theo, "/meetings");
    read();
    set({ actions: [...LAST, action("t8", "Buy flour", { meeting: "m3", line: "line-play" })] });
    expect(list("Still open")).toContain("Buy flour");
    expect(text()).toContain("From the Meetings since Sunday, January 3.");
    isKind();
  });

  it("can have lines and Tasks of its own", async () => {
    set({ meetings: [over(), meeting({ current: LOOK_BACK })], actions: LAST });
    show(theo);
    type("Grandma says yes");
    await press("Add it as a Task");
    await press("Add the Task");
    expect(calls("addLine")).toMatchObject([{ place: LOOK_BACK, text: "Grandma says yes" }]);
    expect(agenda.actions.at(-1)).toMatchObject({ meeting: "m2", title: "Grandma says yes" });
    read();
  });

  it("leads to each Task, where it is done or gets another day, and back", async () => {
    set({ meetings: [over(), meeting({ current: LOOK_BACK })], actions: LAST });
    const router = show(mia);
    expect(screen.getByRole("link", { name: "Buy cat food" })).toHaveAttribute("href", "/tasks/task/t1");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Buy cat food" })));
    expect(JSON.stringify(router.state.location)).not.toMatch(/cat food/);
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Back to Family Meeting" })));
    expect(router.state.location.pathname).toBe("/meetings/now");
    expect(at()).toBe("What we said we would do");
    expect(text()).toContain("What is still open can get help, another day, or be let go. A press on it leads there.");
  });

  it("says nothing of itself when nothing came of the last one, nor on the agenda", async () => {
    set({ meetings: [over()], lines: [line("line-t1", "x", { meeting: "m1" })], actions: LAST.slice(5) });
    show(theo, "/meetings");
    expect(text()).not.toMatch(/What we said|Still open|Done/);
    await press("Start the Meeting");
    expect(at()).toBe("Who feeds the cat");
    expect(list("The agenda")[0]).toMatch(/^Who feeds the cat/);
  });

  it("says what the others look at to whoever has no Access to Tasks", () => {
    set({ meetings: [over(), meeting({ current: LOOK_BACK })], actions: LAST, tasksLevel: "off" });
    show(mia);
    expect(at()).toBe("What we said we would do");
    expect(text()).toContain("This is about the Tasks that came of the last Meeting. Your Access to Tasks is Off, so they are not on this phone.");
    expect(text()).not.toMatch(/cat food|Grandma/);
  });

  it("says that nothing is left when all of it went meanwhile", () => {
    set({ meetings: [over(), meeting({ current: LOOK_BACK })], actions: LAST });
    show(mia);
    set({ actions: [] });
    expect(text()).toContain("Nothing is left of it.");
    expect(list("The agenda")[0]).toBe("What we said we would doWe are here");
  });

  it("does not begin the list before all of it is here, so that no row moves under a thumb", () => {
    set({ meetings: [over()], actions: LAST, lines: [line("line-t1", "x", { meeting: "m1" })], answers: { "familyMeeting:lookBack": "loading" } });
    show(mia, "/meetings");
    expect(screen.queryByRole("list", { name: "On the agenda" })).toBeNull();
    set({ answers: {} });
    expect(screen.getByRole("list", { name: "On the agenda" })).toBeInTheDocument();
  });
});

describe("on the page of a past Meeting", () => {
  const PAST = { meetings: [over()], lines: [line("line-t1", "Cat food", { meeting: "m1", place: IMPROVE }), line("line-t2", "We ask Grandma", { meeting: "m1", place: LOOK_BACK })], actions: [action("t1", "Buy cat food", { assigneeId: "mia", dueDay: TODAY + 1 })] };
  beforeEach(() => set(PAST));

  it("everyone reads who does what, and what was written of the time before comes first", async () => {
    show(mia, "/meetings/past/m1");
    expect(list("Who does what")).toEqual(["Buy cat foodMia Marlowe, by tomorrow"]);
    await press("Show: What we talked about");
    expect(screen.getAllByRole("heading", { level: 3 }).map((one) => one.textContent)).toEqual(["What we said we would do", "How we improve as a family"]);
    expect(has("Make a Task")).toBe(false);
  });

  it("a Parent makes one of a line, in a form that waits there for a look at another page", async () => {
    const router = show(dana, "/meetings/past/m1");
    await press("Show: What we talked about");
    await press("Make a Task", row("We ask Grandma"));
    await press("Kim");
    await act(async () => void (await router.navigate("/more")));
    await act(async () => void (await router.navigate("/meetings/past/m1")));
    expect(picked("Who does it?")).toEqual(["Kim"]);
    await press("Add the Task");
    expect(list("Who does what")).toHaveLength(2);
    expect(has("Take it back")).toBe(true);
  });

  it("whoever writes in a Meeting makes one for an hour after the end, and changes no line", async () => {
    set({ actions: [], meetings: [over({ startedAt: NOW - 90 * MINUTE, lastChangeAt: NOW - 50 * MINUTE, endedAt: NOW - 50 * MINUTE })] });
    show(mia, "/meetings/past/m1");
    await press("Show: What we talked about");
    expect(has("Change a line")).toBe(false);
    await press("Make a Task", row("We ask Grandma"));
    await press("Add the Task");
    expect(list("Who does what")).toHaveLength(1);
    expect(has("Take it back")).toBe(true);
    await press("Make a Task", row("Cat food"));
    await press("Mia");
    // The form stays, and what comes of it is said by the server.
    await later(11 * MINUTE);
    expect(picked("Who does it?")).toEqual(["Mia"]);
    await press("Cancel");
    expect(has("Make a Task")).toBe(false);
    cleanup();
    set({ level: "suggest", meetings: [over({ endedAt: NOW })] });
    show(theo, "/meetings/past/m1");
    await press("Show: What we talked about");
    expect(has("Make a Task")).toBe(false);
  });

  // Nothing changes in the Meeting then, so no new answer comes.
  it("that hour ends on a page that stays open", async () => {
    const record = { id: "m1", startedAt: NOW - 90 * MINUTE, isOn: false, mayChange: false, mayMakeUntil: NOW + 10 * MINUTE, items: [], lines: [{ key: "line-t2", kind: "minute", text: "We ask Grandma", place: LOOK_BACK }] };
    set({ answers: { "familyMeeting:record": record } });
    show(mia, "/meetings/past/m1");
    await press("Show: What we talked about");
    expect(has("Make a Task")).toBe(true);
    await later(11 * MINUTE);
    expect(has("Make a Task")).toBe(false);
  });

  it.each([
    ["What we said we would do", "We ask Grandma"],
    ["How we improve as a family", "Cat food"],
  ])("a form under “%s” stays when its line goes, which was the last one there", async (heading, said) => {
    set({ actions: [] });
    show(dana, "/meetings/past/m1");
    await press("Show: What we talked about");
    await press("Make a Task", row(said));
    await press("Kim");
    set({ lines: agenda.lines.filter(({ text }) => text !== said) });
    expect(picked("Who does it?")).toEqual(["Kim"]);
    expect(alerts()).toEqual(["This line cannot become a Task here any more. You can still add the Task under Tasks."]);
    expect(screen.getByRole("heading", { level: 3, name: heading })).toBeInTheDocument();
    await press("Cancel");
    expect(screen.queryByRole("heading", { level: 3, name: heading })).toBeNull();
  });

  it("a form stays also when what it was about is back on the agenda", async () => {
    set({ actions: [], items: [], dealt: [{ meeting: "m1", key: "b", text: "Who feeds the cat" }], lines: [line("line-one", "Buy cat food", { meeting: "m1" })] });
    show(dana, "/meetings/past/m1");
    await press("Show: What we talked about");
    await press("Change a line");
    await press("Change", row("Buy cat food"));
    type("Buy dog food", "The line");
    set({ dealt: [], lines: [] });
    expect(field("The line").value).toBe("Buy dog food");
    expect(screen.getAllByRole("heading", { level: 3 }).map((one) => one.textContent)).toEqual(["What you were writing"]);
  });

  it("the question before it is deleted says that the Tasks stay", async () => {
    show(dana, "/meetings/past/m1");
    confirm.mockReturnValue(false);
    for (const name of ["Delete it for good", "Put everything back on the agenda"]) {
      await press(name);
      expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/The Tasks that came of it stay, under Tasks\.$/));
    }
    set({ actions: [] });
    await press("Delete it for good");
    expect(confirm).toHaveBeenLastCalledWith(expect.not.stringContaining("Tasks"));
  });
});

// The last ones: the browser does not ask again once somebody signed out.
describe("a sign-out", () => {
  it("asks about a Task that is on its way, also when nothing was typed, and leaves nothing of it behind", async () => {
    const router = show(mia);
    await press("Make a Task", row("Buy cat food"));
    holdLine(true);
    await press("Add the Task");
    await act(async () => void (await router.navigate("/more")));
    await press("Sign out");
    expect(screen.getByText(/What you wrote about the Family Meeting is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/meetings/now");
    expect(hasForm()).toBe(true);
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/cat food/);
    await press("Sign out");
    await press("Sign out and lose it");
    expect(signOut).toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/cat food/);
  });
});
