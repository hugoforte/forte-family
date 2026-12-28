import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { END, IMPROVE } from "../../convex/lib/familyMeetingRules";
import type { OfMeetings, StoredAction, StoredLine, StoredMeeting } from "../test/heldMeeting";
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
const DAY = 24 * 60 * MINUTE;
const TODAY = Date.UTC(2027, 0, 10) / DAY;
const PAGE = "/meetings/parents";

const button = (name: string | RegExp, within_: HTMLElement = document.body) => within(within_).getByRole("button", { name });
const has = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
const press = (name: string | RegExp, within_?: HTMLElement) => act(async () => void fireEvent.click(button(name, within_)));
const follow = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("link", { name })));
const field = (name = "Write it down") => screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const list = (name: string) => screen.queryAllByRole("list", { name }).flatMap((ul) => [...ul.children].map((li) => li.textContent));
const row = (said: string) => screen.getByText(said).closest("li")!;
const at = () => document.querySelector(".meeting-item")?.textContent;
const h1 = () => screen.getByRole("heading", { level: 1 });
const calls = (name: string) => agenda.calls.filter(([called]) => called === `parentsMeeting:${name}`).map(([, args]) => args);
const text = () => document.querySelector("main")!.textContent!;
const later = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const isCovered = () => h1().textContent === "Meetings" && has("Show it") && !/Parents|bedtime|Kim/.test(document.body.textContent!);
const hide = () => {
  const spy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  // No act: it is covered before the browser goes on.
  document.dispatchEvent(new Event("visibilitychange"));
  spy.mockRestore();
};

function show(viewer = dana, path: string | { pathname: string; state: unknown } = PAGE) {
  agenda.viewer = viewer;
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}
async function open(at?: string, viewer = dana) {
  const router = show(viewer, { pathname: PAGE, state: at && { at } });
  await press("Show it");
  return router;
}

const ITEMS = [
  stored("a", "Movie on Friday", { addedBy: "mia" }),
  stored("b", "About bedtime", { addedBy: "mia", shownTo: "parents" }),
  stored("c", "Money for the trip", { addedBy: "kim", shownTo: "parents" }),
];
const meeting = (over: Partial<StoredMeeting> = {}): StoredMeeting => ({ id: "p2", startedAt: NOW - 24 * MINUTE, lastChangeAt: NOW - MINUTE, leaderId: "dana", current: "b", step: 2, ...over });
const line = (key: string, said: string, over: Partial<StoredLine> = {}): StoredLine => ({ meeting: "p2", place: "b", key, kind: "minute", text: said, addedBy: "kim", version: 1, ...over });
const action = (id: string, title: string, over: Partial<StoredAction> = {}): StoredAction => ({ id, meeting: "p1", line: "line-old", title, ownerId: "dana", ...over });
const past: OfMeetings = {
  meetings: [meeting({ id: "p1", startedAt: NOW - 7 * DAY, lastChangeAt: NOW - 7 * DAY, endedAt: NOW - 7 * DAY, leaderId: undefined, current: END })],
  dealt: [{ meeting: "p1", key: "x", text: "Screens at bedtime", addedBy: "kim" }],
  lines: [line("line-old", "Kim reads up on it", { meeting: "p1", place: "x", kind: "decision" })],
  actions: [action("t1", "Read up on screens", { assigneeId: "kim" })],
};
const running: OfMeetings = { meetings: [...past.meetings, meeting()], dealt: past.dealt, lines: [...past.lines, line("line-one", "Half an hour later")], actions: past.actions };
const NOTHING: OfMeetings = { meetings: [], dealt: [], lines: [], actions: [] };

