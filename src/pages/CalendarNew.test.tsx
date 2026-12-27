// The form of a new Event in the whole app, by the clock of New York: what it starts
// with, what the app is asked for, and what is said while the Event is on its way and
// after. What the times become is tested in lib/newEvent.test.ts. All Events are made
// up.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  // What became of each change, by its id.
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
function answerOf(query: Query, args: { changeId?: string }): unknown {
  const name = getFunctionName(query);
  if (name === "members:viewer") return state.viewer;
  return name === "calendar:change" ? state.changes[args.changeId!] : state.answers[name];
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
const NOW = Date.parse("2027-01-06T15:10:00-05:00");
const MONDAY = day("2027-01-04");
const read = { lastReadAt: NOW - 4 * 60_000, freshUntil: NOW + 60 * 60_000, readFrom: MONDAY - 35, readTo: MONDAY + 400 };
const FAMILY = { _id: "fam", name: "Family", color: "teal", ...read };
const PARENTS = { _id: "par", name: "Parents", color: "purple", ...read };
const ADD_TO = [
  { _id: "fam", name: "Family", color: "teal", seenBy: "everyone", readFrom: read.readFrom, readTo: read.readTo },
  { _id: "par", name: "Parents", color: "purple", seenBy: "parents", readFrom: read.readFrom, readTo: read.readTo },
];
const MEMBERS = [
  { _id: "dana", name: "Dana Marlowe", role: "parent" },
  { _id: "theo", name: "Theo Marlowe", role: "child" },
];
const dana = MEMBERS[0] as unknown as Doc<"members">;

type At = string | { pathname: string; search?: string; state: unknown };
function show(at: At = "/calendar/new?day=2027-01-07") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const press = (name: string) => act(async () => void fireEvent.click(button(name)));
const said = (role: "alert" | "status") => screen.queryAllByRole(role).flatMap((el) => el.textContent || []);
const here = ({ state: { location } }: ReturnType<typeof show>) => `${location.pathname}${location.search}`;
const become = async (changes: Record<string, Status | Error>) => {
  Object.assign(state.changes, changes);
  await refresh();
};
// Dana typed an Event and tapped Add, and the app has it.
async function send(at?: At) {
  state.results.push("c1");
  const router = show(at);
  type("What", "Dentist");
  type("Place", "12 Example Street");
  type("Note", "Bring the card.");
  await press("Add");
  return router;
}
const FIELDS = ["What", "Starts", "Ends", "Place", "Note", "Calendar"];
const typed = () => FIELDS.map((label) => field(label).value);
const TYPED = ["Dentist", "2027-01-07T09:00", "2027-01-07T10:00", "12 Example Street", "Bring the card.", "fam"];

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
      "calendar:addTo": ADD_TO,
      "calendar:isShown": true,
      "calendar:week": { calendars: withoutAge([FAMILY, PARENTS]), events: [], more: false },
      "calendar:copies": copiesOf([FAMILY, PARENTS]),
      "chores:list": { chores: [], confirmed: [], points: [] },
    },
    changes: {},
    calls: [],
    results: [],
    answer: null,
    connection: { isWebSocketConnected: true, connectionRetries: 0 },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the way to a new Event", () => {
  const link = () => screen.queryByRole("link", { name: "Add an Event" });

  it("starts from today in this week, and from the first day of another", () => {
    const router = show("/calendar");
    expect(link()).toHaveAttribute("href", "/calendar/new?day=2027-01-06");
    fireEvent.click(screen.getByRole("link", { name: "Next week" }));
    fireEvent.click(link()!);
    expect(here(router)).toBe("/calendar/new?day=2027-01-11");
    expect(field("Starts").value).toBe("2027-01-11T09:00");
    // And back to the week it came from, by the link above and by Cancel.
    expect(screen.getByRole("link", { name: "Back to Calendar" })).toHaveAttribute("href", "/calendar?week=2027-01-11");
    fireEvent.click(button("Cancel"));
    expect(here(router)).toBe("/calendar?week=2027-01-11");
    expect(confirmed).not.toHaveBeenCalled();
  });

  it("leads back to its week with Cancel, whatever page was before", async () => {
    const router = show("/chores");
    await act(async () => void router.navigate("/calendar/new?day=2027-01-12", { state: { week: "2027-01-11" } }));
    fireEvent.click(button("Cancel"));
    expect(here(router)).toBe("/calendar?week=2027-01-11");
  });

  it("is not there for whoever may add to no calendar, nor while that is not known", () => {
    for (const addTo of [[], undefined, new Error("Server Error"), new ConvexError("No Access to Calendar")]) {
      state.answers["calendar:addTo"] = addTo;
      show("/calendar");
      expect(link()).toBeNull();
      expect(screen.getByRole("list", { name: /^The week, / })).toBeInTheDocument();
      cleanup();
    }
  });

  it("opens nothing at the address for them either", () => {
    state.answers["calendar:addTo"] = [];
    show();
    expect(screen.getByText("There is no calendar that you can add an Event to.")).toBeInTheDocument();
    expect(screen.queryByRole("form")).toBeNull();
    cleanup();
    state.answers["calendar:addTo"] = new ConvexError("No Access to Calendar");
    show();
    expect(said("alert")).toContain("No Access to Calendar");
  });
});

