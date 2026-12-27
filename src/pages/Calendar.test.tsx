// The page of the week and the page of an Event, by the clock of New York. What a
// day may say, and the times, are tested in lib/week.test.ts: here, that the pages
// say them. All Events are made up.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copiesOf, withoutAge } from "../test/calendars";
import { leftBehind } from "../test/leftBehind";

const state = vi.hoisted(() => ({
  // What each query answers, by its name, or by a function of what it is asked.
  answers: {} as Record<string, unknown>,
  asked: [] as [string, unknown][],
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
}));
vi.mock("convex/react", async () => {
  const { queriesFrom } = await import("../test/queriesFrom");
  const useQuery = (query: Parameters<typeof getFunctionName>[0], args: object) => {
    const name = getFunctionName(query);
    state.asked.push([name, args]);
    const answer = state.answers[name];
    const given = typeof answer === "function" ? answer(args) : answer;
    if (given instanceof Error) throw given;
    return given;
  };
  return { useQuery, useQueries: queriesFrom(useQuery), useMutation: () => vi.fn(), useConvexConnectionState: () => state.connection };
});
vi.mock("../lib/time", async (original) => ({ ...(await original<object>()), deviceTimeZone: () => "America/New_York" }));

import { Calendar } from "./Calendar";
import { CalendarEvent } from "./CalendarEvent";
import { OpenForms } from "./openForms";
import type { Doc } from "../../convex/_generated/dataModel";

const viewer = { _id: "dana", role: "parent" } as unknown as Doc<"members">;