let logged: ReturnType<typeof vi.spyOn>;
let confirm: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  signOut.mockReset();
  startAgenda(ITEMS, { parents: running });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a Child", () => {
  const pageAt = (path: Parameters<typeof show>[1]) => {
    show(theo, path);
    const html = document.body.innerHTML;
    cleanup();
    return html;
  };

  it("has the page of an address that never was, and asks the server nothing", () => {
    const never = pageAt("/meetings/nothing");
    expect(never).toContain("Page not found");
    expect(pageAt(PAGE)).toBe(never);
    expect(pageAt({ pathname: PAGE, state: { at: "now" } })).toBe(never);
    expect(pageAt({ pathname: PAGE, state: { at: "p1" } })).toBe(never);
    expect(agenda.asked.filter((name) => name.startsWith("parentsMeeting"))).toEqual([]);
  });

  it.each(["/meetings", "/meetings/now", "/", "/more"])("has the same page %s, whether or not there is one", async (path) => {
    const all = async () => {
      show(theo, path);
      for (const fold of screen.queryAllByRole("button", { name: /^Show: / })) await act(async () => void fireEvent.click(fold));
      const html = document.body.innerHTML;
      cleanup();
      return html;
    };
    const during = await all();
    set({ parents: NOTHING });
    expect(await all()).toBe(during);
    expect(during).not.toMatch(/Parents.{0,6} Meeting|meetings\/parents/);
    expect(agenda.asked.filter((name) => name.startsWith("parentsMeeting"))).toEqual([]);
  });

  it("goes from the Reminder of the Family Meeting to the agenda, as a Parent does", () => {
    for (const viewer of [theo, dana]) {
      expect(show(viewer, "/meetings/today").state.location.pathname).toBe("/meetings");
      cleanup();
    }
  });

  it("who opens a past one by its ID reads that there is none", () => {
    show(theo, "/meetings/past/p1");
    expect(text()).toContain("There is no such Meeting");
  });
});

describe("the way there", () => {
  it("is for a Parent, behind the button “For the Parents first”, the same whatever is there", async () => {
    show(dana, "/meetings");
    const closed = document.body.innerHTML;
    expect(closed).not.toMatch(/Parents.{0,6} Meeting/);
    await press("Show: For the Parents first");
    const opened = document.body.innerHTML;
    set({ parents: NOTHING });
    expect(document.body.innerHTML).toBe(opened);
    await follow("Parents' Meeting");
    expect(isCovered()).toBe(true);
  });

  it("is neither on the page of the Family Meeting nor on Home", () => {
    for (const path of ["/", "/more", "/meetings/now", "/tasks"]) {
      show(dana, path);
      expect(document.body.textContent).not.toMatch(/Parents.{0,6} Meeting/);
      cleanup();
    }
  });
});

describe("the page is closed", () => {
  it("for whoever comes there by any of its pages, and the server is asked nothing yet", () => {
    for (const state of [undefined, { at: "now" }, { at: "p1" }]) {
      show(dana, { pathname: PAGE, state });
      expect(isCovered()).toBe(true);
      cleanup();
    }
    expect(agenda.asked.filter((name) => name.startsWith("parentsMeeting"))).toEqual([]);
  });

  it("at once when it is out of sight, with what was typed kept behind it", async () => {
    await open("now");
    expect(at()).toBe("About bedtime");
    type("Read to them first");
    hide();
    expect(isCovered()).toBe(true);
    expect(document.body.innerHTML).not.toContain("Read to them first");
    expect(document.activeElement).toBe(h1());
    await press("Show it");
    expect(field().value).toBe("Read to them first");
    expect(document.activeElement).toBe(h1());
  });

  it("when the browser puts it aside", async () => {
    await open("now");
    window.dispatchEvent(new Event("pagehide"));
    expect(isCovered()).toBe(true);
  });

  it("after ten minutes without a touch, and each touch begins them anew", async () => {
    await open("now");
    await later(10 * MINUTE);
    expect(isCovered()).toBe(true);
    await press("Show it");
    await later(9 * MINUTE);
    for (const touch of ["pointerdown", "keydown", "scroll"]) {
      fireEvent(document.querySelector("main")!, new Event(touch));
      await later(9 * MINUTE);
      expect(isCovered()).toBe(false);
    }
    await later(MINUTE);
    expect(isCovered()).toBe(true);
  });

  it("again for whoever comes back from another page, also from a Task that came of it", async () => {
    const router = await open("now");
    await act(async () => void (await router.navigate("/tasks")));
    await act(async () => void (await router.navigate(-1)));
    expect(isCovered()).toBe(true);
    await press("Show it");
    expect(at()).toBe("About bedtime");
  });

  it("and says nothing of it in the title of the tab, the address, the history or the log", async () => {
    const title = document.title;
    const router = await open("now");
    type("Read to them first");
    await press("Add it");
    await follow("Back to Meetings");
    await press("Show: Past Meetings");
    await follow("Sunday, January 3");
    expect(document.title).toBe(title);
    expect(router.state.location).toMatchObject({ pathname: PAGE, search: "", hash: "", state: { at: "p1" } });
    expect(leftBehind(router.state.location, history.state, { ...localStorage }, { ...sessionStorage }, logged.mock.calls)).not.toMatch(/bedtime|Read|Kim|Parents/);
  });
});

