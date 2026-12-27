// What a Child does in the Calendar, in the whole app, by the clock of New York: which
// button asks a Parent and which does it at once, what the app is asked for, and what the
// Child reads of their questions afterwards. Who may do what is decided by the backend
// (convex/calendarWishes.test.ts). All Events are made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROPOSAL_ANSWERED } from "../../convex/lib/accessRules";
import { copiesOf, withoutAge } from "../test/calendars";
import { leftBehind } from "../test/leftBehind";

const state = vi.hoisted(() => ({
  viewer: undefined as unknown,
  // Each query's answer, by its name. One that is not here loads.
  answers: {} as Record<string, unknown>,
  events: {} as Record<string, unknown>,
  changes: {} as Record<string, unknown>,
  calls: [] as [string, unknown][],
  // What the next mutations give, or an error.
  results: [] as unknown[],
  answer: null as Promise<void> | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
}));

const listeners = vi.hoisted(() => new Set<() => void>());
const useLive = () => {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
};
const refresh = () => act(async () => listeners.forEach((again) => again()));

type Query = Parameters<typeof getFunctionName>[0];
function answerOf(query: Query, args: { changeId?: string; eventId?: string }): unknown {
  const name = getFunctionName(query);
  if (name === "members:viewer") return state.viewer;
  if (name === "calendar:event") return state.events[args.eventId!];
  return name === "calendar:change" ? state.changes[args.changeId!] : state.answers[name];
}
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useAction: () => vi.fn(),
  useQuery: (query: Query, args: object) => {
    useLive();
    const answer = answerOf(query, args);
    if (answer instanceof Error) throw answer;
    return answer;
  },
  useQueries: (queries: Record<string, { query: Query; args: object }>) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answerOf(query, args)]));
  },
  useMutation: (mutation: Query) => async (args: unknown) => {
    const name = getFunctionName(mutation);
    if (!name.startsWith("calendar:")) return null;
    state.calls.push([name, args]);
    await state.answer;
    const result = state.results.shift();
    if (result instanceof Error) throw result;
    return result ?? null;
  },
  useConvexConnectionState: () => state.connection,
}));
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: vi.fn() }) }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

const { default: App } = await import("../App");

