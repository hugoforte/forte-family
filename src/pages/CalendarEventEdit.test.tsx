// An Event that is there, in the whole app, by the clock of New York: who may change or
// delete it, what the app is asked for, what is said when somebody else was first, and
// what a Parent can take back. What the times become is tested in
// lib/changedEvent.test.ts. All Events are made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";
import { copiesOf, withoutAge } from "../test/calendars";
import { leftBehind } from "../test/leftBehind";

type Status = { status: "waiting" | "sent" | "failed" | "notKnown"; reason?: string };

const state = vi.hoisted(() => ({
  signedIn: true,
  viewer: undefined as unknown,
  // Each query's answer, by its name. One that is not here loads.
  answers: {} as Record<string, unknown>,
  // Each Event by its id, and what became of each change by its.
  events: {} as Record<string, unknown>,
  changes: {} as Record<string, unknown>,
  calls: [] as [string, unknown][],
  // What the next mutations do: an id of a change, or an error.
  results: [] as (string | Error)[],
  // A mutation waits for this, when a test sets it.
  answer: null as Promise<void> | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  signOut: vi.fn(),
}));

// Asked again by every query on the page, as live ones are.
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
  if (name === "calendar:change") return state.changes[args.changeId!];
  const answer = state.answers[name];
  return typeof answer === "function" ? answer(args) : answer;
}
vi.mock("convex/react", () => ({
  useConvexAuth: () => {
    useLive();
    return { isLoading: false, isAuthenticated: state.signedIn };
  },
  useAction: () => vi.fn(),
  useQuery: (query: Query, args: object) => {
    useLive();
    const answer = answerOf(query, args);
    if (answer instanceof Error) throw answer;
    return answer;
  },
  // It hands an Error over rather than throwing it.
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
    return { changeId: result };
  },
  useConvexConnectionState: () => state.connection,
}));
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: state.signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

const { default: App } = await import("../App");