describe("the first page", () => {
  it("says what waits, what the last one came to, and who reads it", async () => {
    set({ parents: past });
    await open();
    expect(h1().textContent).toBe("Parents' Meeting");
    expect(list("What waits for it")).toEqual(["About bedtimeFrom Mia Marlowe", "Money for the tripFrom Kim Marlowe"]);
    expect(list("Still open")).toEqual(["Read up on screens"]);
    expect(list("Who reads it")).toEqual([
      "Every Parent, all of it, also who becomes a Parent later.",
      "No Child. The app tells no Child that there is such a Meeting.",
      "Whoever holds this device while you are signed in. Sign out before you hand it over.",
      "This page closes by itself once you look at something else, and after ten minutes without a touch.",
    ]);
    expect(screen.getByRole("link", { name: "Back to Meetings" })).toHaveAttribute("href", "/meetings");
  });

  it("starts one, which goes through what is for the Parents and nothing else, at one address", async () => {
    set({ parents: NOTHING });
    const router = await open();
    await press("Start the Meeting");
    // It has no week ahead, so nothing is said of the day.
    expect(calls("start")).toEqual([{}]);
    expect(router.state.location).toMatchObject({ pathname: PAGE, state: { at: "now" } });
    expect(list("The agenda")).toEqual(["About bedtimeFrom Mia Marlowe · We are here", "Money for the trip", "How we improve as a family", "The end"]);
    await press("We talked about it");
    await press("We talked about it");
    expect(at()).toBe("How we improve as a family");
    await press("Next");
    await press("End the Meeting");
    expect(text()).toContain("The Meeting is over.");
    await follow("What we wrote down");
    expect(router.state.location.state).toEqual({ at: agenda.parents.meetings[0].id });
    // Of the Family Meeting nothing was touched, and a Child still has what they wrote.
    expect(agenda.meetings).toEqual([]);
    expect(agenda.items.map(({ key }) => key)).toEqual(["a", "b"]);
    expect(agenda.calls.every(([name]) => name.startsWith("parentsMeeting:"))).toBe(true);
  });

  it("begins at its top, and so does each page of it but after a step back", async () => {
    const router = await open();
    vi.mocked(window.scrollTo).mockClear();
    await follow("Go to the Meeting");
    expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    await act(async () => void (await router.navigate(-1)));
    expect(screen.getByRole("heading", { level: 2, name: "What waits for it" })).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalledOnce();
  });

  // All of them have one address, and the browser's own step back still goes through them.
  it("is where a step back leads from each page of it", async () => {
    const router = await open();
    const back = () => act(async () => void (await router.navigate(-1)));
    await press("Show: Past Meetings");
    await follow("Sunday, January 3");
    expect(text()).toContain("What we decided");
    await follow("Back to Meetings");
    expect(text()).toContain("What waits for it");
    await back();
    expect(text()).toContain("What we decided");
    await back();
    expect(text()).toContain("What waits for it");
    expect(router.state.location.pathname).toBe(PAGE);
  });
});