describe("the form", () => {
  it("starts on the day in the address, for an hour, on the first calendar and for the whole Family", () => {
    show();
    expect(typed()).toEqual(["", "2027-01-07T09:00", "2027-01-07T10:00", "", "", "fam"]);
    expect(screen.getByRole("heading", { level: 1, name: "Add an Event" })).toHaveFocus();
    expect(screen.getByText("By the clock in New York.")).toBeInTheDocument();
    expect(field("Calendar")).toHaveAccessibleDescription("Seen by everyone");
    expect(screen.getByText("Nobody picked: it is for the whole Family.")).toBeInTheDocument();
    cleanup();
    for (const at of ["/calendar/new", "/calendar/new?day=soon", "/calendar/new?day=9999-12-31"]) {
      show(at);
      expect(field("Starts").value).toBe("2027-01-06T16:00");
      cleanup();
    }
  });

  it("asks for the Event as it was typed, once", async () => {
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    state.results.push("c1");
    show();
    type("What", " Dentist ");
    type("Starts", "2027-01-08T16:30");
    type("Place", "12 Example Street");
    type("Note", "Bring the card.");
    type("Calendar", "par");
    expect(field("Calendar")).toHaveAccessibleDescription("Seen by Parents only");
    fireEvent.click(field("Theo Marlowe"));
    expect(screen.getByText("For Theo. Nobody gets a mail.")).toBeInTheDocument();
    await press("Add");
    // While it is under way, a second tap does nothing.
    expect(button("Adding…")).toHaveAttribute("aria-disabled", "true");
    await press("Adding…");
    await act(async () => done());
    await press("Adding…");
    const when = { start: { day: day("2027-01-08"), minutes: 990 }, end: { day: day("2027-01-08"), minutes: 1050 }, timeZone: NY };
    expect(state.calls).toEqual([["calendar:add", { calendarId: "par", event: { title: "Dentist", place: "12 Example Street", notes: "Bring the card.", when, memberIds: ["theo"] } }]]);
  });

  it("asks for days, and for no time, when it lasts all day", async () => {
    state.results.push("c1");
    show();
    type("What", "Street market");
    fireEvent.click(field("All day"));
    expect([field("First day").value, field("Last day").value, screen.queryByText(/By the clock/)]).toEqual(["2027-01-07", "2027-01-07", null]);
    type("Last day", "2027-01-09");
    type("First day", "2027-01-08");
    await press("Add");
    expect(state.calls).toEqual([["calendar:add", { calendarId: "fam", event: { title: "Street market", when: { firstDay: day("2027-01-08"), lastDay: day("2027-01-10") }, memberIds: [] } }]]);
  });

  it("says what is missing or cannot be, and asks for nothing", async () => {
    show();
    await press("Add");
    expect(said("alert")).toEqual(["Give the Event a title"]);
    type("What", "Dentist");
    for (const [ends, words] of [["2027-01-07T08:00", "An Event has to end after it starts"], ["", "Say when the Event starts and ends"]]) {
      type("Ends", ends);
      await press("Add");
      expect(said("alert")).toEqual([words]);
    }
    // The night on which the clocks go forward.
    type("Ends", "2027-01-07T10:00");
    type("Starts", "2027-03-14T02:30");
    await press("Add");
    expect(said("alert")).toEqual(["The clocks go forward over that time, so that day does not have it. Pick another time."]);
    expect(state.calls).toEqual([]);
    expect(field("What").value).toBe("Dentist");
  });

  it("says which of two times counts in the night the clocks go back", () => {
    show();
    const hint = () => screen.queryByText(/The clocks go back that night, so a time comes twice: the first of the two counts\.$/);
    expect(hint()).toBeNull();
    type("Starts", "2027-11-07T01:30");
    expect(hint()).toBeInTheDocument();
  });

  it("puts the Event on no other calendar when the one picked is lost", async () => {
    show();
    type("What", "Dentist");
    type("Calendar", "par");
    state.answers["calendar:addTo"] = ADD_TO.slice(0, 1);
    await refresh();
    const lost = "The calendar you picked takes no Events from the app any more. Pick another one.";
    expect(field("Calendar").value).toBe("");
    expect(field("Calendar")).toHaveAccessibleDescription(lost);
    await press("Add");
    expect([said("alert"), state.calls]).toEqual([[lost], []]);
    type("Calendar", "fam");
    state.results.push("c1");
    await press("Add");
    expect(state.calls).toMatchObject([["calendar:add", { calendarId: "fam" }]]);
  });

  it("is for nobody who left the Family meanwhile", async () => {
    show();
    type("What", "Dentist");
    fireEvent.click(field("Theo Marlowe"));
    state.answers["members:list"] = MEMBERS.slice(0, 1);
    await refresh();
    expect(screen.getByText("Nobody picked: it is for the whole Family.")).toBeInTheDocument();
    state.results.push("c1");
    await press("Add");
    expect(state.calls).toMatchObject([["calendar:add", { event: { memberIds: [] } }]]);
  });
});

