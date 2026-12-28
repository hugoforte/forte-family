import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { END, GO_ON_MS, IMPROVE, LATE_LINE_MS, SILENT_MS } from "../../convex/lib/familyMeetingRules";
import { LATE_MS } from "./shoppingChanges";
import type { StoredItem, StoredLine, StoredMeeting } from "../test/heldMeeting";
import { leftBehind } from "../test/leftBehind";
import { agenda, holdLine, set, startAgenda, stored } from "../test/meetingBackend";
import { dana, kim, mia, theo } from "../test/taskBackend";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async () => (await import("../test/meetingBackend")).convexReact);
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: () => {} }));

// Sunday, January 10, at 5:30 in the afternoon in Chicago.
const NOW = Date.UTC(2027, 0, 10, 23, 30);
const MINUTE = 60_000;

const button = (name: string | RegExp, within_: HTMLElement = document.body) => within(within_).getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const press = (name: string | RegExp, within_?: HTMLElement) => act(async () => void fireEvent.click(button(name, within_)));
const field = (name = "Write it down") => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const type = (value: string, into: HTMLElement = field()) => fireEvent.change(into, { target: { value } });
const enter = (into: HTMLElement = field()) => act(async () => void fireEvent.keyDown(into, { key: "Enter" }));
const at = () => document.querySelector(".meeting-item")?.textContent;
const list = (name: string) => screen.queryAllByRole("list", { name }).flatMap((ul) => [...ul.children].map((li) => li.textContent));
// The button for a Task is on each (MeetingTasks.test.tsx).
const written = () => list("What we wrote down").map((said) => said!.replace(/Make a Task$/, ""));
const stops = () => list("The agenda");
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

const ITEMS = [
  stored("a", "A later bedtime", { addedBy: "mia" }),
  stored("b", "Who feeds the cat", { addedBy: "theo" }),
  stored("c", "The trip in June", { addedBy: "dana" }),
  stored("d", "Something at school", { addedBy: "theo", shownTo: "parents" }),
  stored("e", "About my sister", { addedBy: "mia", shownTo: "parents" }),
];
const meeting = (over: Partial<StoredMeeting> = {}): StoredMeeting => ({ id: "m1", startedAt: NOW - 24 * MINUTE, lastChangeAt: NOW - MINUTE, leaderId: "theo", current: "b", step: 2, ...over });
// The last answer that a page has, for as long as the server sends no other.
const atTheCat = { id: "m1", startedAt: NOW - 24 * MINUTE, lastChangeAt: NOW - MINUTE, step: 2, leader: "Theo Marlowe", youLead: false, mayWrite: true, at: "b", items: [{ key: "b", text: "Who feeds the cat", isTalked: false }] };
const line = (key: string, said: string, over: Partial<StoredLine> = {}): StoredLine => ({ meeting: "m1", place: "b", key, kind: "minute", text: said, addedBy: "mia", version: 1, ...over });
const past: { meetings: StoredMeeting[]; dealt: StoredItem[]; lines: StoredLine[] } = {
  meetings: [meeting({ startedAt: Date.UTC(2027, 0, 3, 23), lastChangeAt: NOW - 7 * 24 * 60 * MINUTE, endedAt: NOW - 7 * 24 * 60 * MINUTE, leaderId: undefined, current: END })],
  dealt: [
    { meeting: "m1", key: "p", text: "Screens at dinner", addedBy: "mia" },
    { meeting: "m1", key: "q", text: "Who walks the dog", addedBy: "theo" },
  ],
  lines: [line("line-one", "Mornings are hard", { place: "q" }), line("line-two", "We take turns", { place: "q", kind: "decision", addedBy: "theo" })],
};