describe("what a Child wrote for the Parents", () => {
  const NOTE = "It stays under “For the Parents first”, so whoever wrote it does not see that you talked about it. Take it off there once you told them.";

  it("says who it is from, and that it stays where it is", async () => {
    await open("now");
    expect(text()).toContain(`From Mia Marlowe. ${NOTE}`);
    await press(/^Money for the trip/);
    expect(at()).toBe("Money for the trip");
    expect(text()).not.toContain(NOTE);
  });

  it("says of what was taken out of the Family Meeting that an Agent put it there, and not whose", async () => {
    startAgenda([stored("a-agent", "Pick a movie", { addedBy: "mia", shownTo: "parents", status: "apart" })]);
    await open();
    expect(list("What waits for it")).toEqual(["Pick a movieAn Agent put this on the agenda."]);
  });

  it("says so also before it was talked about, where a Parent keeps no words of it", async () => {
    startAgenda([...ITEMS, stored("d", "Loud music", { addedBy: "kim", shownTo: "parents", status: "apart" })], { parents: running });
    await open("now");
    for (const name of [/^About bedtime/, /^Loud music/]) {
      await press(name);
      await press("Options");
      expect(text()).toContain("Its lines are deleted, and Decisions stay, with their Tasks.");
      confirm.mockReturnValueOnce(false);
      await press("Keep no words of this");
      expect(confirm.mock.lastCall![0]).toMatch(/It stays under “For the Parents first”: take it off there\./);
    }
    await press(/^Money for the trip/);
    await press("Options");
    expect(text()).toContain("What it says and its lines are deleted. Decisions stay, with their Tasks.");
  });

  it("keeps no words in the Meeting, once a Parent says so, and is told apart from what is deleted", async () => {
    await open("now");
    await press("We talked about it");
    await press(/^About bedtime/);
    await press("Options");
    await press("Keep no words of this");
    expect(confirm.mock.lastCall![0]).toMatch(/^Delete for good the lines of this, and keep no words of it in this Meeting\? It stays under “For the Parents first”: take it off there\./);
    expect(confirm.mock.lastCall![0]).toContain("a Task that not every Parent sees");
    expect(at()).toBe("Something we talked about");
    expect(agenda.items.find(({ key }) => key === "b")).toMatchObject({ text: "About bedtime", version: 1 });
  });

  it("is taken out of a past Meeting, and has a name of its own once it is off the agenda", async () => {
    set({ parents: { ...past, dealt: [...past.dealt, { meeting: "p1", key: "b", text: "" }, { meeting: "p1", key: "gone", text: "" }] } });
    await open("p1");
    await press("Show: What we talked about");
    const card = (key: string) => document.querySelector<HTMLElement>(`[data-at="${key}"]`)!;
    expect(card("b").textContent).toContain("About bedtime");
    expect(card("b").textContent).toContain(NOTE);
    expect(card("gone").textContent).toContain("Something that is off the agenda");
    expect(card("gone").textContent).not.toContain(NOTE);
    expect(has("Put it back on the agenda")).toBe(false);
    await press("Take it out of this Meeting", card("b"));
    expect(card("b")).toBeNull();
    expect(agenda.items.filter(({ key }) => key === "b")).toHaveLength(1);
  });
});

describe("a Task of it", () => {
  it("is for a Parent or Anyone, and the form says that no Child sees it", async () => {
    await open("now");
    await press("Make a Task", row("Half an hour later"));
    const form = screen.getByRole("form", { name: "Make a Task" });
    expect([...within(form).getByRole("group", { name: "Who does it?" }).children].map((one) => one.textContent)).toEqual(["Anyone", "Dana", "Kim"]);
    expect(has("In a week")).toBe(true);
    expect(form.textContent).toContain("Every Parent sees the Task, and no Child. It says that Dana added it, and nothing of who wrote the line.");
    await press("Kim");
    await press("Add the Task");
    expect(calls("makeTask")).toEqual([{ meeting: "p2", line: "line-one", title: "Half an hour later", assigneeId: "kim", dueDay: TODAY + 7 }]);
  });

  it("still says that the name of a Child is in its words", async () => {
    set({ parents: { ...running, lines: [line("line-one", "Talk with Theo")] } });
    await open("now");
    await press("Make a Task", row("Talk with Theo"));
    expect(text()).toContain("There is a name in it.");
  });

  it("leads back to the page that it was opened from, which is closed", async () => {
    const router = await open("p1");
    await follow("Read up on screens");
    expect(router.state.location).toMatchObject({ pathname: "/tasks/task/t1", state: { meeting: PAGE, at: "p1" } });
    await follow("Back to Meetings");
    expect(router.state.location).toMatchObject({ pathname: PAGE, state: { at: "p1" } });
    expect(isCovered()).toBe(true);
  });
});