describe("one that repeats", () => {
  // January 7, 2027, is a Thursday.
  const words = () => screen.queryByLabelText("Until")?.getAttribute("aria-describedby") ?? screen.queryByLabelText("Times")?.getAttribute("aria-describedby");
  const says = () => document.getElementById(words()!)!.textContent;
  const labels = () => ["It ends", "Until", "Times"].filter((label) => screen.queryByLabelText(label) !== null);

  it("does not to begin with, and then has to have an end", async () => {
    show();
    expect([field("Repeats").value, labels()]).toEqual(["never", []]);
    type("What", "Swimming");
    type("Repeats", "week");
    expect([labels(), says()]).toEqual([["It ends", "Until"], "Say when it ends: on a day, or after a number of times"]);
    await press("Add");
    expect([said("alert"), state.calls]).toEqual([["Say when it ends: on a day, or after a number of times"], []]);
  });

  it("says in words what comes of it before the tap, and asks for that", async () => {
    show();
    type("What", "Swimming");
    type("Repeats", "week");
    // A Friday: the last one is on the day before.
    type("Until", "2027-03-26");
    expect(says()).toBe("Every Thursday until March 25, 12 times.");
    type("It ends", "times");
    expect([labels(), says()]).toEqual([["It ends", "Times"], "Say when it ends: on a day, or after a number of times"]);
    type("Times", "3");
    expect(says()).toBe("Every Thursday until January 21, 3 times.");
    // Another first day takes the words along.
    type("Starts", "2027-01-31T09:00");
    type("Repeats", "month");
    expect(says()).toBe("On the 31st of every month until May 31, 3 times. Months without a 31st are left out.");
    state.results.push("c1");
    await press("Add");
    const when = { start: { day: day("2027-01-31"), minutes: 540 }, end: { day: day("2027-01-31"), minutes: 600 }, timeZone: NY };
    expect(state.calls).toEqual([["calendar:add", { calendarId: "fam", event: { title: "Swimming", when, repeats: { every: "month", until: day("2027-05-31"), times: 3 }, memberIds: [] } }]]);
    await become({ c1: { status: "sent" } });
    expect(said("status")).toContain("The Event was added.");
  });

  it("says what cannot be: too many, the hour that the clocks skip, and one that is not over when the next one starts", async () => {
    show();
    type("What", "Swimming");
    type("Repeats", "day");
    type("It ends", "times");
    type("Times", "101");
    expect(says()).toBe("An Event that is added here repeats at most 100 times. Let it end sooner, or add it in the calendar itself.");
    type("Times", "100");
    expect(says()).toBe("Every day until April 16, 100 times.");
    type("Starts", "2027-01-07T02:30");
    expect(says()).toBe("The clocks go forward on March 14, 2027, so that day does not have the time when it starts. Pick another time, or let it end before that day.");
    await press("Add");
    expect([said("alert").length, state.calls]).toEqual([1, []]);
    fireEvent.click(field("All day"));
    type("Last day", "2027-01-08");
    expect(says()).toBe("An Event that repeats every day has to end before the next one starts");
  });

  it("does not any more once Never is picked again, whatever was typed", async () => {
    state.results.push("c1");
    show();
    type("What", "Swimming");
    type("Repeats", "week");
    type("Until", "2027-03-26");
    type("Repeats", "never");
    expect(labels()).toEqual([]);
    await press("Add");
    expect(state.calls).toEqual([["calendar:add", { calendarId: "fam", event: expect.not.objectContaining({ repeats: expect.anything() }) as object }]]);
  });

  it("cannot be changed while nobody knows whether it arrived", async () => {
    show();
    type("What", "Swimming");
    type("Repeats", "week");
    type("Until", "2027-03-26");
    state.results.push("c1");
    await press("Add");
    await become({ c1: { status: "notKnown" } });
    expect([field("Repeats").disabled, field("It ends").disabled, field("Until").readOnly]).toEqual([true, true, true]);
  });
});