const NY = "America/New_York";
const day = (date: string) => Date.parse(`${date}T00:00Z`) / 86_400_000;
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00-05:00`);
const NOW = at("2027-01-06", "15:10");
const MONDAY = day("2027-01-04");
const read = { lastReadAt: NOW - 4 * 60_000, freshUntil: NOW + 60 * 60_000, readFrom: MONDAY - 35, readTo: MONDAY + 400 };
const FAMILY = { _id: "fam", name: "Family", color: "teal", ...read };
const PARENTS = { _id: "par", name: "Parents", color: "purple", ...read };
const MEMBERS = [
  { _id: "dana", name: "Dana Marlowe", role: "parent" },
  { _id: "theo", name: "Theo Marlowe", role: "child" },
];
const dana = MEMBERS[0] as unknown as Doc<"members">;

const EDIT = { version: "v1", mayChange: true, isOccurrence: false, memberIds: ["theo"], timeZone: NY, calendar: { _id: "fam", name: "Family", color: "teal", seenBy: "everyone", readFrom: read.readFrom, readTo: read.readTo } };
const DENTIST = {
  _id: "e1",
  isBusy: false,
  title: "Dentist",
  allDay: false,
  firstDay: day("2027-01-12"),
  lastDay: day("2027-01-12"),
  startAt: at("2027-01-12", "16:00"),
  endAt: at("2027-01-12", "17:00"),
  startZone: NY as string | undefined,
  endZone: NY as string | undefined,
  edit: EDIT as typeof EDIT | undefined,
  place: "12 Example Street" as string | undefined,
  notes: "Bring the card." as string | undefined,
  isCut: false,
  link: "https://calendar.example.com/e1" as string | undefined,
  who: [{ _id: "theo", name: "Theo Marlowe" }],
  calendars: [{ _id: "fam", name: "Family", color: "teal", seenBy: "everyone" }],
};
type Event = typeof DENTIST;
const put = (over: Partial<Event> = {}, edit: Partial<typeof EDIT> = {}) => {
  const e = { ...DENTIST, edit: { ...EDIT, ...edit }, ...over };
  state.events[e._id] = e;
  return e;
};
// The same Event once somebody else has changed it.
const changedBySomebody = async (over: Partial<Event> = { title: "Hygienist" }, edit: Partial<typeof EDIT> = {}) => {
  put(over, { version: "v2", ...edit });
  await refresh();
};

type At = string | { pathname: string; state: unknown };
function show(at: At = "/calendar/event/e1/edit") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const names = (role: "button" | "link") => within(screen.getByRole("main")).queryAllByRole(role).map((el) => el.getAttribute("aria-label") ?? el.textContent);
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
const said = (role: "alert" | "status") => screen.queryAllByRole(role).flatMap((el) => el.textContent || []);
const here = ({ state: { location } }: ReturnType<typeof show>) => `${location.pathname}${location.search}`;
const goTo = (router: ReturnType<typeof show>, to: string) => act(async () => void router.navigate(to));
const become = async (changes: Record<string, Status | Error>) => {
  Object.assign(state.changes, changes);
  await refresh();
};
const FIELDS = ["What", "Starts", "Ends", "Place", "Note"];
const typed = () => FIELDS.map((label) => field(label).value);
const AS_IT_IS = ["Dentist", "2027-01-12T16:00", "2027-01-12T17:00", "12 Example Street", "Bring the card."];
const asked = (over: object, eventId = "e1", version = "v1") => ["calendar:edit", { eventId, version, event: { title: "Dentist", place: "12 Example Street", notes: "Bring the card.", memberIds: ["theo"], ...over } }];
// Dana typed another place and tapped Save, and the app has it.
async function save(at?: At) {
  state.results.push("c1");
  const router = show(at);
  type("Place", "Mill Park");
  await press("Save");
  return router;
}

let logged: ReturnType<typeof vi.spyOn>;
let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  localStorage.clear();
  state.signOut.mockReset();
  Object.assign(state, {
    signedIn: true,
    viewer: dana,
    answers: {
      "members:list": MEMBERS,
      "calendar:addTo": [EDIT.calendar],
      "calendar:isShown": true,
      "calendar:week": { calendars: withoutAge([FAMILY, PARENTS]), events: [], more: false },
      "calendar:copies": copiesOf([FAMILY, PARENTS]),
      "chores:list": { chores: [], confirmed: [], points: [] },
    },
    events: {},
    changes: {},
    calls: [],
    results: [],
    answer: null,
    connection: { isWebSocketConnected: true, connectionRetries: 0 },
  });
  put();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the page of an Event", () => {
  const series = /^This is one of a series\. Here you change or delete this one alone\./;

  it("has the way to change it, and to delete it", () => {
    show("/calendar/event/e1");
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute("href", "/calendar/event/e1/edit");
    expect([names("button"), screen.queryByText(series)]).toEqual([["Delete"], null]);
  });

  it("has neither for whoever may not, and only the way to Google Calendar where there is one", () => {
    put({ edit: undefined });
    show("/calendar/event/e1");
    expect([names("button"), names("link")]).toEqual([[], ["Open in Google Calendar, in a new tab"]]);
    cleanup();
    put({ edit: undefined, link: undefined });
    show("/calendar/event/e1");
    expect([names("button"), names("link")]).toEqual([[], []]);
  });

  it("has no way to change one of which the app does not have all the text", () => {
    put({ isCut: true }, { mayChange: false });
    show("/calendar/event/e1");
    expect([names("button"), names("link")]).toEqual([["Delete"], ["Open in Google Calendar, in a new tab"]]);
  });

  it("says of one of a series that the rest of it is changed in Google Calendar", () => {
    put({}, { isOccurrence: true });
    show("/calendar/event/e1");
    expect(screen.getByText(series)).toHaveTextContent("To change or delete all of them, or this one and those that follow, open it in Google Calendar.");
    cleanup();
    put({ link: undefined }, { isOccurrence: true });
    show("/calendar/event/e1");
    expect(screen.getByText(series).textContent).toMatch(/alone\.$/);
  });
});

describe("the deletion", () => {
  const start = async (at: At = "/calendar/event/e1") => {
    state.results.push("c1");
    const router = show(at);
    await press("Delete");
    return router;
  };

  it("asks one question first, which says where it goes from", async () => {
    confirmed.mockReturnValue(false);
    show("/calendar/event/e1");
    await press("Delete");
    expect([confirmed.mock.calls, state.calls]).toEqual([[["Delete this Event from “Family”? A Parent can bring it back here for 30 days."]], []]);
    cleanup();
    put({ calendars: [...DENTIST.calendars, { _id: "par", name: "Parents", color: "purple", seenBy: "parents" }] }, { isOccurrence: true });
    show("/calendar/event/e1");
    await press("Delete");
    expect(confirmed).toHaveBeenLastCalledWith("Delete only this one of the series from “Family”? It stays on “Parents”. A Parent can bring it back here for 30 days.");
  });

  it("goes once, of the version on the page, and then the week says that it was done", async () => {
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    const router = await start();
    expect(button("Deleting…")).toHaveAttribute("aria-disabled", "true");
    await press("Deleting…");
    await act(async () => done());
    await press("Deleting…");
    expect([state.calls, names("link").includes("Change"), confirmed.mock.calls.length]).toEqual([[["calendar:remove", { eventId: "e1", version: "v1" }]], false, 1]);
    // The Event leaves the copy in the same moment, and nobody reads a refusal.
    const seen: (string | null)[] = [];
    const watch = new MutationObserver(() => seen.push(document.body.textContent));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    state.events.e1 = new ConvexError("There is no such Event, or you may not open it");
    await become({ c1: { status: "sent" } });
    watch.disconnect();
    expect(seen.join()).not.toContain("There is no such Event");
    expect([here(router), screen.getByText("The Event was deleted.") === document.activeElement]).toEqual(["/calendar?week=2027-01-11", true]);
    await goTo(router, "/calendar/event/e1");
    expect(said("status")).toEqual(["The Event was deleted."]);
  });

  it("is of the version that is there now when somebody changed it, after they read that", async () => {
    await start();
    await become({ c1: { status: "failed", reason: "changed" } });
    await changedBySomebody();
    expect([screen.getByRole("heading", { level: 1 }).textContent, said("alert")]).toEqual(["Hygienist", ["Somebody else changed the Event first, so nothing was deleted. Look at it as it is now."]]);
    state.results.push("c2");
    await press("Delete");
    expect(state.calls[1]).toEqual(["calendar:remove", { eventId: "e1", version: "v2" }]);
    expect(said("alert")).toEqual([]);
  });

  it("says why the app refused it", async () => {
    state.results.push(new ConvexError("Try again later."));
    show("/calendar/event/e1");
    await press("Delete");
    expect([said("alert"), names("button")]).toEqual([["Try again later."], ["Delete"]]);
  });

  it("that nobody knows of is asked for again, and nothing else can be done with it", async () => {
    const router = await start();
    await become({ c1: { status: "notKnown" } });
    expect([said("alert"), names("button"), names("link").includes("Change")]).toEqual([["The calendar gave no answer, so nobody knows whether the Event is gone. Try again to find out."], ["Try again"], false]);
    state.results.push("c2");
    await press("Try again");
    expect([state.calls[1], confirmed.mock.calls.length]).toEqual([["calendar:tryAgain", { changeId: "c1" }], 1]);
    // A refusal stands until it is asked for once more.
    await become({ c2: { status: "notKnown" } });
    state.results.push(new ConvexError("Try again later."));
    await press("Try again");
    expect(said("alert")).toContain("Try again later.");
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    state.results.push("c3");
    await press("Try again");
    expect([said("alert"), names("button")]).toEqual([[], ["Deleting…"]]);
    await act(async () => done());
    await become({ c3: { status: "sent" } });
    expect(here(router)).toBe("/calendar?week=2027-01-11");
  });

  it("goes on without its page, and takes nobody from another one", async () => {
    const router = await start();
    await goTo(router, "/chores");
    await become({ c1: { status: "sent" } });
    expect(here(router)).toBe("/chores");
  });

  it("is of that Event alone", async () => {
    put({ _id: "e2", title: "Budget evening" });
    const router = await start();
    await goTo(router, "/calendar/event/e2");
    expect(names("button")).toEqual(["Delete"]);
    state.results.push("c2");
    await press("Delete");
    await goTo(router, "/calendar/event/e1");
    expect(names("button")).toEqual(["Deleting…"]);
    await goTo(router, "/calendar/event/e2");
    await become({ c1: { status: "sent" } });
    expect(here(router)).toBe("/calendar/event/e2");
  });

  it("says without a connection that it waits for one", async () => {
    await start();
    state.connection = { isWebSocketConnected: false, connectionRetries: 3 };
    await become({ c1: { status: "waiting" } });
    expect(said("status")).toContain("No connection. The Event is deleted as soon as there is one: keep this page open.");
  });

  it("is not offered while a change to it is not saved", async () => {
    const router = show();
    type("Place", "Mill Park");
    await goTo(router, "/calendar/event/e1");
    expect([names("button"), names("link").includes("Change")]).toEqual([[], true]);
    expect(screen.getByText("You are still changing this Event.")).toBeInTheDocument();
    // Of another Event nothing is said.
    put({ _id: "e2", title: "Budget evening" });
    await goTo(router, "/calendar/event/e2");
    expect([names("button"), screen.queryByText("You are still changing this Event.")]).toEqual([["Delete"], null]);
  });

  it.each(["waiting", "notKnown"] as const)("does not say of a change that was sent that it was not saved: %s", async (status) => {
    const router = await save();
    await become({ c1: { status } });
    const said = [];
    for (const page of ["/calendar/event/e1", "/calendar"]) {
      await goTo(router, page);
      said.push(screen.getByText(/^You are still changing/).textContent);
      expect(screen.getByRole("main")).not.toHaveTextContent(/not save/);
    }
    expect(said).toEqual(["You are still changing this Event.", "You are still changing an Event. Go back to it"]);
  });
});

describe("the form", () => {
  it("starts with the Event as it is, and goes back to it", async () => {
    const router = show({ pathname: "/calendar/event/e1/edit", state: { week: "2027-01-11" } });
    expect(typed()).toEqual(AS_IT_IS);
    expect([field("Theo Marlowe").checked, field("Dana Marlowe").checked]).toEqual([true, false]);
    expect(screen.getByRole("heading", { level: 1, name: "Change an Event" })).toHaveFocus();
    expect(screen.getByText("By the clock in New York.")).toBeInTheDocument();
    expect(screen.getByText("Seen by everyone")).toBeInTheDocument();
    expect(screen.queryByText(/^This changes only this one of a series/)).toBeNull();
    expect(screen.getByRole("link", { name: "Back to the Event" })).toHaveAttribute("href", "/calendar/event/e1");
    await press("Cancel");
    const there = ["/calendar/event/e1", { week: "2027-01-11" }];
    expect([here(router), router.state.location.state, confirmed.mock.calls]).toEqual([...there, []]);
    // The week goes along to the form, and back by the link too.
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Change" })));
    expect(here(router)).toBe("/calendar/event/e1/edit");
    await act(async () => void fireEvent.click(screen.getByRole("link", { name: "Back to the Event" })));
    expect([here(router), router.state.location.state]).toEqual(there);
  });

  it("asks for what was typed, with the version that it opened with, once", async () => {
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    await save();
    await press("Saving…");
    await act(async () => done());
    await press("Saving…");
    expect(state.calls).toEqual([asked({ place: "Mill Park" })]);
    expect([said("status"), field("What").readOnly, (button("Cancel") as HTMLButtonElement).disabled]).toEqual([["On its way to “Family”…"], true, true]);
  });

  it("asks for other times, days and people", async () => {
    state.results.push(new ConvexError("no"), new ConvexError("no"));
    show();
    type("Starts", "2027-01-20T09:30");
    fireEvent.click(field("Dana Marlowe"));
    await press("Save");
    fireEvent.click(field("All day"));
    await press("Save");
    const when = { start: { day: day("2027-01-20"), minutes: 570 }, end: { day: day("2027-01-20"), minutes: 630 }, timeZone: NY };
    const days = { firstDay: day("2027-01-20"), lastDay: day("2027-01-20") };
    expect(state.calls).toEqual([asked({ when, memberIds: ["theo", "dana"] }), asked({ when: days, memberIds: ["theo", "dana"] })]);
  });

  it("leaves out who is no Member any more, once somebody changes whom it is for", async () => {
    put({}, { memberIds: ["theo", "gone"] });
    state.results.push(new ConvexError("no"), new ConvexError("no"));
    show();
    type("Place", "Mill Park");
    await press("Save");
    fireEvent.click(field("Dana Marlowe"));
    await press("Save");
    expect(state.calls).toEqual([asked({ place: "Mill Park", memberIds: ["theo", "gone"] }), asked({ place: "Mill Park", memberIds: ["theo", "dana"] })]);
  });

  it("asks for nothing when nothing is different, or something is missing", async () => {
    show();
    await press("Save");
    expect(said("alert")).toEqual(["You changed nothing yet."]);
    type("What", " ");
    await press("Save");
    expect(said("alert")).toEqual(["Give the Event a title"]);
    type("What", "Dentist");
    type("Ends", "2027-01-12T15:00");
    await press("Save");
    expect(said("alert")).toEqual(["An Event has to end after it starts"]);
    expect(state.calls).toEqual([]);
  });

  it("says of one of a series, and of one on two calendars, what stays as it is", () => {
    put({ calendars: [...DENTIST.calendars, { _id: "par", name: "Parents", color: "purple", seenBy: "parents" }] }, { isOccurrence: true });
    show();
    expect(screen.getByText("This changes only this one of a series. The others stay as they are.")).toBeInTheDocument();
    expect(screen.getByText("It is on “Parents” too. There it stays as it is.")).toBeInTheDocument();
  });

  it("does not offer the times of one that is by the clocks of two places", async () => {
    put({ endZone: "Europe/Paris" });
    state.results.push("c1");
    show();
    expect([screen.queryByLabelText("Starts"), screen.queryByLabelText("All day")]).toEqual([null, null]);
    expect(screen.getByText("It starts and ends by the clocks of two places. Its times can only be changed in Google Calendar.")).toBeInTheDocument();
    type("Place", "Mill Park");
    await press("Save");
    expect(state.calls).toEqual([asked({ place: "Mill Park" })]);
  });

  it("says which of two times counts only of one that was typed", () => {
    const [startAt, endAt] = [Date.parse("2027-11-07T01:30:00-05:00"), Date.parse("2027-11-07T03:00:00-05:00")];
    put({ startAt, endAt, firstDay: day("2027-11-07"), lastDay: day("2027-11-07") });
    show();
    const hint = () => screen.queryByText(/the first of the two counts\.$/);
    expect([field("Starts").value, hint()]).toEqual(["2027-11-07T01:30", null]);
    type("Starts", "2027-11-07T01:15");
    expect(hint()).toBeInTheDocument();
  });

  it("is not there for an Event that cannot be changed here", () => {
    for (const over of [{ edit: undefined }, { edit: { ...EDIT, mayChange: false } }]) {
      put(over);
      show();
      expect([screen.queryByRole("form"), names("button"), names("link")]).toEqual([null, [], ["Open in Google Calendar, in a new tab"]]);
      expect(screen.getByText("This Event cannot be changed here.")).toBeInTheDocument();
      cleanup();
    }
    state.events.e1 = new ConvexError("There is no such Event, or you may not open it");
    show();
    expect(said("alert")).toEqual(["There is no such Event, or you may not open it"]);
  });
});

describe("after Save", () => {
  it("shows the week that the Event is in now, which says once that it was changed", async () => {
    state.results.push("c1");
    const router = show();
    type("Starts", "2027-01-20T09:30");
    await press("Save");
    // The new version arrives with the answer: it is this one's, not somebody else's.
    await become({ c1: { status: "waiting" } });
    await changedBySomebody({});
    expect(said("alert")).toEqual([]);
    // Nor for the moment before the week is shown.
    const seen: (string | null)[] = [];
    const watch = new MutationObserver((records) => seen.push(...records.flatMap(({ addedNodes }) => [...addedNodes].map((node) => node.textContent))));
    watch.observe(document.body, { childList: true, subtree: true });
    await become({ c1: { status: "sent" } });
    watch.disconnect();
    expect(seen.join()).toContain("The Event was changed.");
    expect(seen.join()).not.toContain("This Event was changed while you were editing it.");
    expect(here(router)).toBe("/calendar?week=2027-01-18");
    expect(screen.getByText("The Event was changed.")).toHaveFocus();
    // The form starts anew the next time.
    await goTo(router, "/calendar/event/e1/edit");
    expect([typed(), said("status")]).toEqual([AS_IT_IS, []]);
  });

  it("says why it failed, and keeps what was typed", async () => {
    const router = await save();
    await become({ c1: { status: "failed", reason: "unavailable" } });
    expect([said("alert"), field("Place").value, field("Place").readOnly, here(router)]).toEqual([["The calendar cannot be reached right now, so nothing was changed. Try again in a few minutes."], "Mill Park", false, "/calendar/event/e1/edit"]);
    state.results.push("c2");
    await press("Save");
    expect(state.calls[1]).toEqual(asked({ place: "Mill Park" }));
  });

  it("offers one that nobody knows of the same way again, whatever the copy says of the Event", async () => {
    const router = await save();
    await become({ c1: { status: "notKnown" } });
    // Read again meanwhile: it may be this change that arrived.
    await changedBySomebody({ place: "Mill Park" });
    const unknown = "The calendar gave no answer, so nobody knows whether it has your change. Try again: it is never made twice.";
    expect([said("alert"), field("Place").readOnly, names("button")]).toEqual([[unknown], true, ["Try again", "Cancel"]]);
    state.results.push(new ConvexError("Try again later."), "c2");
    await press("Try again");
    expect(said("alert")).toEqual([unknown, "Try again later."]);
    await press("Try again");
    expect(state.calls.slice(1)).toEqual(Array(2).fill(["calendar:tryAgain", { changeId: "c1" }]));
    await become({ c2: { status: "sent" } });
    expect(here(router)).toBe("/calendar?week=2027-01-11");
  });

  it("is told, when they leave one that nobody knows of, that it may be there", async () => {
    await save();
    await become({ c1: { status: "notKnown" } });
    confirmed.mockReturnValue(false);
    await press("Cancel");
    expect(confirmed.mock.calls).toEqual([["The calendar may have your change, or not. Leave this all the same?"]]);
  });
});

describe("somebody else was first", () => {
  const warning = /^This Event was changed while you were editing it\. Your changes are not saved\./;
  const asItIs = () => within(screen.getByRole("group", { name: "The Event as it is now" })).getAllByRole("definition").map((el) => el.textContent!.trim());

  it("shows the Event as it is now beside what was typed, and changes nothing", async () => {
    await save();
    await become({ c1: { status: "failed", reason: "changed" } });
    // Before the copy has theirs, there are only words for it.
    expect(said("alert")).toEqual(["Somebody else changed the Event first, so nothing was changed. Look at it as it is now."]);
    await changedBySomebody({ title: "Hygienist", startAt: at("2027-01-12", "10:00"), endAt: at("2027-01-12", "10:30"), notes: undefined, who: [] });
    expect(said("alert")).toEqual([expect.stringMatching(warning)]);
    expect(asItIs()).toEqual(["Hygienist", "Tuesday, January 12 10:00 to 10:30 AM", "12 Example Street", "the whole Family"]);
    expect(typed()).toEqual(["Dentist", "2027-01-12T16:00", "2027-01-12T17:00", "Mill Park", "Bring the card."]);
    // Until one of the two is chosen, Save is for the version that was read.
    state.results.push("c2");
    await press("Save");
    expect(state.calls[1]).toEqual(asked({ place: "Mill Park" }));
  });

  it("puts what I typed on the version that is there now, when I say so", async () => {
    show();
    type("Place", "Mill Park");
    await changedBySomebody({ title: "Hygienist", startAt: at("2027-01-12", "10:00"), endAt: at("2027-01-12", "10:30") });
    await press("Put my changes on it");
    expect(typed()).toEqual(["Hygienist", "2027-01-12T10:00", "2027-01-12T10:30", "Mill Park", "Bring the card."]);
    expect([said("alert"), screen.getByText("This is the current version with your changes on it. Look at it, then save.") === document.activeElement]).toEqual([[], true]);
    state.results.push("c1");
    await press("Save");
    expect(state.calls).toEqual([asked({ title: "Hygienist", place: "Mill Park" }, "e1", "v2")]);
  });

  it("starts again from that version, when I say so", async () => {
    show();
    type("Place", "Mill Park");
    await changedBySomebody();
    await press("Load the current version");
    expect([typed()[0], typed()[3], said("alert")]).toEqual(["Hygienist", "12 Example Street", []]);
    expect(screen.getByText("This is the current version. Make your changes again, then save.")).toHaveFocus();
    // Nothing is left to lose.
    await press("Cancel");
    expect(confirmed).not.toHaveBeenCalled();
  });

  it("has nothing of mine to put on it when I typed nothing", async () => {
    show();
    await changedBySomebody();
    expect(names("button")).toEqual(["Load the current version", "Save", "Cancel"]);
  });

  it("keeps what was typed when the Event is gone, or is no longer to be changed here", async () => {
    show();
    type("Place", "Mill Park");
    state.events.e1 = new ConvexError("There is no such Event, or you may not open it");
    await refresh();
    expect([said("alert"), field("Place").value, names("button")]).toEqual([["This Event is not on the calendar any more, or you may not open it. What you wrote is still here until you leave."], "Mill Park", ["Cancel"]]);
    await changedBySomebody({ edit: undefined });
    expect([said("alert"), names("button")]).toEqual([["This Event can no longer be changed here. What you wrote is still here until you leave."], ["Cancel"]]);
  });

  it("leads to the week when the Event is gone", async () => {
    const router = show();
    state.events.e1 = new ConvexError("There is no such Event, or you may not open it");
    await refresh();
    // No refusal is thrown on the way there: React would report it here.
    const reported = vi.fn();
    window.addEventListener("error", reported);
    await press("Cancel");
    window.removeEventListener("error", reported);
    expect([here(router), reported.mock.calls.length]).toEqual(["/calendar", 0]);
  });
});

describe("a Member who leaves the form", () => {
  it("finds what they typed, from the week too, and not in the form of another Event", async () => {
    put({ _id: "e2", title: "Budget evening" });
    const router = show();
    type("Place", "Mill Park");
    await goTo(router, "/calendar");
    fireEvent.click(screen.getByRole("link", { name: "Go back to it" }));
    expect([field("Place").value, said("status")]).toEqual(["Mill Park", ["You changed this and did not save it yet."]]);
    await goTo(router, "/calendar/event/e2/edit");
    expect([here(router), field("What").value, field("Place").value]).toEqual(["/calendar/event/e1/edit", "Dentist", "Mill Park"]);
    confirmed.mockReturnValueOnce(false);
    await press("Cancel");
    expect([confirmed.mock.calls, field("Place").value]).toEqual([[["Leave this without saving what you changed?"]], "Mill Park"]);
    await press("Cancel");
    await goTo(router, "/calendar/event/e2/edit");
    expect([here(router), field("What").value]).toEqual(["/calendar/event/e2/edit", "Budget evening"]);
  });

  it("finds the other form when nothing was typed in the first", async () => {
    put({ _id: "e2", title: "Budget evening" });
    const router = show();
    await goTo(router, "/calendar/event/e2/edit");
    expect([field("What").value, said("status")]).toEqual(["Budget evening", []]);
  });

  it("by signing out is asked first, and is led back to it", async () => {
    const router = show();
    type("Place", "Mill Park");
    await goTo(router, "/chores");
    fireEvent.click(button("Sign out"));
    expect(screen.getByText(/^What you wrote about an Event is not saved\./)).toBeInTheDocument();
    fireEvent.click(button("Go back to it"));
    expect([here(router), field("Place").value, state.signOut.mock.calls.length]).toEqual(["/calendar/event/e1/edit", "Mill Park", 0]);
  });

  it("by signing out while it is on its way is not told that it is lost", async () => {
    await save();
    fireEvent.click(button("Sign out"));
    expect(screen.getByRole("heading", { name: "Sign out now?" })).toHaveFocus();
    expect(screen.getByText(/^What you changed in an Event may not be on its calendar yet, /)).toBeInTheDocument();
  });

  it("while it is on its way is not taken from where they are", async () => {
    const router = await save();
    // Back on the form it is on its way, and is not called unsaved.
    await goTo(router, "/chores");
    await goTo(router, "/calendar/event/e1/edit");
    expect(said("status")).toEqual(["On its way to “Family”…"]);
    await goTo(router, "/chores");
    await become({ c1: { status: "sent" } });
    expect(here(router)).toBe("/chores");
  });
});

describe("what the app changed", () => {
  const told = (over: object = {}) => ({ title: "Dentist", place: "12 Example Street", allDay: false, firstDay: DENTIST.firstDay, lastDay: DENTIST.lastDay, startAt: DENTIST.startAt, endAt: DENTIST.endAt, startZone: NY, endZone: NY, who: [], ...over });
  const row = (_id: string, over: object = {}) => ({
    _id,
    at: NOW - 5 * 60_000,
    kind: "change",
    takesBack: false,
    by: "Dana Marlowe",
    calendar: { _id: "fam", name: "Family", color: "teal" },
    status: "sent",
    isOccurrence: false,
    was: told(),
    now: told({ place: "Mill Park", startAt: at("2027-01-12", "10:00"), endAt: at("2027-01-12", "10:30") }),
    eventId: "e1",
    isTakenBack: false,
    mayTakeBack: true,
    mayTryAgain: false,
    ...over,
  });
  const putChanges = (...changes: object[]) => void (state.answers["calendar:changes"] = { changes, older: undefined });
  const open = () => show("/calendar/changes");
  const list = () => within(screen.getByRole("list", { name: "Changes, the newest first" })).queryAllByRole("listitem");
  const textOf = (el: Element) => el.textContent!.replace(/\s+/g, " ").trim();
  const facts = (li: Element) => [...li.querySelectorAll("dl > div")].map(textOf);

  it("is a link in the week for whoever may add an Event, and for nobody else", async () => {
    show("/calendar");
    expect(screen.getByRole("link", { name: "What the app changed" })).toHaveAttribute("href", "/calendar/changes");
    cleanup();
    state.answers["calendar:addTo"] = [];
    const router = show("/calendar");
    expect(screen.queryByRole("link", { name: "What the app changed" })).toBeNull();
    // What waits is still to be found, and nothing else with it.
    await goTo(router, "/calendar/event/e1/edit");
    type("Place", "Mill Park");
    await goTo(router, "/calendar");
    expect(["Go back to it", "What the app changed", "Add an Event"].map((name) => screen.queryByRole("link", { name }) !== null)).toEqual([true, false, false]);
  });

  it("says of what a Child asked for which Parent said yes to it", () => {
    putChanges(row("c2", { by: "Theo Marlowe", approvedBy: "Dana Marlowe" }), row("c1", { by: "Theo Marlowe" }));
    open();
    expect(list().map((li) => textOf(li.querySelector("p")!))).toEqual(["Theo Marlowe changed it 5 min ago. Dana Marlowe said yes to it", "Theo Marlowe changed it 5 min ago"]);
  });

  it("has for a change what is different, before and after, and who did it", () => {
    putChanges(row("c1", { isOccurrence: true }));
    open();
    expect(textOf(list()[0])).toMatch(/^Dentist ?Dana Marlowe changed it 5 min ago, only this one of a series ?Family/);
    expect(facts(list()[0])).toEqual(["WhenBefore: Tuesday, January 12 4:00 to 5:00 PM After: Tuesday, January 12 10:00 to 10:30 AM", "PlaceBefore: 12 Example Street After: Mill Park"]);
    expect(screen.getByRole("link", { name: "Open the Event: Dentist" })).toHaveAttribute("href", "/calendar/event/e1");
  });

  it("has for the others the Event as it was, or as it is", () => {
    putChanges(
      row("c3", { kind: "restore", takesBack: true, was: undefined, now: told(), mayTakeBack: false }),
      row("c2", { kind: "delete", now: undefined, eventId: undefined, isTakenBack: true, mayTakeBack: false }),
      row("c1", { kind: "add", was: undefined, now: told({ title: undefined, place: undefined, allDay: true, startAt: undefined, endAt: undefined, who: [{ name: "Theo Marlowe" }] }), by: undefined }),
    );
    open();
    const [restored, deleted, added] = list();
    expect([restored, deleted, added].map((li) => textOf(li.querySelector("p")!))).toEqual(["Dana Marlowe took back that it was deleted 5 min ago", "Dana Marlowe deleted it 5 min ago", "Someone added it 5 min ago"]);
    // The title is the heading, and is not said twice.
    expect(list().map((li) => within(li).getByRole("heading").textContent)).toEqual(["Dentist", "Dentist", "No title"]);
    expect(facts(deleted)).toEqual(["WhenTuesday, January 12 4:00 to 5:00 PM", "Place12 Example Street", "Forthe whole Family"]);
    expect(facts(added)).toEqual(["WhenTuesday, January 12 All day", "ForTheo"]);
    expect([within(deleted).getByText("Taken back.") !== null, within(deleted).queryByRole("link")]).toEqual([true, null]);
  });

  it("says of a private Event no more than that it was changed", () => {
    putChanges(row("c1", { was: undefined, now: undefined, mayTakeBack: false }));
    open();
    expect(textOf(list()[0])).toMatch(/^A private Event ?Dana Marlowe changed it 5 min ago ?Family ?Open the Event$/);
  });

  it("says what became of one that is not done", () => {
    putChanges(
      row("c4", { status: "waiting", mayTakeBack: false }),
      row("c3", { status: "failed", reason: "changed", mayTakeBack: false }),
      row("c2", { status: "notKnown", mayTakeBack: false }),
      row("c1", { status: "notKnown", mayTakeBack: false, mayTryAgain: true }),
    );
    open();
    expect(list().map((li) => [textOf(li.querySelector("p")!).slice(0, 32), textOf([...li.querySelectorAll("p")].at(-1)!), li.querySelector("button")?.textContent])).toEqual([
      ["Dana Marlowe wanted to change it", "On its way to the calendar…", undefined],
      ["Dana Marlowe wanted to change it", "Somebody else changed the Event first, so nothing was changed. Look at it as it is now.", undefined],
      ["Dana Marlowe wanted to change it", "The calendar gave no answer, so nobody knows whether it was done.", undefined],
      ["Dana Marlowe wanted to change it", "The calendar gave no answer, so nobody knows whether it has your change. Try again: it is never made twice.", "Try again"],
    ]);
  });

  it.each([
    ["add", "Delete the Event that was added? It cannot be brought back here."],
    ["change", "Put the Event back as it was before this change?"],
    ["delete", "Bring the Event back to the calendar?"],
  ])("takes back a write of the kind %s, once, after a question", async (kind, question) => {
    putChanges(row("c1", { kind }));
    open();
    confirmed.mockReturnValueOnce(false);
    await press("Take it back: Dentist");
    expect([confirmed.mock.calls, state.calls]).toEqual([[[question]], []]);
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    state.results.push("c2");
    await press("Take it back: Dentist");
    await press("Sending…");
    putChanges(row("c2", { takesBack: true, status: "waiting", mayTakeBack: false }), row("c1", { kind, mayTakeBack: false }));
    await act(async () => done());
    expect(state.calls).toEqual([["calendar:takeBack", { changeId: "c1" }]]);
    // The button is gone, and the words have the focus.
    expect(screen.getByText("It is on its way to the calendar. The list says what comes of it.")).toHaveFocus();
  });

  it("says of a whole series how often it repeats, asks before all of it goes, and says why it did not", async () => {
    const series = told({ repeats: { every: "month", until: DENTIST.firstDay + 31 + 28, times: 3 } });
    putChanges(row("c2", { kind: "delete", takesBack: true, status: "failed", reason: "changed", was: series, now: undefined, mayTakeBack: false }), row("c1", { kind: "add", was: undefined, now: series }));
    open();
    const [failed, added] = list();
    for (const li of [failed, added]) expect(facts(li)[1]).toBe("RepeatsOn the 12th of every month until March 12, 3 times");
    expect(textOf([...failed.querySelectorAll("p")].at(-1)!)).toBe("Somebody changed one of these Events, or all of them, so nothing was deleted. You can still delete them in the calendar itself.");
    confirmed.mockReturnValueOnce(false);
    await press("Take it back: Dentist");
    expect([confirmed.mock.calls, state.calls]).toEqual([[["Delete all 3 Events that were added, the past ones too? They cannot be brought back here."]], []]);
  });

  it("says why one is not taken back, and tries one again that nobody knows of", async () => {
    putChanges(row("c1"));
    open();
    state.results.push(new ConvexError("The Event was changed in the meantime, so nothing was done. Look at it as it is now."));
    await press("Take it back: Dentist");
    expect(said("status")).toEqual(["The Event was changed in the meantime, so nothing was done. Look at it as it is now."]);
    cleanup();
    state.calls = [];
    confirmed.mockClear();
    putChanges(row("c1", { status: "notKnown", mayTakeBack: false, mayTryAgain: true }));
    open();
    state.results.push("c2");
    await press("Try again: Dentist");
    expect([state.calls, confirmed.mock.calls]).toEqual([[["calendar:tryAgain", { changeId: "c1" }]], []]);
  });

  it("comes a part at a time, and no change is lost between two parts", async () => {
    // Newest first, two at a time, as the backend cuts them.
    let all = [5, 4, 3, 2, 1];
    state.answers["calendar:changes"] = ({ before = Infinity }: { before?: number }) => {
      const rest = all.filter((n) => n < before);
      return { changes: rest.slice(0, 2).map((n) => row(`c${n}`, { now: told({ title: `Event ${n}` }) })), older: rest.length > 2 ? rest[1] : undefined };
    };
    const router = open();
    const titles = () => list().map((li) => within(li).getByRole("heading").textContent);
    expect(titles()).toEqual(["Event 5", "Event 4"]);
    await press("Show older changes");
    expect([titles(), list()[2] === document.activeElement]).toEqual([["Event 5", "Event 4", "Event 3", "Event 2"], true]);
    all = [6, ...all];
    await refresh();
    expect(titles()).toEqual(["Event 6", "Event 5", "Event 4", "Event 3"]);
    await press("Show older changes");
    expect([titles(), screen.queryByRole("button", { name: "Show older changes" })]).toEqual([["Event 6", "Event 5", "Event 4", "Event 3", "Event 2", "Event 1"], null]);
    expect(here(router)).toBe("/calendar/changes");
  });

  it("is empty at first, and refuses whoever is no Parent", () => {
    putChanges();
    open();
    expect(screen.getByText("The app changed nothing in the last 30 days.")).toBeInTheDocument();
    cleanup();
    state.answers["calendar:changes"] = new ConvexError("Only a Parent sees what the app changed");
    open();
    expect(said("alert")).toEqual(["Only a Parent sees what the app changed"]);
  });

  it("leads back to the week that it was opened from", () => {
    putChanges();
    show("/calendar?week=2027-01-11");
    fireEvent.click(screen.getByRole("link", { name: "What the app changed" }));
    expect(screen.getByRole("link", { name: "Back to Calendar" })).toHaveAttribute("href", "/calendar?week=2027-01-11");
  });
});

it("leaves nothing of the Event in the address, the title, the history, the storage or the log", async () => {
  const written = (["pushState", "replaceState"] as const).map((name) => vi.spyOn(window.history, name));
  const router = await save();
  await become({ c1: { status: "failed", reason: "notTaken" } });
  await changedBySomebody({ title: "Hygienist" });
  await press("Put my changes on it");
  await goTo(router, "/calendar/event/e1");
  await goTo(router, "/calendar");
  const everywhere = leftBehind(router.state, document.title, { ...localStorage }, { ...sessionStorage }, window.history.state, written.map((spy) => spy.mock.calls), logged.mock.calls);
  expect(everywhere).not.toMatch(/Dentist|Hygienist|Example Street|Mill Park|card/);
  expect(within(document.body).queryByText(/Dentist|Hygienist/)).toBeNull();
});