let logged: ReturnType<typeof vi.spyOn>;
let confirm: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  signOut.mockReset();
  startAgenda(ITEMS, { meetings: [meeting()] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("on the page of the agenda", () => {
  it("anybody at Act starts the Meeting with one press, and is on its page", async () => {
    set({ meetings: [] });
    const router = show(theo, "/meetings");
    await press("Start the Meeting");
    expect(router.state.location.pathname).toBe("/meetings/now");
    expect(at()).toBe("A later bedtime");
    expect(screen.getByText("You lead")).toBeInTheDocument();
  });

  it("the way to one that is under way takes the place of the button that starts one", () => {
    show(mia, "/meetings");
    expect(screen.getByText("Theo Marlowe leads. This phone follows by itself.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the Meeting" })).toHaveAttribute("href", "/meetings/now");
    expect(has("Start the Meeting")).toBe(false);
  });

  it("one that ended a moment ago is gone on with, and is a new one later", async () => {
    set({ meetings: [meeting({ endedAt: NOW - MINUTE, leaderId: undefined })] });
    show(mia, "/meetings");
    expect(has("Go on with the Meeting")).toBe(true);
    await later(GO_ON_MS);
    expect(has("Start the Meeting")).toBe(true);
  });

  it("somebody at Suggest starts none, and may follow", () => {
    set({ meetings: [], level: "suggest" });
    show(theo, "/meetings");
    expect(has(/Start the Meeting/)).toBe(false);
    expect(screen.getByText("Once somebody starts the Meeting, you can follow it here.")).toBeInTheDocument();
  });

  it("the button says that it is not ready, and does nothing, until the answer is there", async () => {
    set({ answers: { "familyMeeting:last": "loading" } });
    show(theo, "/meetings");
    await act(async () => screen.getAllByRole("button", { name: "Loading…" }).forEach((one) => fireEvent.click(one)));
    expect(calls("start")).toEqual([]);
  });

  it("past Meetings are asked for only when somebody opens them", async () => {
    set(past);
    show(mia, "/meetings");
    expect(agenda.asked).not.toContain("familyMeeting:past");
    await press("Show: Past Meetings");
    expect(screen.getByRole("link", { name: "Sunday, January 3" })).toHaveAttribute("href", "/meetings/past/m1");
  });
});

describe("whoever leads", () => {
  it("sees what the Meeting is at, what comes next and how long it goes on", () => {
    show();
    expect(at()).toBe("Who feeds the cat");
    expect(screen.getByText("Next: The trip in June")).toBeInTheDocument();
    expect(screen.getByText("24 minutes so far")).toBeInTheDocument();
    expect(document.querySelector(".shell")).toHaveAttribute("data-area", "meetings");
    expect(screen.getByRole("link", { name: /Back to.*Meetings/ })).toHaveAttribute("href", "/meetings");
  });

  it("goes through all of it with one button, and ends it", async () => {
    show();
    await press("We talked about it");
    expect(at()).toBe("The trip in June");
    await press("Not today");
    expect(at()).toBe("How we improve as a family");
    expect(screen.getByText("What went well? What do we want to change?")).toBeInTheDocument();
    await press("Next");
    expect(at()).toBe("What we decided");
    expect(list("Waits for the next Meeting")).toEqual(["A later bedtime", "The trip in June"]);
    await press("End the Meeting");
    expect(text()).toContain("The Meeting is over.");
    expect(screen.getByRole("link", { name: "What we wrote down" })).toHaveAttribute("href", "/meetings/past/m1");
    expect(calls("goOn")).toEqual([
      { meeting: "m1", step: 2, isTalked: true },
      { meeting: "m1", step: 3, isTalked: false },
      { meeting: "m1", step: 4, isTalked: true },
    ]);
  });

  it("goes on once, however often it is pressed", async () => {
    show();
    const answer = holdLine();
    await press("We talked about it");
    await press(/Saving…/);
    await press("Not today");
    await answer();
    expect(calls("goOn")).toHaveLength(1);
    expect(at()).toBe("The trip in June");
  });

  it("takes everyone to another part with one press", async () => {
    show();
    await press("The trip in June");
    expect(calls("goOn")).toEqual([{ meeting: "m1", step: 2, to: "c", isTalked: false }]);
    expect(at()).toBe("The trip in June");
    expect(stops()).toEqual(["A later bedtime", "Who feeds the cat", "The trip in JuneWe are here", "How we improve as a family", "The end"]);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("does not leave behind what is typed and not added", async () => {
    show();
    type("Theo on weekdays");
    await press("We talked about it");
    await press("The trip in June");
    expect(calls("goOn")).toEqual([]);
    expect(alerts()).toEqual(["You typed something and did not add it yet. Add it, or clear it, first."]);
    await press("Add it as a Decision");
    await press("Next");
    expect(at()).toBe("The trip in June");
  });

  it("reads that nothing is kept when nothing was talked about", async () => {
    set({ meetings: [meeting({ current: END })] });
    show();
    await press("End the Meeting");
    expect(text()).toContain("Nothing was talked about, so nothing is kept, and all of it still waits on the agenda.");
    expect(screen.queryByRole("link", { name: "What we wrote down" })).toBeNull();
  });

  it("reads that also when the page learns of the end after the answer", async () => {
    const record = { id: "m1", startedAt: NOW - 24 * MINUTE, isOn: true, mayChange: false, items: [], lines: [] };
    set({ meetings: [meeting({ current: END })], answers: { "familyMeeting:now": { ...atTheCat, youLead: true, at: END }, "familyMeeting:record": record } });
    show();
    await press("End the Meeting");
    expect(has("End the Meeting")).toBe(true);
    set({ answers: {} });
    expect(text()).toContain("Nothing was talked about, so nothing is kept");
  });

  it("is told when what they are at was taken off, and goes on", async () => {
    show();
    set({ items: ITEMS.filter(({ key }) => key !== "b") });
    expect(text()).toContain("This is off the agenda now: somebody took it off.");
    await press("Next");
    expect(at()).toBe("The trip in June");
  });

  it("reads what is wrong beside the button", async () => {
    show();
    set({ failure: new ConvexError("Somebody else leads the Meeting now") });
    await press("We talked about it");
    expect(within(screen.getByRole("group", { name: "Lead the Meeting" })).getByRole("alert").textContent).toBe("Somebody else leads the Meeting now");
  });

  it("who is a Parent deletes the words of one after a yes, and reads what stays", async () => {
    set({ meetings: [meeting({ leaderId: "dana" })], lines: [line("line-one", "Hard words"), line("line-two", "We talk to Grandma", { kind: "decision" })] });
    show(dana);
    await press("Options");
    confirm.mockReturnValue(false);
    await press("Keep no words of this");
    expect(calls("keepNoWords")).toEqual([]);
    expect(confirm).toHaveBeenLastCalledWith("Delete for good what this says, and its lines? Decisions under it stay, with their Tasks. Other things can still have its words: a Task that not everyone sees, or that was for somebody who left, a Chore, and the next Task of one that repeats. The Backups of the app still have it for up to 30 nights.");
    confirm.mockReturnValue(true);
    await press("Keep no words of this");
    expect(at()).toBe("Something we talked about");
    expect(written()).toEqual(["DecisionWe talk to Grandma"]);
    expect(has("Add it")).toBe(false);
    expect(field("What did we decide?")).toBeInTheDocument();
  });

  it("who is a Child deletes no words of others, and reads whom to ask", async () => {
    set({ lines: [line("line-one", "Hard words")] });
    show();
    await press("Change a line");
    expect(has("Change")).toBe(false);
    expect(text()).toContain("You wrote none of these. A Parent can change them.");
    await press("Options");
    expect(has("Keep no words of this")).toBe(false);
    expect(text()).toContain("Should no words of this stay? Ask a Parent: a Parent who leads can delete them, and any Parent once the Meeting is over.");
  });

  it("puts back what was not talked about, as long as nothing is written under it", async () => {
    show();
    await press("We talked about it");
    await press(/Who feeds the cat/);
    await press("Options");
    await press("We did not talk about it");
    expect(calls("bringBack")).toEqual([{ meeting: "m1", item: "b" }]);
    expect(stops()[1]).toBe("Who feeds the catWe are here");
    type("Something");
    await enter();
    expect(has("We did not talk about it")).toBe(false);
  });
});

describe("everybody else", () => {
  it("follows without a press, and reads no time", async () => {
    show(mia);
    expect(at()).toBe("Who feeds the cat");
    expect(screen.getByText("Theo Marlowe leads")).toBeInTheDocument();
    expect(text()).not.toMatch(/minute|so far/);
    expect(screen.queryByRole("group", { name: "Lead the Meeting" })).toBeNull();
    expect(has("Options")).toBe(false);
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    expect(at()).toBe("The trip in June");
    set({ meetings: [meeting({ current: IMPROVE, step: 4 })] });
    expect(at()).toBe("How we improve as a family");
  });

  it("looks at something else alone, and comes back", async () => {
    show(mia);
    await press("A later bedtime");
    expect(at()).toBe("A later bedtime");
    expect(calls("goOn")).toEqual([]);
    expect(text()).toContain("You are looking at something else. It is at: Who feeds the cat");
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    expect(at()).toBe("A later bedtime");
    await press("Back to where we are");
    expect(at()).toBe("The trip in June");
    set({ meetings: [meeting({ current: "b", step: 4 })] });
    expect(at()).toBe("Who feeds the cat");
  });

  it("goes along again once the Meeting comes to where they look", async () => {
    show(mia);
    await press("The trip in June");
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    set({ meetings: [meeting({ current: IMPROVE, step: 4 })] });
    expect(at()).toBe("How we improve as a family");
  });

  it("stays with what they type when the Meeting goes on, and goes along once it is added", async () => {
    show(mia);
    type("The cat likes Mia");
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    expect(at()).toBe("Who feeds the cat");
    expect(field().value).toBe("The cat likes Mia");
    expect(text()).toContain("The Meeting went on. This stays here until you are done. It is at: The trip in June");
    await enter();
    expect(calls("addLine")).toEqual([expect.objectContaining({ place: "b", kind: "minute", text: "The cat likes Mia" })]);
    expect(at()).toBe("The trip in June");
  });

  it("lets go of what they type only after a yes", async () => {
    show(mia);
    type("The cat likes Mia");
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    confirm.mockReturnValue(false);
    await press("Back to where we are");
    expect(field().value).toBe("The cat likes Mia");
    confirm.mockReturnValue(true);
    await press("Back to where we are");
    expect(at()).toBe("The trip in June");
    expect(field().value).toBe("");
  });

  it("takes the lead with one press", async () => {
    show(mia);
    await press("I lead now");
    expect(calls("lead")).toEqual([{ meeting: "m1" }]);
    expect(screen.getByText("You lead")).toBeInTheDocument();
    expect(has("We talked about it")).toBe(true);
  });

  it("keeps a place on the page for the keyboard when a press takes its own button away", async () => {
    show(dana);
    const heading = screen.getByRole("heading", { level: 1 });
    for (const names of [["I lead now"], ["We talked about it", /Who feeds the cat/, "Options", "We did not talk about it"], ["Keep no words of this"], ["The end", "End the Meeting"]]) {
      for (const name of names) {
        button(name).focus();
        await press(name);
      }
      expect([names.at(-1), document.activeElement]).toEqual([names.at(-1), heading]);
    }
  });

  it("reads that nobody leads once that Member left, and takes over", () => {
    set({ meetings: [meeting({ leaderId: undefined })] });
    show(mia);
    expect(screen.getByText("Nobody leads now")).toBeInTheDocument();
    expect(has("I lead now")).toBe(true);
  });

  it("at Suggest follows, and has nothing to write or to lead with", () => {
    set({ level: "suggest", lines: [line("line-one", "Every second day", { addedBy: "theo" })] });
    show(mia);
    expect(written()).toEqual(["Every second day"]);
    expect(screen.queryByRole("textbox")).toBeNull();
    for (const name of ["I lead now", "Change a line", "Options"]) expect([name, has(name)]).toEqual([name, false]);
  });

  it("reads that it is over when somebody ends it, and when six silent hours went by", async () => {
    set(past);
    set({ meetings: [...past.meetings.map((one) => ({ ...one, id: "old" })), meeting()] });
    show(mia);
    set({ meetings: [meeting({ endedAt: NOW, leaderId: undefined })] });
    expect(text()).toContain("The Meeting is over.");
    cleanup();
    set({ meetings: [meeting()] });
    show(mia);
    expect(at()).toBe("Who feeds the cat");
    // The server says nothing new when only time went by.
    set({ answers: { "familyMeeting:now": atTheCat } });
    await later(SILENT_MS);
    expect(text()).toContain("The Meeting is over.");
  });

  it("reads that none is under way", () => {
    set({ meetings: [] });
    show(mia);
    expect(text()).toContain("No Meeting is under way.");
    expect(screen.getByRole("link", { name: "To the agenda" })).toHaveAttribute("href", "/meetings");
  });
});

describe("the phone on the table", () => {
  it("shows no name but that of who leads, and nothing that is hidden, on every phone", () => {
    set({ lines: [line("line-one", "Every second day"), line("line-two", "Theo starts", { kind: "decision", addedBy: "theo" })] });
    for (const viewer of [dana, kim, theo, mia]) {
      show(viewer);
      expect(text().replace("Theo Marlowe leads", "")).not.toMatch(/Marlowe|Dana|Kim|Mia\b|Yours|yours|school|sister|Parents first|first/);
      expect(written()).toEqual(["Every second day", "DecisionTheo starts"]);
      cleanup();
    }
  });

  it("says what an Agent put on the agenda, and not whose Agent, to its Member neither, now and afterwards", async () => {
    const MARK = "An Agent put this on the agenda";
    startAgenda([stored("b-agent", "Pick a movie", { addedBy: "mia" }), stored("c", "By hand", { addedBy: "mia" })], {
      meetings: [meeting({ id: "m0", current: END, startedAt: NOW - 7 * 24 * 60 * MINUTE, endedAt: NOW - 7 * 24 * 60 * MINUTE + MINUTE }), meeting({ current: "b-agent" })],
      dealt: [
        { meeting: "m0", key: "x-agent", text: "Pick a game", addedBy: "mia" },
        { meeting: "m0", key: "y-agent", text: "", isWordless: true },
      ],
    });
    for (const viewer of [dana, mia]) {
      show(viewer);
      expect(document.querySelector('[data-at="b-agent"]')!.textContent).toMatch(new RegExp(`^Pick a movie${MARK}\\.`));
      expect([...screen.getByRole("list", { name: "The agenda" }).children].map((li) => li.textContent).slice(0, 2)).toEqual([`Pick a movie${MARK} · We are here`, "By hand"]);
      expect(text()).not.toMatch(/Mia\b|Yours|your Agent/);
      cleanup();
      show(viewer, "/meetings/past/m0");
      await press("Show: What we talked about");
      expect(text()).toContain("Pick a game");
      expect([...document.querySelectorAll("[data-at]")].map((one) => one.textContent!.includes(MARK))).toEqual([true, false]);
      cleanup();
    }
  });

  // What it asks the server is what a Parent's phone would have on it.
  it("asks for nothing else, for a Parent who leads too, and shows no number of what waits", async () => {
    set({ meetings: [meeting({ leaderId: "dana" })], answers: { "proposals:pending": { entries: [{}, {}], more: false } } });
    const router = show(dana);
    await press("Options");
    await press("The end");
    const asked = [...new Set(agenda.asked)].filter((name) => /^(meeting|familyMeeting|proposals|activity|tasks|chores|rewards|shopping|meals|recipes)/.test(name)).sort();
    const parts = ["chores", "coming", "late", "meals", "shopping"].map((part) => `meetingParts:${part}`);
    expect(asked.filter((name) => name !== "meetings:isShown")).toEqual(["familyMeeting:lines", "familyMeeting:lookBack", "familyMeeting:now", "familyMeeting:record", "familyMeeting:tasks", ...parts]);
    expect(document.querySelector("nav")!.textContent).not.toMatch(/2/);
    await act(async () => void (await router.navigate("/meetings")));
    expect(document.querySelector("nav")!.textContent).toMatch(/2 waiting/);
  });

  it("does not show whose a line is until its Member wants to change one", async () => {
    set({ lines: [line("line-one", "Every second day"), line("line-two", "Theo starts", { addedBy: "dana" })] });
    show(mia);
    expect(has("Change")).toBe(false);
    await press("Change a line");
    expect(screen.getAllByRole("button", { name: "Change" })).toHaveLength(1);
    await press("Done with changing");
    expect(has("Change")).toBe(false);
  });

  it("keeps nothing of what one Member did once the Meeting goes on, or somebody goes to another page", async () => {
    set({ lines: [line("line-one", "Every second day")] });
    const router = show(mia);
    const change = async (to: string) => {
      await press("Change a line");
      await press("Change");
      type(to, field("The line"));
      await press("Save");
      expect(text()).toContain("The line is changed.");
    };
    const isQuiet = () => {
      expect(text()).not.toMatch(/The line is changed|Write something first/);
      expect(alerts()).toEqual([]);
    };
    await change("Every other day");
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    isQuiet();
    await press("Add it");
    expect(alerts()).toEqual(["Write something first"]);
    set({ meetings: [meeting({ current: "b", step: 4 })] });
    isQuiet();
    await change("Every third day");
    await act(async () => void (await router.navigate("/more")));
    await act(async () => void (await router.navigate("/meetings/now")));
    isQuiet();
  });

  it("does not show what somebody did on the agenda before", async () => {
    const router = show(mia, "/meetings");
    const row = document.querySelector<HTMLElement>('[data-item="a"]')!;
    await press("Options", row);
    await press("Take it off");
    expect(has("Put it back")).toBe(true);
    await act(async () => void (await router.navigate("/meetings/now")));
    expect(text()).not.toContain("off the agenda");
    await act(async () => void (await router.navigate("/meetings")));
    expect(has("Put it back")).toBe(false);
  });

  it("says at the field that everyone reads it, and who can change it", () => {
    show(mia);
    expect(field()).toHaveAccessibleDescription("Everyone reads it, now and later, with no name. Whoever wrote it and the Parents can change it.");
  });
});

describe("a line", () => {
  it("is added with Enter or with a button, and the field is free for the next one", async () => {
    show(mia);
    type("Every second day");
    // This Enter picks a word, as in Japanese, and ends no line.
    await act(async () => void fireEvent.keyDown(field(), { key: "Enter", isComposing: true }));
    expect(calls("addLine")).toEqual([]);
    await enter();
    expect(field().value).toBe("");
    type("Theo starts");
    await press("Add it as a Decision");
    expect(written()).toEqual(["Every second day", "DecisionTheo starts"]);
    expect(calls("addLine")).toEqual([
      { meeting: "m1", place: "b", key: expect.stringMatching(/^[0-9a-f]{24}$/), kind: "minute", text: "Every second day" },
      { meeting: "m1", place: "b", key: expect.stringMatching(/^[0-9a-f]{24}$/), kind: "decision", text: "Theo starts" },
    ]);
  });

  it("says what is wrong with it, and keeps it", async () => {
    show(mia);
    await enter();
    expect(alerts()).toEqual(["Write something first"]);
    type("a".repeat(501));
    await press("Add it");
    expect(alerts()[0]).toMatch(/^That is too long: at most 500 characters/);
    expect(field().value).toHaveLength(501);
    expect(calls("addLine")).toEqual([]);
  });

  it("says that it is not sent once the answer takes long, before the phone knows that the connection is gone", async () => {
    show(mia);
    const answer = holdLine();
    type("One");
    await enter();
    await later(LATE_MS - 1);
    expect(written()).toEqual(["OneSaving…"]);
    await later(1);
    expect(written()).toEqual(["OneNot sent yet"]);
    await answer();
    expect(written()).toEqual(["One"]);
  });

  it("is in sight also while the other lines are not here yet", async () => {
    set({ answers: { "familyMeeting:lines": "loading" } });
    show(mia);
    holdLine();
    type("One");
    await enter();
    expect(written()).toEqual(["OneSaving…"]);
    expect(text()).toContain("Loading…");
  });

  it("waits and says so while there is no connection, as do the next ones, and each is there once", async () => {
    show(mia);
    const back = holdLine(true);
    for (const said of ["One", "Two"]) {
      type(said);
      await enter();
    }
    expect(written()).toEqual(["OneNot sent yet", "TwoNot sent yet"]);
    expect(text()).toContain("There is no connection. What you wrote is sent as soon as there is one: keep this page open.");
    set({ lines: [line("line-one", "From somebody else", { addedBy: "theo" })] });
    await back();
    expect(written()).toEqual(["From somebody else", "One", "Two"]);
  });

  it("that is still on its way is not left out in silence when the Family reads what it decided", async () => {
    show(mia);
    const back = holdLine(true);
    type("Theo starts");
    await press("Add it as a Decision");
    set({ meetings: [meeting({ current: END, step: 3 })] });
    expect(list("What we decided")).toEqual([]);
    expect(text()).toContain("Something that you wrote is still on its way.");
    await back();
    expect(list("What we decided")).toEqual(["Theo startsWho feeds the catMake a Task"]);
    expect(text()).not.toContain("on its way");
  });

  it("that the server refuses is not lost:it is tried again, or let go of", async () => {
    show(mia);
    for (const said of ["One", "Two"]) {
      set({ failure: new ConvexError("A Meeting has at most 200 lines. Delete one first") });
      type(said);
      await enter();
    }
    expect(list("Not added yet")).toHaveLength(2);
    expect(alerts()).toEqual(Array(2).fill("A Meeting has at most 200 lines. Delete one first"));
    const [one, two] = [...screen.getByRole("list", { name: "Not added yet" }).children] as HTMLElement[];
    await press("Try again", one);
    await press("Let go of it", two);
    expect(written()).toEqual(["One"]);
    expect(screen.queryByRole("list", { name: "Not added yet" })).toBeNull();
    // Sent again with the same key, so it cannot be there twice.
    const keys = (calls("addLine") as { key: string; text: string }[]).filter((sent) => sent.text === "One").map(({ key }) => key);
    expect(new Set(keys).size).toBe(1);
  });

  it("logs a fault without a word of it", async () => {
    show(mia);
    set({ failure: new Error("Server Error about Bananas") });
    type("Bananas");
    await enter();
    expect(alerts()).toEqual([expect.stringMatching(/./)]);
    // An Error has no words of its own in JSON.
    expect(logged.mock.calls.flat().map(String).join()).not.toMatch(/Bananas/);
    expect(logged).toHaveBeenCalled();
  });

  it("that was typed when the Meeting ended can still be added, and is refused later without being lost", async () => {
    show(mia);
    type("One more thing");
    set({ meetings: [meeting({ endedAt: NOW, leaderId: undefined })] });
    expect(list("Not added yet")[0]).toContain("One more thing");
    set({ meetings: [meeting({ endedAt: NOW - LATE_LINE_MS, leaderId: undefined })] });
    await press("Add it");
    expect(alerts()).toEqual(["This Meeting is over"]);
    expect(list("Not added yet")[0]).toContain("One more thing");
    set({ meetings: [meeting({ endedAt: NOW - MINUTE, leaderId: undefined })] });
    await press("Try again");
    expect(agenda.lines).toEqual([expect.objectContaining({ place: "b", text: "One more thing" })]);
    expect(screen.queryByRole("list", { name: "Not added yet" })).toBeNull();
  });

  it("is changed in its place, made a Decision, and deleted after a yes", async () => {
    set({ lines: [line("line-one", "Every second day")] });
    show(mia);
    await press("Change a line");
    await press("Change");
    const input = field("The line");
    expect(document.activeElement).toBe(input);
    type("Every other day", input);
    fireEvent.click(screen.getByRole("checkbox", { name: "It is a Decision" }));
    await press("Save");
    expect(calls("changeLine")).toEqual([{ meeting: "m1", key: "line-one", version: 1, kind: "decision", text: "Every other day" }]);
    expect(written()[0]).toMatch(/^DecisionEvery other day/);
    expect(text()).toContain("The line is changed.");
    // Which ones they may change is out of sight again.
    expect(has("Change")).toBe(false);
    expect(document.activeElement).toBe(button("Change a line"));
    await press("Change a line");
    await press("Change");
    await press("Delete this line");
    expect(confirm).toHaveBeenLastCalledWith("Delete this line for good?");
    expect(written()).toEqual([]);
  });

  it("is not changed over what somebody else did with it meanwhile", async () => {
    set({ lines: [line("line-one", "Every second day")] });
    show(mia);
    await press("Change a line");
    await press("Change");
    type("Every other day", field("The line"));
    set({ lines: [line("line-one", "Only on Sundays", { version: 2 })] });
    expect(alerts()[0]).toMatch(/^This line was changed while you were editing it\./);
    expect(has("Save")).toBe(false);
    await press("Load the current version");
    expect(field("The line").value).toBe("Only on Sundays");
    set({ lines: [] });
    expect(alerts()[0]).toMatch(/^You cannot change this line any more/);
    await press("Cancel");
    expect(screen.queryByRole("textbox", { name: "The line" })).toBeNull();
  });

  it("that is being changed keeps the phone where it is", async () => {
    set({ lines: [line("line-one", "Every second day")] });
    show(mia);
    await press("Change a line");
    await press("Change");
    type("Every other day", field("The line"));
    set({ meetings: [meeting({ current: "c", step: 3 })] });
    expect(field("The line").value).toBe("Every other day");
    await press("Save");
    expect(at()).toBe("The trip in June");
  });

  it("that is being changed in a past Meeting holds nobody up in the one under way, and waits there", async () => {
    set({ ...past, meetings: [...past.meetings.map((one) => ({ ...one, id: "old" })), meeting({ leaderId: "dana" })], dealt: past.dealt.map((one) => ({ ...one, meeting: "old" })), lines: past.lines.map((one) => ({ ...one, meeting: "old" })) });
    const router = show(dana, "/meetings/past/old");
    await press("Show: What we talked about");
    await press("Change a line");
    await press("Change", screen.getByText("Mornings are hard").closest("li")!);
    type("Mornings", field("The line"));
    await act(async () => void (await router.navigate("/meetings/now")));
    await press("We talked about it");
    expect(at()).toBe("The trip in June");
    await press("The end");
    await press("End the Meeting");
    expect(text()).toContain("The Meeting is over.");
    await act(async () => void (await router.navigate("/meetings/past/old")));
    expect(field("The line").value).toBe("Mornings");
  });

  it("whose change is still on its way takes nothing from another one that is being changed by then", async () => {
    set({ lines: [line("line-one", "Every second day"), line("line-two", "By train", { place: "c" })] });
    for (const failure of [null, new ConvexError("This line changed since. Look at it again")]) {
      show(mia);
      const answer = holdLine();
      await press("Change a line");
      await press("Change");
      await press("Delete this line");
      await press("The trip in June");
      await press("Change a line");
      await press("Change");
      type("By train, and back by bus", field("The line"));
      set({ failure });
      await answer();
      expect(field("The line").value).toBe("By train, and back by bus");
      expect(document.activeElement).toBe(field("The line"));
      // Whoever wanted it gone learns that it is still there.
      expect(alerts()).toEqual(failure ? ["The line is not deleted: This line changed since. Look at it again"] : []);
      await press("Save");
      expect(written()).toEqual(["By train, and back by bus"]);
      cleanup();
      set({ lines: [line("line-one", "Every second day"), line("line-two", "By train", { place: "c" })] });
    }
  });

  it("that is not saved when the Meeting ends can still be read, and is let go of only on purpose", async () => {
    set({ dealt: [{ meeting: "m1", key: "b", text: "Who feeds the cat", addedBy: "theo" }], items: ITEMS.filter(({ key }) => key !== "b"), lines: [line("line-one", "Every second day")] });
    const router = show(mia);
    await press("Change a line");
    await press("Change");
    type("Every other day", field("The line"));
    set({ meetings: [meeting({ endedAt: NOW, leaderId: undefined })] });
    expect(list("Not added yet")[0]).toContain("Every other day");
    fireEvent.click(screen.getByRole("link", { name: "Go to the line" }));
    expect(router.state.location.pathname).toBe("/meetings/past/m1");
    expect(field("The line").value).toBe("Every other day");
    await act(async () => void (await router.navigate("/meetings/now")));
    await press("Let go of it");
    expect(screen.queryByRole("list", { name: "Not added yet" })).toBeNull();
  });

  it("that was typed as a Decision when the Meeting ended can still go in as one", async () => {
    set({ dealt: [{ meeting: "m1", key: "b", text: "", isWordless: true }], items: ITEMS.filter(({ key }) => key !== "b") });
    show(mia);
    type("We talk to Grandma", field("What did we decide?"));
    set({ meetings: [meeting({ endedAt: NOW, leaderId: undefined })] });
    await press("Add it as a Decision");
    expect(calls("addLine")).toEqual([expect.objectContaining({ place: "b", kind: "decision", text: "We talk to Grandma" })]);
    expect(agenda.lines).toHaveLength(1);
  });

  it("that is refused as a Minute can go in as a Decision, and is not called on its way", async () => {
    show(mia);
    set({ failure: new ConvexError("The Family keeps no words of this, so nothing is written under it but a Decision") });
    type("We talk to Grandma");
    await enter();
    set({ meetings: [meeting({ current: END, step: 3 })], connection: { isWebSocketConnected: false, connectionRetries: 2 } });
    expect(text()).not.toMatch(/on its way|is sent as soon as/);
    expect(text()).toContain("No connection. What you see here may be out of date.");
    await press("Add it as a Decision", screen.getByRole("list", { name: "Not added yet" }));
    expect(calls("addLine").at(-1)).toEqual(expect.objectContaining({ kind: "decision", text: "We talk to Grandma" }));
    expect(list("What we decided")).toEqual(["We talk to GrandmaWho feeds the catMake a Task"]);
  });

  it("that was typed in a Meeting before is not lost when somebody types in the next one", async () => {
    show(mia);
    type("One more thing");
    set({ meetings: [meeting({ endedAt: NOW - MINUTE, leaderId: undefined }), meeting({ id: "m2", startedAt: NOW, current: "c" })] });
    expect(list("Not added yet")[0]).toContain("One more thing");
    type("June is hot");
    type("June is hot!");
    expect(field().value).toBe("June is hot!");
    expect(list("Not added yet")).toHaveLength(1);
    expect(list("Not added yet")[0]).toContain("One more thing");
    await press("Try again");
    expect(agenda.lines).toEqual([expect.objectContaining({ meeting: "m1", place: "b", text: "One more thing" })]);
    expect(field().value).toBe("June is hot!");
  });

  it("of what the Family keeps no words of does not become a Decision by Enter", async () => {
    show(mia);
    type("She said something sad");
    set({ dealt: [{ meeting: "m1", key: "b", text: "", isWordless: true }], items: ITEMS.filter(({ key }) => key !== "b") });
    const input = field("What did we decide?");
    await enter(input);
    expect(calls("addLine")).toEqual([]);
    expect(input.value).toBe("She said something sad");
    expect(alerts()).toEqual(["We keep no words of this. Is it a Decision? Then press \"Add it as a Decision\"."]);
    await press("Add it as a Decision");
    expect(calls("addLine")).toEqual([expect.objectContaining({ kind: "decision", text: "She said something sad" })]);
  });

  it("waits, as it is typed, for a look at another page", async () => {
    const router = show(mia);
    type("Every second day");
    await act(async () => void (await router.navigate("/more")));
    await act(async () => void (await router.navigate("/meetings/now")));
    expect(field().value).toBe("Every second day");
  });
});

describe("a past Meeting", () => {
  beforeEach(() => set(past));
  const open = async (viewer = mia) => {
    const router = show(viewer, "/meetings/past/m1");
    await press("Show: What we talked about");
    return router;
  };

  it("shows what was decided first, and the rest behind a button, with no name", async () => {
    show(mia, "/meetings/past/m1");
    expect(text()).toContain("Sunday, January 3");
    expect(list("What we decided")).toEqual(["We take turnsWho walks the dog"]);
    expect(text()).not.toMatch(/Mornings are hard|Marlowe/);
    await press("Show: What we talked about");
    expect(screen.getAllByRole("heading", { level: 3 }).map((one) => one.textContent)).toEqual(["Screens at dinner", "Who walks the dog"]);
    expect(written()).toEqual(["Mornings are hard", "DecisionWe take turns"]);
    expect(text()).not.toMatch(/Marlowe/);
    expect(screen.getByRole("link", { name: /Back to.*Meetings/ })).toHaveAttribute("href", "/meetings");
  });

  it("is only read by a Child, who learns whom to tell", async () => {
    await open(theo);
    for (const name of ["Change a line", "Keep no words of this", "Put it back on the agenda", "Delete it for good"]) expect([name, has(name)]).toEqual([name, false]);
    expect(text()).toContain("If something should not stay here, tell a Parent: a Parent can change or delete it.");
  });

  it("is changed by a Parent: a line, the words of one, and one that was not talked about", async () => {
    await open(dana);
    await press("Change a line");
    await press("Change", screen.getByText("Mornings are hard").closest("li")!);
    type("Mornings", field("The line"));
    await press("Save");
    expect(written()[0]).toMatch(/^Mornings/);
    await press("Put it back on the agenda");
    expect(calls("bringBack")).toEqual([{ meeting: "m1", item: "p" }]);
    confirm.mockReturnValue(false);
    await press("Keep no words of this");
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("The Backups of the app still have it for up to 30 nights."));
    expect(calls("keepNoWords")).toEqual([]);
    confirm.mockReturnValue(true);
    await press("Keep no words of this");
    expect(screen.getAllByRole("heading", { level: 3 }).map((one) => one.textContent)).toEqual(["Something we talked about"]);
    expect(list("What we decided")).toEqual(["We take turnsSomething we talked about"]);
  });

  it("that somebody played with is undone after a yes, and all of it is on the agenda again", async () => {
    const router = show(dana, "/meetings/past/m1");
    confirm.mockReturnValue(false);
    await press("Put everything back on the agenda");
    expect(calls("remove")).toEqual([]);
    confirm.mockReturnValue(true);
    await press("Put everything back on the agenda");
    expect(calls("remove")).toEqual([{ meeting: "m1", keepsItems: true }]);
    expect(router.state.location.pathname).toBe("/meetings");
    expect(text()).toContain("The Meeting is deleted, and what it was about is on the agenda again.");
    expect(text()).toContain("Screens at dinner");
  });

  it("is deleted for good after a yes that says what the Backups keep", async () => {
    const router = show(dana, "/meetings/past/m1");
    await press("Delete it for good");
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("The Backups of the app still have it for up to 30 nights."));
    expect(calls("remove")).toEqual([{ meeting: "m1", keepsItems: false }]);
    expect(router.state.location.pathname).toBe("/meetings");
    expect(text()).not.toMatch(/Screens at dinner/);
  });

  it("takes only its own line that is being changed along when it is deleted, and that one only once it is gone", async () => {
    const other = { ...past.meetings[0], id: "m0", startedAt: past.meetings[0].startedAt - 7 * 24 * 60 * MINUTE };
    set({ meetings: [...past.meetings, other], lines: [...past.lines, line("line-old", "We sing more", { meeting: "m0", place: IMPROVE })] });
    const change = async (id: string, said: string, to: string) => {
      const router = show(dana, `/meetings/past/${id}`);
      await press("Show: What we talked about");
      await press("Change a line");
      await press("Change", screen.getByText(said).closest("li")!);
      type(to, field("The line"));
      return router;
    };
    // Its own, and it could not be deleted.
    const own = await change("m1", "Mornings are hard", "Mornings");
    set({ failure: new ConvexError("This Meeting is under way. End it first") });
    await press("Delete it for good");
    expect(field("The line").value).toBe("Mornings");
    await press("Delete it for good");
    expect(own.state.location.pathname).toBe("/meetings");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    cleanup();
    // That of another one.
    set({ meetings: [...past.meetings, other], dealt: past.dealt, lines: [...past.lines, line("line-old", "We sing more", { meeting: "m0", place: IMPROVE })] });
    const router = await change("m0", "We sing more", "We sing much more");
    await act(async () => void (await router.navigate("/meetings/past/m1")));
    await press("Delete it for good");
    await act(async () => void (await router.navigate("/meetings/past/m0")));
    expect(field("The line").value).toBe("We sing much more");
  });

  it("is asked for no more while it is being deleted, so that no error shows in between", async () => {
    show(dana, "/meetings/past/m1");
    holdLine();
    await press("Delete it for good");
    set({ asked: [] });
    expect(agenda.asked).not.toContain("familyMeeting:record");
    expect(text()).toContain("Deleting…");
  });

  it("stays when it could not be deleted, and says why", async () => {
    show(dana, "/meetings/past/m1");
    set({ failure: new ConvexError("This Meeting is under way. End it first") });
    await press("Delete it for good");
    expect(alerts()).toEqual(["This Meeting is under way. End it first"]);
  });

  it("that is no more says so", () => {
    show(mia, "/meetings/past/m9");
    expect(text()).toContain("There is no such Meeting");
  });
});

// The last ones: the browser does not ask again once somebody signed out.
describe("a sign-out", () => {
  it("asks about a line that is not sent, and leaves nothing of it behind", async () => {
    const router = show(mia);
    holdLine(true);
    type("Bananas");
    await enter();
    await act(async () => void (await router.navigate("/more")));
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    await press("Sign out");
    expect(screen.getByText(/What you wrote about the Family Meeting is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe("/meetings/now");
    expect(leftBehind(document.title, router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/Bananas/);
    await press("Sign out");
    await press("Sign out and lose it");
    expect(signOut).toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/Bananas/);
  });
});