describe("after Add", () => {
  it("says that it is on its way, then shows the week it is in, which says once that it was added", async () => {
    const router = await send("/calendar/new?day=2027-01-12");
    expect(said("status")).toEqual(["On its way to “Family”…"]);
    await become({ c1: { status: "waiting" } });
    expect(said("status")).toEqual(["On its way to “Family”…"]);
    expect([button("Adding…").getAttribute("aria-disabled"), (button("Cancel") as HTMLButtonElement).disabled, field("What").readOnly, field("Calendar").disabled, field("Theo Marlowe").matches(":disabled")]).toEqual(["true", true, true, true, true]);
    await become({ c1: { status: "sent" } });
    expect(here(router)).toBe("/calendar?week=2027-01-11");
    expect(screen.getByText("The Event was added.")).toHaveFocus();
    expect(router.state.location.state).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Next week" }));
    expect(screen.queryByText("The Event was added.")).toBeNull();
    // The form is empty the next time.
    await act(async () => void router.navigate("/calendar/new?day=2027-01-08"));
    expect(typed()).toEqual(["", "2027-01-08T09:00", "2027-01-08T10:00", "", "", "fam"]);
    expect(confirmed).not.toHaveBeenCalled();
  });

  it("goes to the plain address for this week, and a step back does not open the form again", async () => {
    const router = show("/calendar");
    state.results.push("c1");
    fireEvent.click(screen.getByRole("link", { name: "Add an Event" }));
    type("What", "Dentist");
    await press("Add");
    await become({ c1: { status: "sent" } });
    expect(here(router)).toBe("/calendar");
    await act(async () => void router.navigate(-1));
    expect([here(router), screen.queryByRole("form")]).toEqual(["/calendar", null]);
  });

  it.each([
    ["notAllowed", "The calendar takes no Events from the app right now, so nothing was added."],
    ["notTaken", "The calendar did not take the Event as it is, so nothing was added. Change it, and try again."],
    ["unavailable", "The calendar cannot be reached right now, so nothing was added. Try again in a few minutes."],
    ["gone", "The Event was added, and somebody has deleted it since. Add it again if you still want it."],
    ["somethingNew", "The Event could not be added."],
  ])("says why it failed (%s), and keeps what was typed", async (reason, words) => {
    const router = await send();
    await become({ c1: { status: "failed", reason } });
    expect([said("alert"), typed(), here(router)]).toEqual([[words], TYPED, "/calendar/new?day=2027-01-07"]);
    expect(field("What").readOnly).toBe(false);
    // Another try is another Event to the app.
    state.results.push("c2");
    type("What", "Dentist, again");
    await press("Add");
    expect(said("alert")).toEqual([]);
    expect(state.calls).toMatchObject([["calendar:add", {}], ["calendar:add", { event: { title: "Dentist, again" } }]]);
    await become({ c2: { status: "sent" } });
    expect(here(router)).toBe("/calendar");
  });

  it("says why the app refused it, and keeps what was typed", async () => {
    state.results.push(new ConvexError("The app has added as many Events as it may for now."));
    show();
    type("What", "Dentist");
    await press("Add");
    expect([said("alert"), field("What").value, button("Add").getAttribute("aria-disabled")]).toEqual([["The app has added as many Events as it may for now."], "Dentist", "false"]);
  });

  it("offers one that nobody knows of the same way again, and lets nobody change it", async () => {
    const router = await send();
    const unknown = "The calendar gave no answer, so nobody knows whether it has the Event. Try again: it is never added twice.";
    await become({ c1: { status: "notKnown" } });
    expect([said("alert"), typed(), field("What").readOnly, field("All day").disabled]).toEqual([[unknown], TYPED, true, true]);
    // Refused, say by the limit: it stays as it is.
    state.results.push(new ConvexError("Try again later."));
    await press("Try again");
    expect(said("alert")).toEqual([unknown, "Try again later."]);
    state.results.push("c2");
    await press("Try again");
    expect([said("alert"), said("status")]).toEqual([[], ["On its way to “Family”…"]]);
    expect(state.calls.slice(1)).toEqual(Array(2).fill(["calendar:tryAgain", { changeId: "c1" }]));
    await become({ c2: { status: "sent" } });
    expect(here(router)).toBe("/calendar");
  });

  it("is not known either when the app can no longer say", async () => {
    await send();
    await become({ c1: new Error("Server Error") });
    expect(said("alert")).toEqual([expect.stringMatching(/^The calendar gave no answer/)]);
    confirmed.mockReturnValue(false);
    fireEvent.click(button("Cancel"));
    expect(confirmed).toHaveBeenCalledWith("The Event may be on the calendar, or not. Leave this all the same?");
    expect(typed()).toEqual(TYPED);
  });

  it("says so while there is no connection", async () => {
    state.connection = { isWebSocketConnected: false, connectionRetries: 1 };
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    await send();
    expect(said("status")).toContain("No connection. This is saved as soon as there is one: keep this page open.");
    await act(async () => done());
    expect(said("status")).toContain("No connection. The Event is on its way, and this page says what came of it once there is one.");
  });
});