describe("what is typed", () => {
  it("is never on a page of the Family Meeting, and what is typed there never here", async () => {
    set({ meetings: [meeting({ id: "m1", current: "a" })] });
    const router = await open("now");
    type("Only for us");
    await act(async () => void (await router.navigate("/meetings/now")));
    expect(at()).toBe("Movie on Friday");
    expect(document.body.innerHTML).not.toContain("Only for us");
    expect(field().value).toBe("");
    type("For all of us");
    await act(async () => void (await router.navigate(PAGE, { state: { at: "now" } })));
    await press("Show it");
    expect(field().value).toBe("Only for us");
    expect(document.body.innerHTML).not.toContain("For all of us");
  });

  it.each([
    ["in the form of a line", async () => (await press("Change a line"), await press("Change", row("Half an hour later"))), "The line"],
    ["in the form of a Task", async () => await press("Make a Task", row("Half an hour later")), "What is to do?"],
  ])("%s is not on the page of the Family Meeting either, and waits here", async (_, openForm, name) => {
    set({ meetings: [meeting({ id: "m1", current: "a" })] });
    const router = await open("now");
    await openForm();
    fireEvent.change(field(name), { target: { value: "Only for us" } });
    await act(async () => void (await router.navigate("/meetings/now")));
    expect(at()).toBe("Movie on Friday");
    expect(document.body.textContent).not.toMatch(/Only for us|Half an hour later/);
    expect(screen.getAllByRole("textbox").map((one) => (one as HTMLTextAreaElement).value)).toEqual([""]);
    await act(async () => void (await router.navigate(PAGE, { state: { at: "now" } })));
    await press("Show it");
    expect(field(name).value).toBe("Only for us");
  });

  it("is asked about at a sign-out, which says nothing of a Parents' Meeting", async () => {
    const router = await open("now");
    holdLine(true);
    type("Only for us");
    await press("Add it");
    await act(async () => void (await router.navigate("/more")));
    await press("Sign out");
    expect(screen.getByText(/What you wrote about a Meeting is not saved\./)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Parents.{0,6} Meeting|the Parents|Only for us/);
    await press("Go back to it");
    expect(router.state.location).toMatchObject({ pathname: PAGE, state: { at: "now" } });
    expect(isCovered()).toBe(true);
    await press("Sign out");
    await press("Sign out and lose it");
    expect(signOut).toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/Only for us/);
  });

  it("and so is a change that is on its way, to which the way back leads", async () => {
    const router = await open("now");
    holdLine(true);
    await press("We talked about it");
    await act(async () => void (await router.navigate("/more")));
    await press("Sign out");
    expect(screen.getByText(/A change in Meetings is not saved\./)).toBeInTheDocument();
    await press("Go back to it");
    expect(router.state.location.pathname).toBe(PAGE);
  });

  it("for one that is over waits for whoever wrote it", async () => {
    await open("now");
    type("Only for us");
    set({ parents: { ...running, meetings: [meeting({ endedAt: NOW, leaderId: undefined })] } });
    expect(list("Not added yet").join()).toContain("Only for us");
  });
});

describe("a past one", () => {
  it("is read by every Parent, who can change it, and says so", async () => {
    set({ parents: past });
    await open("p1", kim);
    expect(h1().textContent).toBe("Parents' Meeting");
    expect(list("What we decided")).toEqual(["Kim reads up on itScreens at bedtime"]);
    expect(text()).toContain("Every Parent can read and change what is here, also who becomes one later. No Child can.");
  });

  it.each([
    ["Put everything back on the agenda", "The Meeting is deleted, and what it was about is on the agenda again."],
    ["Delete it for good", "The Meeting is deleted."],
  ])("goes with “%s”, which the first page says, and never the page of the agenda", async (name, said) => {
    set({ parents: past });
    const router = await open("p1");
    await press(name);
    expect(router.state.location.state ?? null).toBeNull();
    expect(h1().textContent).toBe("Parents' Meeting");
    expect(text()).toContain(said);
    await act(async () => void (await router.navigate("/meetings")));
    expect(document.body.textContent).not.toContain("The Meeting is deleted");
    await act(async () => void (await router.navigate(PAGE)));
    await press("Show it");
    expect(text()).not.toContain("The Meeting is deleted");
  });

  it("counts nothing, and names no Child but as the author of an Item", async () => {
    set({ parents: { ...past, lines: [...past.lines, line("line-two", "It went well", { meeting: "p1", place: IMPROVE, addedBy: "dana" })] } });
    await open("p1");
    await press("Show: What we talked about");
    expect(text()).not.toMatch(/Mia|Theo|\b\d+ (Minutes|Decisions|Tasks|times)\b/);
    expect(mia.role).toBe("child");
  });
});