const NY = "America/New_York";
const day = (date: string) => Date.parse(`${date}T00:00Z`) / 86_400_000;
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00-05:00`);
const NOW = at("2027-01-06", "15:10");
const MONDAY = day("2027-01-04");
const read = { lastReadAt: NOW - 4 * 60_000, freshUntil: NOW + 60 * 60_000, readFrom: MONDAY - 35, readTo: MONDAY + 400 };
const FAMILY = { _id: "fam", name: "Family", color: "teal", ...read };
const MEMBERS = [
  { _id: "dana", name: "Dana Marlowe", role: "parent" },
  { _id: "theo", name: "Theo Marlowe", role: "child" },
];
const CALENDAR = { _id: "fam", name: "Family", color: "teal", seenBy: "everyone", readFrom: read.readFrom, readTo: read.readTo, waits: "forOthers" };
const told = (over: object = {}) => ({ title: "Dentist", place: "12 Example Street", notes: undefined, allDay: false, firstDay: day("2027-01-12"), lastDay: day("2027-01-12"), startAt: at("2027-01-12", "16:00"), endAt: at("2027-01-12", "17:00"), startZone: NY, endZone: NY, who: [], ...over });
// One on the Family's calendar, which waits for a Parent whole, or Theo's own.
const put = (_id: string, { waits = "everything", memberIds = [], ...edit }: { waits?: string; memberIds?: string[]; mayChange?: boolean; version?: string } = {}, over: object = {}) =>
  void (state.events[_id] = {
    _id,
    isBusy: false,
    isCut: false,
    ...told(),
    edit: { version: "v1", mayChange: true, isOccurrence: false, memberIds, timeZone: NY, ...edit, calendar: { ...CALENDAR, waits } },
    calendars: [{ _id: "fam", name: "Family", color: "teal", seenBy: "everyone" }],
    ...over,
  });
const wish = (_id: string, over: object = {}) => ({
  _id,
  at: NOW - 5 * 60_000,
  status: "pending",
  summary: "Change an Event for the whole Family",
  ask: "change",
  calendar: { _id: "fam", name: "Family", color: "teal", seenBy: "everyone" },
  stands: "open",
  eventId: "e1",
  now: told(),
  then: told({ place: "Mill Park" }),
  isOccurrence: false,
  ...over,
});
const putWishes = (...wishes: object[]) => void (state.answers["calendar:wishes"] = wishes);

type At = string | { pathname: string; state: unknown };
function show(address: At) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [address] });
  render(<RouterProvider router={router} />);
  return router;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const main = () => within(screen.getByRole("main"));
const names = (role: "button" | "link") => main().queryAllByRole(role).map((el) => el.getAttribute("aria-label") ?? el.textContent);
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const pick = (name: string) => fireEvent.click(field(name));
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const said = (role: "alert" | "status") => screen.queryAllByRole(role).flatMap((el) => el.textContent || []);
const here = ({ state: { location } }: ReturnType<typeof show>) => `${location.pathname}${location.search}`;
const goTo = (router: ReturnType<typeof show>, to: string) => act(async () => void router.navigate(to));
const become = async (changes: Record<string, unknown>) => {
  Object.assign(state.changes, changes);
  await refresh();
};
const textOf = (el: Element) => el.textContent!.replace(/\s+/g, " ").trim();

const ASKS = "A Parent has to say yes to this first.";
const ALONE = "This is for you alone, so no Parent has to say yes.";
const ASKED = "You asked a Parent. Their answer shows here.";

let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  localStorage.clear();
  Object.assign(state, {
    viewer: MEMBERS[1],
    answers: {
      "members:list": MEMBERS,
      "calendar:addTo": [CALENDAR],
      "calendar:isShown": true,
      "calendar:week": { calendars: withoutAge([FAMILY]), events: [], more: false },
      "calendar:copies": copiesOf([FAMILY]),
      "calendar:wishes": [],
      "chores:list": { chores: [], confirmed: [], points: [] },
    },
    events: {},
    changes: {},
    calls: [],
    results: [],
    answer: null,
    connection: { isWebSocketConnected: true, connectionRetries: 0 },
  });
  put("e1");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a new Event of a Child", () => {
  const sent = (memberIds: string[], ask?: true) => [["calendar:add", { calendarId: "fam", event: { title: "Movie", place: undefined, notes: undefined, memberIds, when: { start: { day: day("2027-01-07"), minutes: 540 }, end: { day: day("2027-01-07"), minutes: 600 }, timeZone: NY } }, ...(ask && { ask }) }]];

  it("starts as their own, and goes on the calendar at once", async () => {
    state.results.push({ changeId: "c1" });
    const router = show("/calendar/new?day=2027-01-07");
    expect([field("Theo Marlowe").checked, field("Dana Marlowe").checked, screen.queryByText(ALONE) !== null, names("button")]).toEqual([true, false, true, ["Add", "Cancel"]]);
    // Nothing is typed yet, so nothing is lost.
    fireEvent.click(button("Cancel"));
    expect(confirmed).not.toHaveBeenCalled();
    await goTo(router, "/calendar/new?day=2027-01-07");
    type("What", "Movie");
    await press("Add");
    expect(state.calls).toEqual(sent(["theo"]));
    expect(said("status")).toContain("On its way to “Family”…");
    await become({ c1: { status: "sent" } });
    expect([here(router), said("status")]).toEqual(["/calendar", ["The Event was added."]]);
  });

  it("for anybody else is a question to a Parent, which the button and the line above it say before the tap", async () => {
    show("/calendar/new?day=2027-01-07");
    const says = () => [screen.queryByText(ASKS) !== null, screen.queryByText(ALONE) !== null, names("button")[0]];
    pick("Dana Marlowe");
    expect(says()).toEqual([true, false, "Ask a Parent"]);
    pick("Theo Marlowe");
    expect(says()).toEqual([true, false, "Ask a Parent"]);
    // For the whole Family.
    pick("Dana Marlowe");
    expect(says()).toEqual([true, false, "Ask a Parent"]);
    pick("Theo Marlowe");
    expect(says()).toEqual([false, true, "Add"]);
    // With somebody who leaves the Family while the form is open, it is theirs alone again.
    pick("Dana Marlowe");
    expect(says()).toEqual([true, false, "Ask a Parent"]);
    state.answers["members:list"] = [MEMBERS[1]];
    await refresh();
    expect(says()).toEqual([false, true, "Add"]);
  });

  it("that repeats goes at once up to 30 times, and is a question after that, which says why", async () => {
    show("/calendar/new?day=2027-01-07");
    const says = () => [screen.queryByText(ALONE) !== null, screen.queryByText("A Parent has to say yes to this first, because it repeats more than 30 times.") !== null, names("button")[0]];
    type("What", "Movie");
    type("Repeats", "week");
    type("It ends", "times");
    type("Times", "30");
    expect(says()).toEqual([true, false, "Add"]);
    type("Times", "31");
    expect(says()).toEqual([false, true, "Ask a Parent"]);
    state.results.push({ proposalId: "p1" });
    await press("Ask a Parent");
    expect(state.calls).toMatchObject([["calendar:add", { ask: true, event: { repeats: { every: "week", times: 31 } } }]]);
    // For others it is a question already, however often it repeats.
    cleanup();
    show("/calendar/new?day=2027-01-07");
    type("Repeats", "week");
    type("It ends", "times");
    type("Times", "31");
    pick("Dana Marlowe");
    expect(screen.getByText(ASKS)).toBeInTheDocument();
  });

  it("is a question whomever it is for, where a Parent has it so", () => {
    state.answers["calendar:addTo"] = [{ ...CALENDAR, waits: "everything" }];
    show("/calendar/new");
    expect([screen.queryByText(ASKS) !== null, names("button")[0]]).toEqual([true, "Ask a Parent"]);
  });

  it("leads to the list of their questions once it is asked, which says so once", async () => {
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    state.results.push({ proposalId: "p1" });
    const router = show("/chores");
    await goTo(router, "/calendar/new?day=2027-01-07");
    type("What", "Movie");
    pick("Theo Marlowe");
    await press("Ask a Parent");
    expect(button("Asking…")).toHaveAttribute("aria-disabled", "true");
    // It goes to no calendar yet.
    expect(said("status").join()).not.toContain("On its way");
    await press("Asking…");
    expect(state.calls).toEqual(sent([], true));
    putWishes(wish("p1", { ask: "add", eventId: undefined, now: undefined, then: told({ title: "Movie" }) }));
    await act(async () => done());
    expect([here(router), screen.getByText(ASKED) === document.activeElement]).toEqual(["/calendar/asked", true]);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Movie");
    expect(router.state.location.state).toBeNull();
    // The form is closed, with nothing to lose, and a step back leads past it.
    await act(async () => void router.navigate(-1));
    expect(here(router)).toBe("/chores");
    await goTo(router, "/calendar");
    expect(screen.queryByText(/not added yet/)).toBeNull();
    await goTo(router, "/calendar/asked");
    expect(screen.queryByText(ASKED)).toBeNull();
    expect(leftBehind(router.state, document.title, { ...localStorage }, { ...sessionStorage }, window.history.state)).not.toContain("Movie");
  });

  it("takes nobody from another page when the question arrives", async () => {
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    state.results.push({ proposalId: "p1" });
    const router = show("/calendar/new");
    type("What", "Movie");
    pick("Dana Marlowe");
    await press("Ask a Parent");
    await goTo(router, "/chores");
    await act(async () => done());
    expect(here(router)).toBe("/chores");
    await goTo(router, "/calendar/new");
    expect(field("What").value).toBe("");
  });

  it("stays as it was typed when it could not be asked", async () => {
    state.results.push(new ConvexError("No Parent sees this calendar."));
    const router = show("/calendar/new");
    type("What", "Movie");
    pick("Dana Marlowe");
    await press("Ask a Parent");
    expect([here(router), said("alert"), field("What").value, names("button")]).toEqual(["/calendar/new", ["No Parent sees this calendar."], "Movie", ["Ask a Parent", "Cancel"]]);
  });
});

describe("an Event that is there, for a Child", () => {
  it("of their own is changed and deleted at once", async () => {
    put("e1", { waits: "forOthers", memberIds: ["theo"] });
    state.results.push({ changeId: "c1" }, { changeId: "c2" });
    const router = show("/calendar/event/e1");
    expect([names("button"), screen.queryByText(/you ask a Parent/)]).toEqual([["Delete"], null]);
    fireEvent.click(screen.getByRole("link", { name: "Change" }));
    expect(screen.getByText(ALONE)).toBeInTheDocument();
    type("Place", "Mill Park");
    await press("Save");
    await become({ c1: { status: "sent" } });
    await goTo(router, "/calendar/event/e1");
    await press("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete this Event from “Family”? A Parent can bring it back here for 30 days.");
    expect(state.calls).toEqual([
      ["calendar:edit", { eventId: "e1", version: "v1", event: { title: "Dentist", place: "Mill Park", notes: "", memberIds: ["theo"] } }],
      ["calendar:remove", { eventId: "e1", version: "v1" }],
    ]);
  });

  it("asks a Parent once it is to be for others too", async () => {
    put("e1", { waits: "forOthers", memberIds: ["theo"] });
    state.results.push({ proposalId: "p1" });
    const router = show("/calendar/event/e1/edit");
    pick("Dana Marlowe");
    expect(screen.getByText(ASKS)).toBeInTheDocument();
    await press("Ask a Parent");
    expect([state.calls, here(router), said("status")]).toEqual([
      [["calendar:edit", { eventId: "e1", version: "v1", event: { title: "Dentist", place: "12 Example Street", notes: "", memberIds: ["theo", "dana"] }, ask: true }]],
      "/calendar/asked",
      [ASKED],
    ]);
    await goTo(router, "/calendar");
    expect(screen.queryByText(/still changing an Event/)).toBeNull();
  });

  it.each([
    ["changed", "/calendar/event/e1/edit", "Ask a Parent"],
    ["deleted", "/calendar/event/e1", "Ask to delete it"],
  ])("asked to be %s takes nobody from another page", async (_, page, name) => {
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    state.results.push({ proposalId: "p1" });
    const router = show(page);
    if (name === "Ask a Parent") type("Place", "Mill Park");
    await press(name);
    await goTo(router, "/chores");
    await act(async () => done());
    expect([state.calls.length, here(router)]).toEqual([1, "/chores"]);
  });

  it("is a Parent's to delete, whatever a Child asked", () => {
    state.viewer = MEMBERS[0];
    put("e1", { waits: "nothing" });
    putWishes(wish("p1"));
    show("/calendar/event/e1");
    expect([names("button"), screen.queryByText(/ask a Parent/)]).toEqual([["Delete"], null]);
  });

  it("asks a Parent for each change to another's, by how the Event stands now", async () => {
    const router = show("/calendar/event/e1");
    expect(screen.getByText("To change or delete this Event, you ask a Parent.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Change" }));
    expect(names("button")).toEqual(["Ask a Parent", "Cancel"]);
    await goTo(router, "/calendar");
    // One that was theirs until a Parent changed it, while the form is open.
    put("e2", { waits: "forOthers", memberIds: ["theo"] });
    await goTo(router, "/calendar/event/e2/edit");
    expect(names("button")).toContain("Save");
    put("e2", { waits: "everything", memberIds: ["theo"], version: "v2" });
    await refresh();
    expect(names("button")).toContain("Ask a Parent");
  });

  it("asks a Parent to delete another's, and leads to the list", async () => {
    state.results.push({ proposalId: "p1" });
    const router = show("/calendar/event/e1");
    confirmed.mockReturnValueOnce(false);
    await press("Ask to delete it");
    expect([confirmed.mock.lastCall, state.calls]).toEqual([["Ask a Parent to delete this Event from “Family”? It stays until a Parent says yes."], []]);
    await press("Ask to delete it");
    expect([state.calls, here(router), said("status")]).toEqual([[["calendar:remove", { eventId: "e1", version: "v1", ask: true }]], "/calendar/asked", [ASKED]]);
    // The Event is there still, and its page does not send them away again.
    await goTo(router, "/calendar/event/e1");
    expect(here(router)).toBe("/calendar/event/e1");
    // They took it back, and ask once more.
    state.results.push({ proposalId: "p2" });
    await press("Ask to delete it");
    expect(here(router)).toBe("/calendar/asked");
  });

  it("with more text than the app has can only be asked to go", () => {
    put("e1", { mayChange: false });
    show("/calendar/event/e1");
    expect([screen.queryByText("To delete this Event, you ask a Parent.") !== null, names("button")]).toEqual([true, ["Ask to delete it"]]);
  });

  it("that they asked about already says so in place of the buttons, and only that one", async () => {
    putWishes(wish("p1", { eventId: "e2" }), wish("p2", { status: "declined" }));
    show("/calendar/event/e1");
    expect(names("button")).toEqual(["Ask to delete it"]);
    putWishes(wish("p1"));
    await refresh();
    expect([names("button"), screen.queryByText("You asked a Parent about this Event. It waits for their answer.") !== null]).toEqual([[], true]);
    expect(screen.getByRole("link", { name: "See what you asked for" })).toHaveAttribute("href", "/calendar/asked");
    // Without that answer the page stands as before.
    state.answers["calendar:wishes"] = new Error("Server Error");
    await refresh();
    expect(names("button")).toEqual(["Ask to delete it"]);
  });
});

describe("the way to what they asked for", () => {
  const link = (name: string) => screen.queryByRole("link", { name });

  it("is under the week for a Child who asked for something, also when they may ask no more", () => {
    const router = show("/calendar");
    expect([link("What you asked for"), link("What the app changed"), link("Add an Event") !== null]).toEqual([null, null, true]);
    cleanup();
    putWishes(wish("p1"));
    state.answers["calendar:addTo"] = [];
    show("/calendar");
    expect([link("What you asked for")?.getAttribute("href"), link("Add an Event")]).toEqual(["/calendar/asked", null]);
    expect(here(router)).toBe("/calendar");
  });

  it("is not there for a Parent, who asks for nothing", () => {
    state.viewer = MEMBERS[0];
    putWishes(wish("p1"));
    show("/calendar");
    expect([link("What you asked for"), link("What the app changed") !== null]).toEqual([null, true]);
  });
});

describe("what they asked for", () => {
  const open = (...wishes: object[]) => {
    putWishes(...wishes);
    return show("/calendar/asked");
  };
  const list = () => within(screen.getByRole("list", { name: "What you asked for, the newest first" })).queryAllByRole("listitem");
  const facts = (li: Element) => [...li.querySelectorAll("dl > div")].map(textOf);
  const standing = (li: Element) => li.querySelector(":scope > p")!.textContent;

  it("has what they typed beside the Event as it is, and a way to take it back", async () => {
    const router = open(wish("p2", { ask: "delete", then: undefined, isOccurrence: true }), wish("p1"), wish("p0", { ask: "add", now: undefined, eventId: undefined, then: told({ title: undefined }) }));
    const [gone, changed, added] = list();
    expect([gone, changed, added].map((li) => textOf(li.querySelector("h2 + p")!))).toEqual(["You asked to delete it 5 min ago, only this one of a series", "You asked to change it 5 min ago", "You asked to add it 5 min ago"]);
    expect([gone, changed, added].map((li) => [textOf(li.querySelector("h2")!), standing(li)])).toEqual([
      ["Dentist", "It waits for a Parent."],
      ["Dentist", "It waits for a Parent."],
      ["No title", "It waits for a Parent."],
    ]);
    expect(facts(changed)).toEqual(["PlaceBefore: 12 Example Street After: Mill Park"]);
    expect(facts(gone)[0]).toContain("Tuesday, January 12");
    expect(within(changed).getByRole("link", { name: "Open the Event: Dentist" })).toHaveAttribute("href", "/calendar/event/e1");
    expect(within(added).queryByRole("link")).toBeNull();
    await act(async () => void fireEvent.click(within(changed).getByRole("button", { name: "Take it back: Dentist" })));
    expect(confirmed).toHaveBeenLastCalledWith("Take this back: Dentist? No Parent sees it any more. You can ask again.");
    expect([state.calls, said("status")]).toEqual([[["calendar:takeWish", { proposalId: "p1" }]], ["Taken back: Dentist."]]);
    expect(here(router)).toBe("/calendar/asked");
  });

  it("says of one that repeats how often and until when", () => {
    open(wish("p1", { ask: "add", now: undefined, eventId: undefined, then: told({ repeats: { every: "week", until: day("2027-03-30"), times: 12 } }) }));
    expect(facts(list()[0])[1]).toBe("RepeatsEvery Tuesday until March 30, 12 times");
  });

  it("says when a Parent was quicker than taking it back", async () => {
    state.results.push(new ConvexError(PROPOSAL_ANSWERED));
    open(wish("p1"));
    await press("Take it back: Dentist");
    expect(said("status")).toEqual([`Not taken back: Dentist. ${PROPOSAL_ANSWERED}`]);
  });

  it("says that nobody can say yes any more to one that is out of date", () => {
    open(wish("p2", { stands: "changed", now: told({ title: "Hygienist" }) }), wish("p1", { stands: "gone", now: undefined, then: undefined, eventId: undefined }));
    expect(list().map((li) => [textOf(li.querySelector("h2")!), standing(li), within(li).getAllByRole("button").length])).toEqual([
      ["Hygienist", "Somebody changed the Event after you asked, so nobody can say yes to this any more. Take it back, look at the Event, and ask again if you still want it.", 1],
      ["Change an Event for the whole Family", "This cannot be done any more. Take it back.", 1],
    ]);
  });

  it("says who answered, and what came of a yes", () => {
    const yes = (_id: string, write?: object, over: object = {}) => wish(_id, { status: "approved", decidedByName: "Dana Marlowe", stands: undefined, eventId: undefined, write: write && { changeId: `c-${_id}`, mayTryAgain: true, ...write }, ...over });
    open(
      wish("p1", { status: "declined", decidedByName: "Dana Marlowe", stands: undefined, eventId: undefined, now: undefined, then: undefined }),
      wish("p2", { status: "declined", stands: undefined, eventId: undefined, now: undefined, then: undefined }),
      yes("p3", { status: "waiting" }),
      yes("p4", { status: "sent" }, { ask: "add" }),
      yes("p5", { status: "sent" }),
      yes("p6", { status: "sent" }, { ask: "delete" }),
      yes("p7", { status: "failed", reason: "changed" }),
      yes("p8", { status: "notKnown" }),
      yes("p9", { status: "notKnown", mayTryAgain: false }),
      yes("p10"),
    );
    const said = "Dana Marlowe said yes.";
    expect(list().map(standing)).toEqual([
      "Dana Marlowe said no. You can ask them why.",
      "A Parent said no. You can ask them why.",
      `${said} It is on its way to the calendar…`,
      `${said} The Event is on the calendar.`,
      `${said} The Event is changed.`,
      `${said} The Event is deleted.`,
      `${said} But it was not done. Somebody else changed the Event first, so nothing was changed. Look at it as it is now.`,
      `${said} The calendar gave no answer, so nobody knows whether it has your change. Try again: it is never made twice.`,
      `${said} The calendar gave no answer, so nobody knows whether it was done.`,
      said,
    ]);
    // Nothing can be taken back once it is answered, and only one that may have been lost
    // is sent again.
    expect(names("button")).toEqual(["Try again: Dentist"]);
  });

  it("sends one again that nobody knows of", async () => {
    open(wish("p1", { status: "approved", decidedByName: "Dana", eventId: undefined, write: { changeId: "c1", status: "notKnown", mayTryAgain: true } }));
    state.results.push({ changeId: "c2" });
    await press("Try again: Dentist");
    expect([state.calls, said("status")]).toEqual([[["calendar:tryAgain", { changeId: "c1" }]], ["It is on its way to the calendar. The list says what comes of it."]]);
    state.results.push(new ConvexError("Try again later."));
    await press("Try again: Dentist");
    expect(said("status")).toEqual(["Try again later."]);
    // A second tap while it is sent does nothing.
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    await press("Try again: Dentist");
    await press("Sending…");
    expect(state.calls).toHaveLength(3);
    await act(async () => done());
  });

  it("is empty at first, and says why it is not there", () => {
    open();
    expect(screen.getByText("You asked for nothing.")).toBeInTheDocument();
    cleanup();
    state.answers["calendar:wishes"] = undefined;
    show("/calendar/asked");
    expect(said("status")).toEqual(["Loading…"]);
    cleanup();
    state.answers["calendar:wishes"] = new ConvexError("No Access to Calendar");
    show("/calendar/asked");
    expect(said("alert")).toEqual(["No Access to Calendar"]);
  });

  it("leads back to the week that it was opened from", () => {
    putWishes(wish("p1"));
    const router = show("/calendar?week=2027-01-11");
    fireEvent.click(screen.getByRole("link", { name: "What you asked for" }));
    expect(here(router)).toBe("/calendar/asked");
    expect(screen.getByRole("link", { name: "Back to Calendar" })).toHaveAttribute("href", "/calendar?week=2027-01-11");
  });
});