describe("a Member who leaves the page", () => {
  const goTo = (router: ReturnType<typeof show>, to: string) => act(async () => void router.navigate(to));

  it("finds what they typed, whatever day they come back for", async () => {
    const router = show();
    type("What", "Dentist");
    await goTo(router, "/calendar");
    expect(screen.getByText("You wrote an Event that is not added yet.")).toBeInTheDocument();
    await goTo(router, "/calendar/new?day=2027-01-20");
    expect([field("What").value, field("Starts").value]).toEqual(["Dentist", "2027-01-07T09:00"]);
    expect(said("status")).toEqual(["You wrote this and did not add it yet."]);
    confirmed.mockReturnValueOnce(false);
    fireEvent.click(button("Cancel"));
    expect(confirmed).toHaveBeenCalledWith("Leave this without adding what you wrote?");
    expect(field("What").value).toBe("Dentist");
    fireEvent.click(button("Cancel"));
    expect([here(router), screen.queryByText("You wrote an Event that is not added yet.")]).toEqual(["/calendar", null]);
  });

  it("finds the form empty when nothing was typed", async () => {
    const router = show();
    await goTo(router, "/calendar");
    expect(screen.queryByText("You wrote an Event that is not added yet.")).toBeNull();
    await goTo(router, "/calendar/new?day=2027-01-20");
    expect([field("Starts").value, said("status")]).toEqual(["2027-01-20T09:00", []]);
  });

  it("while it is on its way is not taken from where they are, and the form is empty after", async () => {
    const router = await send();
    await goTo(router, "/chores");
    await become({ c1: { status: "sent" } });
    expect(here(router)).toBe("/chores");
    await goTo(router, "/calendar/new");
    expect(field("What").value).toBe("");
  });

  it("while it is on its way reads later that it failed", async () => {
    const router = await send();
    await goTo(router, "/calendar");
    await goTo(router, "/calendar/new");
    expect([typed(), said("status"), field("What").readOnly]).toEqual([TYPED, ["On its way to “Family”…"], true]);
    await goTo(router, "/calendar");
    await become({ c1: { status: "failed", reason: "unavailable" } });
    expect(screen.getByText("You wrote an Event that is not added yet.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Add an Event" }));
    expect([typed(), said("alert")]).toEqual([TYPED, ["The calendar cannot be reached right now, so nothing was added. Try again in a few minutes."]]);
  });

  it("by signing out is asked first, and is led back to it", async () => {
    const router = show();
    type("What", "Dentist");
    await goTo(router, "/chores");
    fireEvent.click(button("Sign out"));
    expect(screen.getByText(/^What you wrote about an Event is not saved\./)).toBeInTheDocument();
    fireEvent.click(button("Go back to it"));
    expect([here(router), field("What").value]).toEqual(["/calendar/new", "Dentist"]);
    expect(state.signOut).not.toHaveBeenCalled();
  });

  // The Event goes on without them. "It is lost" would have them add it twice.
  it.each(["waiting", "notKnown"] as const)("by signing out while it is %s is not told that it is lost", async (status) => {
    await send();
    await become({ c1: { status } });
    fireEvent.click(button("Sign out"));
    expect(screen.getByRole("heading", { name: "Sign out now?" })).toHaveFocus();
    const asked = screen.getByText(/^An Event you added may not be on its calendar yet, and once you sign out the app does not tell you whether it got there\./);
    expect(asked).toHaveTextContent(/you are signed out in 30 seconds\.$/);
    // It may fail while the question is there, and then it is lost after all.
    await become({ c1: { status: "failed", reason: "unavailable" } });
    expect(screen.getByText(/^What you wrote about an Event is not saved\..*it is lost\.$/)).toBeInTheDocument();
    fireEvent.click(button("Go back to it"));
    expect(typed()).toEqual(TYPED);
  });

  it("by signing out leaves by itself once the calendar has the Event", async () => {
    await send();
    fireEvent.click(button("Sign out"));
    expect(state.signOut).not.toHaveBeenCalled();
    await become({ c1: { status: "sent" } });
    await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
  });

  it("because the session ended reads that it is gone only when it was not sent", async () => {
    await send();
    state.signedIn = false;
    await refresh();
    expect([said("alert"), screen.queryByRole("heading", { name: "Add an Event" })]).toEqual([[], null]);
    cleanup();
    state.signedIn = true;
    show();
    type("What", "Dentist");
    state.signedIn = false;
    await refresh();
    expect(said("alert")).toEqual(["Your session ended before what you wrote or marked was saved, so it is gone. Sign in to do it again."]);
  });
});

it("leaves nothing of the Event in the address, the title, the history, the storage or the log", async () => {
  const router = await send("/calendar/new?day=2027-01-12");
  await become({ c1: { status: "failed", reason: "notTaken" } });
  await act(async () => void router.navigate("/calendar"));
  const everywhere = leftBehind(router.state, document.title, { ...localStorage }, { ...sessionStorage }, window.history.state, logged.mock.calls);
  expect(everywhere).not.toMatch(/Dentist|Example Street|card/);
  expect(within(document.body).queryByText(/Dentist/)).toBeNull();
});