const DAY_MS = 86_400_000;
const day = (date: string) => Date.parse(`${date}T00:00Z`) / DAY_MS;
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00-05:00`);
const NOW = at("2027-01-06", "15:10");
const MONDAY = day("2027-01-04");
const read = { lastReadAt: NOW - 4 * 60_000, freshUntil: NOW + 60 * 60_000, readFrom: MONDAY - 35, readTo: MONDAY + 400 };
const family = { _id: "fam", name: "Family", color: "teal", ...read };
const parents = { _id: "par", name: "Parents", color: "purple", ...read };
const event = (id: string, title: string, date: string, from: string, to: string, over: object = {}) => ({
  _id: id,
  isBusy: false,
  title,
  allDay: false,
  firstDay: day(date),
  lastDay: day(date),
  startAt: at(date, from),
  endAt: at(date, to),
  startZone: "America/New_York",
  endZone: "America/New_York",
  calendarIds: ["fam"],
  who: [],
  ...over,
});
const allDay = (id: string, title: string, first: string, last = first) => event(id, title, first, "00:00", "00:00", { allDay: true, lastDay: day(last), startAt: undefined, endAt: undefined, startZone: undefined, endZone: undefined });
const dana = { _id: "dana", name: "Dana Marlowe" };
const alex = { _id: "alex", name: "Alex Marlowe" };
const SOCCER = event("e1", "Soccer practice", "2027-01-05", "16:30", "17:30", { who: [{ _id: "theo", name: "Theo Marlowe" }] });
const DINNER = event("e2", "Dinner at the neighbors'", "2027-01-10", "18:00", "21:00", { calendarIds: ["fam", "par"] });
const BUDGET = event("e3", "Budget evening", "2027-01-06", "20:00", "21:00", { calendarIds: ["par"], who: [dana, alex] });
const chore = (id: string, title: string, over: object) => ({ _id: id, title, points: 1, repeats: "never", timeZone: "America/New_York", status: "open", version: 1, ...over });

function putWeek(events: object[], { calendars = [family, parents], more = false }: { calendars?: Parameters<typeof copiesOf>[0]; more?: boolean } = {}) {
  state.answers["calendar:week"] = { calendars: withoutAge(calendars), events, more };
  state.answers["calendar:copies"] = copiesOf(calendars);
}
// A week that is there, and no other: each is asked for as it comes.
function onlyThisWeek(events: object[]) {
  putWeek(events);
  const thisWeek = state.answers["calendar:week"];
  state.answers["calendar:week"] = ({ first }: { first: number }) => (first === MONDAY ? thisWeek : undefined);
}
const putChores = (...chores: object[]) => void (state.answers["chores:list"] = { chores, confirmed: [], points: [] });

function show(address: string | { pathname: string; state: unknown } = "/calendar") {
  const router = createMemoryRouter(
    [
      {
        element: (
          <OpenForms onUnsaved={() => {}}>
            <Outlet />
          </OpenForms>
        ),
        children: [
          { path: "/calendar", element: <Calendar viewer={viewer} /> },
          { path: "/calendar/event/:id", element: <CalendarEvent viewer={viewer} /> },
          { path: "/chores", element: null },
        ],
      },
    ],
    { initialEntries: [address] },
  );
  const { rerender } = render(<RouterProvider router={router} />);
  return { router, again: () => rerender(<RouterProvider key="again" router={router} />) };
}
const days = () => within(screen.getByRole("list", { name: /^The week, / })).getAllByRole("listitem").filter((li) => li.classList.contains("day"));
const textOf = (el: Element) => el.textContent!.replace(/\s+/g, " ");
// What each day says under its date.
const said = () => days().map((li) => textOf(li.querySelector(".day-items")!));
const names = (li: Element) => [...li.querySelectorAll(".ev-title")].map((el) => el.textContent);
const link = (name: string | RegExp) => screen.getByRole("link", { name });

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  state.answers = {};
  state.asked = [];
  state.connection = { isWebSocketConnected: true, connectionRetries: 0 };
  putWeek([SOCCER, BUDGET, DINNER]);
  putChores();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the week", () => {
  it("is this one, from Monday, with today marked for the eye and for a screen reader", () => {
    show();
    expect(state.asked).toContainEqual(["calendar:week", { first: MONDAY }]);
    expect(screen.getByRole("heading", { level: 2, name: "This week, Jan 4 to Jan 10" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 }).map(textOf).map((name) => name.replace(/^\D+\d+/, ""))).toEqual([
      "Monday, January 4",
      "Tuesday, January 5",
      "Wednesday, January 6, today",
      "Thursday, January 7",
      "Friday, January 8",
      "Saturday, January 9",
      "Sunday, January 10",
    ]);
    expect(days().map((li) => li.getAttribute("aria-current"))).toEqual([null, null, "date", null, null, null, null]);
  });

  it("has each Event on its day, with its times, whom it is for and its calendars, and says Nothing on an empty day", () => {
    show();
    expect(said()).toEqual([
      "Nothing",
      "Soccer practice 4:30 to 5:30 PM · Theo Calendar: Family",
      "Budget evening 8:00 to 9:00 PM · Dana, Alex Calendar: Parents",
      "Nothing",
      "Nothing",
      "Nothing",
      "Dinner at the neighbors' 6:00 to 9:00 PM Calendars: Family, Parents",
    ]);
    // Its first calendar's color, and a dot for each when there are more.
    expect(link(/^Dinner/)).toHaveAttribute("data-color", "teal");
    expect([...link(/^Dinner/).querySelectorAll("[data-color]")].map((el) => el.getAttribute("data-color"))).toEqual(["teal", "purple"]);
    expect(link(/^Budget/)).toHaveAttribute("data-color", "purple");
    expect(link(/^Budget/).querySelector("[data-color]")).toBeNull();
    expect(link(/^Soccer/)).toHaveAttribute("href", "/calendar/event/e1");
  });

  it("shows one that lasts on each of its days, and one that takes all day before the others", () => {
    putWeek([SOCCER, event("s", "Sleepover at Kit's", "2027-01-09", "18:00", "00:00", { endAt: at("2027-01-10", "09:00") }), DINNER, allDay("t", "Trip to the lake", "2027-01-03", "2027-01-05"), allDay("r", "Recycling goes out", "2027-01-08")]);
    show();
    expect(days().map(names)).toEqual([["Trip to the lake"], ["Trip to the lake", "Soccer practice"], [], [], ["Recycling goes out"], ["Sleepover at Kit's"], ["Sleepover at Kit's", "Dinner at the neighbors'"]]);
    expect(said()[0]).toBe("Trip to the lake All day, day 2 of 3 Calendar: Family");
    expect(said()[5]).toMatch(/^Sleepover at Kit's From 6:00 PM, until Sun 9:00 AM/);
    expect(said()[6]).toMatch(/^Sleepover at Kit's Until 9:00 AM/);
  });

  it("says Busy for a private Event, and both times for one in another time zone", () => {
    putWeek([event("b", "", "2027-01-08", "12:00", "13:00", { isBusy: true, title: undefined }), event("n", "", "2027-01-07", "12:00", "13:00", { title: undefined }), event("p", "Call with Paris", "2027-01-05", "10:00", "11:00", { startZone: "Europe/Paris", endZone: "Europe/Paris" })]);
    show();
    expect(said()[4]).toBe("Busy 12:00 to 1:00 PM Calendar: Family");
    expect(said()[3]).toMatch(/^No title/);
    expect(said()[1]).toMatch(/^Call with Paris 10:00 to 11:00 AM 4:00 to 5:00 PM in Paris/);
  });

  it("shows the Chores due after the Events, as ways to the Chores", () => {
    putChores(chore("c1", "Water the plants", { dueAt: at("2027-01-06", "18:00"), assigneeId: "wren", assigneeName: "Wren Marlowe" }), chore("c2", "Feed the fish", { dueAt: at("2027-01-07", "08:00"), status: "done" }), chore("c3", "Rake the leaves", {}));
    show();
    expect(names(days()[2])).toEqual(["Budget evening", "Water the plants"]);
    expect(link(/^Water the plants Chore, Due 6:00\sPM · Wren$/)).toHaveAttribute("href", "/chores");
    expect(said()[3]).toBe("Nothing");
    expect(within(screen.getByRole("list", { name: "What is shown" })).getAllByRole("listitem").map(textOf)).toEqual(["Family", "Parents", "Chores"]);
  });

  it("leaves the Chores out, without a word, for a Member without Access to them", () => {
    state.answers["chores:list"] = new ConvexError("No Access to Chores and Rewards");
    show();
    expect(said()[0]).toBe("Nothing");
    expect(within(screen.getByRole("list", { name: "What is shown" })).getAllByRole("listitem").map(textOf)).toEqual(["Family", "Parents"]);
    expect(screen.queryByRole("status")).toBeNull();
    expect(logged).not.toHaveBeenCalled();
  });

  it("says which color is which calendar, and when the oldest of them was read", () => {
    putWeek([], { calendars: [family, { ...parents, lastReadAt: NOW - 20 * 60_000 }] });
    show();
    expect(screen.getByText("Read 20 min ago")).toBeInTheDocument();
  });
});

describe("another week", () => {
  it("is a step away, at an address of its own, and says its name to a screen reader", () => {
    const { router } = show();
    expect(screen.queryByRole("link", { name: "Back to today" })).toBeNull();
    fireEvent.click(link("Next week"));
    expect(router.state.location.search).toBe("?week=2027-01-11");
    expect(state.asked.filter(([name]) => name === "chores:list").at(-1)).toEqual(["chores:list", {}]);
    expect(state.asked).toContainEqual(["calendar:week", { first: MONDAY + 7 }]);
    const name = screen.getByRole("heading", { level: 2 });
    expect(name).toHaveTextContent(/^Jan 11 to Jan 17$/);
    expect(name).toHaveAttribute("aria-live", "polite");
    fireEvent.click(link("Last week"));
    fireEvent.click(link("Last week"));
    expect(router.state.location.search).toBe("?week=2026-12-28");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^Dec 28, 2026 to Jan 3, 2027$/);
  });

  it("leads back to today, and the focus goes with it", () => {
    const { router } = show("/calendar?week=2027-02-03");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^Feb 1 to Feb 7$/);
    fireEvent.click(link("Back to today"));
    expect(router.state.location).toMatchObject({ pathname: "/calendar", search: "" });
    expect(screen.getByRole("heading", { level: 2 })).toHaveFocus();
    expect(screen.queryByRole("link", { name: "Back to today" })).toBeNull();
  });

  it("is come back to from an Event, by its first day and nothing else", () => {
    putWeek([event("e9", "Dentist", "2027-01-12", "09:15", "10:00")]);
    const { router } = show("/calendar?week=2027-01-14");
    fireEvent.click(link(/^Dentist/));
    expect(router.state.location).toMatchObject({ pathname: "/calendar/event/e9", state: { week: "2027-01-11" } });
  });

  it("stays the week's frame while it loads, and is not called empty", () => {
    const { again } = show();
    onlyThisWeek([SOCCER]);
    again();
    fireEvent.click(link("Next week"));
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("Jan 11 to Jan 17");
    expect(said()).toEqual(Array(7).fill("Loading…"));
  });

  // The Chores are there already, and alone they look like all of a day.
  it("says that it loads also on a day that has a Chore", () => {
    putChores(chore("c1", "Water the plants", { dueAt: at("2027-01-13", "18:00") }));
    onlyThisWeek([SOCCER]);
    show("/calendar");
    fireEvent.click(link("Next week"));
    expect(said()[2]).toBe("Water the plants Chore, Due 6:00 PMLoading…");
  });
});

// A day says "Nothing" only when the app knows that there is nothing.
describe("a week the app does not know all of", () => {
  const shown = () => ({ note: screen.queryByRole("status")?.textContent, days: said() });

  it("names each calendar that is missing, and calls no day empty", () => {
    putWeek([SOCCER], { calendars: [{ ...family, trouble: "notRead", lastReadAt: NOW - 3 * 60 * 60_000 }, { ...parents, trouble: "notShared" }, { _id: "band", name: "Band", color: "orange" }] });
    show();
    expect(shown().note).toBe("“Parents” is no longer shared with the app, so its Events are missing here.“Band” has not been read yet, so its Events are missing here.“Family” could not be read. You see it as it was 3 h ago.");
    expect(shown().days[0]).toBe("Not known");
    expect(shown().days[1]).toMatch(/^Soccer practice .*There may be more$/);
  });

  it("says where the copy ends", () => {
    putWeek([], { calendars: [{ ...family, readTo: MONDAY + 5 }] });
    show();
    expect(shown().note).toBe("The app has the Events of “Family” up to Jan 7. Later ones are missing here.");
    expect(shown().days).toEqual(["Nothing", "Nothing", "Nothing", "Nothing", "Not known", "Not known", "Not known"]);
  });

  it("says that it is cut", () => {
    putWeek([SOCCER], { more: true });
    show();
    expect(shown().note).toBe("This week has more Events than the app can show. Some are missing here.");
    expect(shown().days.filter((text) => text === "Nothing")).toEqual([]);
  });

  it("says that the copy is old, also when it grew old on an open page", async () => {
    putWeek([], { calendars: [{ ...family, freshUntil: NOW + 30 * 60_000 }] });
    const { again } = show();
    expect(said()).toEqual(Array(7).fill("Nothing"));
    vi.setSystemTime(NOW + 31 * 60_000);
    await act(async () => again());
    expect(shown()).toEqual({ note: "“Family” was last read 35 min ago. What changed since is missing here.", days: Array(7).fill("Nothing when last read") });
  });

  it("says that there is no connection, and shows what it has", () => {
    state.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    show();
    expect(screen.getByText("No connection. What you see here may be out of date.")).toBeInTheDocument();
    expect(said()[0]).toBe("Nothing when last read");
    expect(said()[1]).toMatch(/^Soccer practice/);
  });

  // The app is told how old each copy is apart from the Events.
  it("calls no day empty until it knows how old the copies are, nor when it is told nothing of one", () => {
    putWeek([]);
    state.answers["calendar:copies"] = undefined;
    const { again } = show();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByText("Nothing")).toBeNull();
    state.answers["calendar:copies"] = copiesOf([family]);
    again();
    expect(shown()).toEqual({ note: "“Parents” was last read some time ago. What changed since is missing here.", days: Array(7).fill("Nothing when last read") });
    cleanup();
    state.answers["calendar:copies"] = new Error("Server Error");
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The Calendar could not load. Try again in a moment.");
  });

  it("says that a week it never loaded is not known, without a connection", () => {
    onlyThisWeek([]);
    const { again } = show();
    state.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    again();
    fireEvent.click(link("Next week"));
    expect(said()).toEqual(Array(7).fill("Not known"));
  });

  it("says that a day is not known while the Chores never came, without a connection", () => {
    state.answers["chores:list"] = undefined;
    state.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    show();
    expect(said()[0]).toBe("Not known");
    expect(said()[1]).toMatch(/^Soccer practice .*There may be more$/);
  });

  it("says that the Chores are missing when they fail, and logs nothing of the answer", () => {
    state.answers["chores:list"] = new Error("Server Error: Feed the fish");
    show();
    expect(shown().note).toBe("The Chores could not load, so they are missing here.");
    expect(shown().days[0]).toBe("Not known");
    expect(logged.mock.calls).toEqual([["The Chores of the week could not load"]]);
  });

  it("says that it could not load", () => {
    state.answers["calendar:week"] = new Error("Server Error");
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The Calendar could not load. Try again in a moment.");
    expect(screen.getByRole("heading", { level: 1, name: "Calendar" })).toBeInTheDocument();
    expect(screen.queryByText("Nothing")).toBeNull();
  });
});

describe("without a calendar", () => {
  // True when none is connected, and also for a Member who may see none of those
  // that are: the backend gives both the same answer (ADR-0013).
  it("the address says that none is shown to this Member, and draws no week", () => {
    putWeek([], { calendars: [] });
    show();
    expect(screen.getByText("No calendar is shown to you yet.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing")).toBeNull();
    expect(screen.queryAllByRole("link")).toEqual([]);
  });

  it("a Member whose Access is Off reads that", () => {
    state.answers["calendar:week"] = new ConvexError("No Access to Calendar");
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Calendar");
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("the page of an Event", () => {
  const seen = (over: object) => ({ ...family, seenBy: "everyone", ...over });
  const open = ({ calendars = [seen({})], ...over }: { calendars?: ReturnType<typeof seen>[]; [field: string]: unknown } = {}) => {
    const { calendarIds: _, ...e } = SOCCER;
    state.answers["calendar:event"] = { ...e, place: "Mill Park, field 2", notes: "Bring the blue shirt.\n\n<b>Pick-up</b> at the gate.", link: "https://calendar.example.com/e1", isCut: false, calendars: withoutAge(calendars), ...over };
    state.answers["calendar:copies"] = copiesOf(calendars);
  };
  const facts = () => screen.getAllByRole("term").map((term, i) => `${term.textContent}: ${textOf(screen.getAllByRole("definition")[i]).trim()}`);

  it("says when, whom it is for, where, on which calendar and who sees that", () => {
    open();
    show("/calendar/event/e1");
    expect(state.asked).toContainEqual(["calendar:event", { eventId: "e1" }]);
    expect(screen.getByRole("heading", { level: 1, name: "Soccer practice" })).toBeInTheDocument();
    expect(facts()).toEqual(["When: Tuesday, January 5 4:30 to 5:30 PM", "For: Theo Marlowe", "Place: Mill Park, field 2", "Calendar: Family Seen by everyone"]);
  });

  it("shows its notes as the plain text they are", () => {
    open();
    show("/calendar/event/e1");
    expect(document.querySelector(".event-text b")).toBeNull();
    expect(screen.getByText(/<b>Pick-up<\/b> at the gate\./).textContent).toBe("Bring the blue shirt.\n\n<b>Pick-up</b> at the gate.");
  });

  it("names every calendar it is on, each with who sees it", () => {
    open({ calendars: [seen({}), seen({ _id: "par", name: "Parents", seenBy: "parents" }), seen({ _id: "band", name: "Band", seenBy: [dana, alex] })], place: undefined, who: [] });
    show("/calendar/event/e1");
    expect(facts().slice(1)).toEqual(["Calendar: Family Seen by everyone", "Calendar: Parents Seen by Parents only", "Calendar: Band Seen by Dana Marlowe, Alex Marlowe"]);
  });

  it("opens in Google Calendar, in a tab of its own that learns nothing of this one", () => {
    open();
    show("/calendar/event/e1");
    const out = link("Open in Google Calendar, in a new tab");
    expect(out).toHaveAttribute("href", "https://calendar.example.com/e1");
    expect(out).toHaveAttribute("target", "_blank");
    expect(out).toHaveAttribute("rel", "noopener noreferrer");
    cleanup();
    open({ link: undefined });
    show("/calendar/event/e1");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says no more of a private one than its times", () => {
    open({ isBusy: true, title: undefined, place: undefined, notes: undefined, who: [] });
    show("/calendar/event/e1");
    expect(screen.getByRole("heading", { level: 1, name: "Busy" })).toBeInTheDocument();
    expect(screen.getByText("This Event is private. The app knows its times and nothing else.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Notes" })).toBeNull();
  });

  it("says when its copy is old, and when its text is cut", () => {
    open({ isCut: true, calendars: [seen({ freshUntil: NOW - 1, lastReadAt: NOW - 2 * DAY_MS })] });
    show("/calendar/event/e1");
    expect(screen.getByRole("status")).toHaveTextContent("“Family” was last read 2 days ago. What changed since is missing here.");
    expect(screen.getByText("This Event has more text than the app keeps. All of it is in Google Calendar.")).toBeInTheDocument();
  });

  it("says no more than the backend for one that is gone or not this Member's", () => {
    state.answers["calendar:event"] = new ConvexError("There is no such Event, or you may not open it");
    show("/calendar/event/e1");
    expect(screen.getByRole("alert")).toHaveTextContent("There is no such Event, or you may not open it");
  });

  // Whoever uses this device next sees the address, the title and the history.
  it("leaves nothing of the Event in the address, the title, the history, the storage or the log", () => {
    const written = (["pushState", "replaceState"] as const).map((name) => vi.spyOn(window.history, name));
    putWeek([SOCCER]);
    open();
    const { router } = show();
    fireEvent.click(link(/^Soccer practice/));
    expect(screen.getByRole("heading", { level: 1, name: "Soccer practice" })).toBeInTheDocument();
    const kept = leftBehind(document.title, router.state.location, { ...localStorage }, { ...sessionStorage }, window.history.state, written.map((spy) => spy.mock.calls), logged.mock.calls);
    expect(kept).toContain("/calendar/event/e1");
    expect(kept).not.toMatch(/soccer|practice|Mill|shirt|Theo|Family/i);
  });
});
