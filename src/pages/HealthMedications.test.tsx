import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Schedule } from "../../convex/lib/medicationRules";
import { dayOf } from "../../convex/lib/repeat";
import type { AsNeeded, DueDose, Mark, PastDoses } from "../lib/medications";
import { deviceTimeZone } from "../lib/time";
import { leftBehind } from "../test/leftBehind";

type Medication = { _id: string; name: string; schedules: Schedule[]; remind: boolean; stoppedAt?: number; version: number };

const state = vi.hoisted(() => ({
  viewer: undefined as unknown,
  signedIn: true,
  people: undefined as unknown,
  medications: {} as Record<string, Medication[]>,
  scheduled: {} as Record<string, DueDose[]>,
  asNeeded: {} as Record<string, AsNeeded[]>,
  // What was taken as needed in the past and by whom, and when the first Dose was.
  takenBefore: [] as PastDoses["asNeeded"],
  takenBy: "dana",
  since: 0,
  endedAt: Infinity,
  windows: new Set<string>(),
  // What was asked for, and whether as an app that knows every few days.
  known: new Set<string>(),
  mayMark: true,
  mayCorrect: true,
  asked: {} as Record<string, unknown[]>,
  // Where a Member's Reminders go, and what this device does with them.
  reach: { isSetUp: true, hasDevice: true, mayOpen: true },
  device: { unsupported: null as string | null, endpoint: null as string | null, isMine: false },
  // A query that fails, or loads, by its name.
  answers: {} as Record<string, unknown>,
  calls: [] as [string, unknown][],
  // What a change does before it answers, as the live queries show it.
  effect: () => {},
  result: { status: "applied" } as unknown,
  failure: null as Error | null,
  answer: null as Promise<void> | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  signOut: vi.fn(),
}));

const listeners = vi.hoisted(() => new Set<() => void>());
const useLive = () => {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
};
const refresh = () => act(() => listeners.forEach((again) => again()));

type Args = { memberId: string; medicationId: string; from: number; until: number; knowsEvery?: boolean };
function answerOf(name: string, args: Args): unknown {
  if (name.startsWith("health:medication")) state.known.add(`${name} ${args.knowsEvery}`);
  if (name in state.answers) return state.answers[name] === "loading" ? undefined : state.answers[name];
  if (name === "members:viewer") return state.viewer;
  if (name === "health:people") return state.people;
  if (["health:latest", "health:recent", "health:observations", "health:visits", "health:visitsAsked"].includes(name)) return [];
  if (name === "health:visitsSince") return { visits: [], more: false };
  if (name === "health:medicationsAsked") return state.asked[args.memberId] ?? [];
  if (name === "health:medications") {
    const all = state.medications[args.memberId] ?? [];
    return { taken: all.filter((m) => m.stoppedAt === undefined), stopped: all.filter((m) => m.stoppedAt !== undefined), moreStopped: false, reach: state.reach };
  }
  if (name === "health:hasReminders") return (state.medications.dana ?? []).some((m) => m.remind);
  if (name === "push:config") return { publicKey: "key" };
  if (name === "push:isOn") return state.device.isMine;
  if (name === "health:doses") {
    const scheduled = (state.scheduled[args.memberId] ?? []).filter(({ dueAt }) => dueAt >= args.from && dueAt < args.until);
    return { scheduled, asNeeded: state.asNeeded[args.memberId] ?? [], mayMark: state.mayMark };
  }
  if (name === "health:pastDoses") {
    state.windows.add(`${args.memberId} ${new Date(args.from).toDateString()} to ${new Date(args.until).toDateString()}`);
    const isIn = (at: number) => at >= args.from && at < args.until;
    return {
      scheduled: (state.scheduled[args.memberId] ?? []).filter(({ dueAt }) => isIn(dueAt)),
      asNeeded: args.memberId === state.takenBy ? state.takenBefore.filter(({ dose }) => isIn(dose.at)) : [],
      olderUntil: state.since < args.from ? Math.min(args.from, state.endedAt) : undefined,
      mayMark: state.mayMark,
      mayCorrect: state.mayCorrect,
    };
  }
  if (name === "health:medication") {
    return Object.values(state.medications).flat().find(({ _id }) => _id === args.medicationId) ?? new ConvexError("No such record, or it is not yours to open");
  }
  // What the rest of the app asks for is not under test here.
  return undefined;
}
const thrown = (value: unknown) => {
  if (value instanceof Error) throw value;
  return value;
};
type Query = Parameters<typeof getFunctionName>[0];
vi.mock("convex/react", () => ({
  useConvexAuth: () => {
    useLive();
    return { isLoading: false, isAuthenticated: state.signedIn };
  },
  useAction: () => vi.fn(),
  useQuery: (query: Query, args: Args) => {
    useLive();
    return thrown(answerOf(getFunctionName(query), args));
  },
  useQueries: (queries: Record<string, { query: Query; args: Args }>) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answerOf(getFunctionName(query), args)]));
  },
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: () => {} }),
  useMutation: (mutation: Query) => async (args: unknown) => {
    state.calls.push([getFunctionName(mutation), args]);
    await state.answer;
    if (state.failure) throw state.failure;
    state.effect();
    listeners.forEach((again) => again());
    return state.result;
  },
  useConvexConnectionState: () => state.connection,
}));
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: state.signOut }) }));
vi.mock("../lib/push", async (original) => ({
  ...(await original<object>()),
  forgetDeviceOnSignOut: async () => {},
  pushUnsupported: () => state.device.unsupported,
  currentSubscription: async () => (state.device.endpoint ? { endpoint: state.device.endpoint } : null),
}));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: vi.fn() }));

const { default: App } = await import("../App");

const MIN = 60_000;
const day = (date: number, hour = 0, minute = 0) => new Date(2026, 11, date, hour, minute).getTime();
const NOW = day(26, 10);
const zone = deviceTimeZone();
const dana = { _id: "dana", name: "Dana Marlowe", role: "parent" } as unknown as Doc<"members">;
const theo = { _id: "theo", name: "Theo Marlowe", role: "child" } as unknown as Doc<"members">;
const FAMILY = [
  { _id: "dana", name: "Dana Marlowe", isMe: true },
  { _id: "theo", name: "Theo Marlowe", isMe: false },
];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const timing = (over: Partial<Schedule> = {}): Schedule => ({ amount: "10 mg", times: [480, 1200], days: EVERY_DAY, timeZone: zone, from: day(1), ...over });
const medication = (_id: string, name: string, over: Partial<Schedule> = {}, rest: Partial<Medication> = {}): Medication => ({ _id, name, schedules: [timing(over)], remind: false, version: 1, ...rest });
const me = { name: "Dana Marlowe", isMe: true };
const avery = { name: "Avery Marlowe", isMe: false };
const mark = (at: number, by = me, status = "taken", _id = "d1") => ({ _id, status, at, by }) as Mark;
const due = (medicationId: string, name: string, dueAt: number, dose?: Mark) => ({ medicationId, name, amount: "10 mg", timeZone: zone, dueAt, dose }) as unknown as DueDose;
const asNeeded = (last: Mark[]) => ({ medicationId: "drops", name: "Blue drops", amount: "2 drops", from: day(1), until: undefined, last }) as unknown as AsNeeded;

const settle = () => vi.advanceTimersByTime(1000);
// How far down the page the row of the White tablet is, which jsdom cannot say.
function whiteStandsAt(y: number) {
  const top = { y };
  vi.spyOn(HTMLLIElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { top: this.textContent!.startsWith("White") ? top.y : 0 } as DOMRect;
  });
  return top;
}
function show(at: string | { pathname: string; state: unknown } = "/health/medications", viewer = dana) {
  state.viewer = viewer;
  if (viewer === theo) state.people = [{ _id: "theo", name: "Theo Marlowe", isMe: true }];
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  settle();
  return router;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) => expect(screen.queryByRole("button", { name })).toBeNull();
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const rows = (name: string) =>
  within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((row) => row.textContent!.replaceAll("\u00a0", " "));
const said = (text: string) => waitFor(() => expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain(text));
const marked = (...args: object[]) => expect(state.calls).toEqual(args.map((a) => ["health:markDose", a]));
// Another device's change, or one's own, as the live query brings it.
const now = (...scheduled: DueDose[]) => (state.scheduled.dana = scheduled);
// The other Parent marks and corrects a Child's Doses, and never Dana's.
const THEOS = { pathname: "/health/medications", state: { whose: "theo" } };
const theos = (...scheduled: DueDose[]) => Object.assign(state, { takenBy: "theo", scheduled: { ...state.scheduled, theo: scheduled } });

const MORNING = day(26, 8);
const EVENING = day(26, 20);
const taken = /^Mark as taken: White tablet 10 mg, 8:00 AM$/;
const MOVED = "The list changed just as you tapped, so that tap did not count. Look at it, then tap again.";

let logged: ReturnType<typeof vi.spyOn>;
let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "performance"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  localStorage.clear();
  vi.stubGlobal("Notification", { permission: "default" });
  Object.assign(state, {
    signedIn: true,
    people: FAMILY,
    medications: { dana: [medication("white", "White tablet")], theo: [medication("syrup", "Cough syrup", { amount: "5 ml", times: [450] })] },
    scheduled: { dana: [due("white", "White tablet", MORNING), due("white", "White tablet", EVENING)], theo: [due("syrup", "Cough syrup", MORNING)] },
    asNeeded: {},
    takenBefore: [],
    takenBy: "dana",
    since: day(1),
    endedAt: Infinity,
    windows: new Set(),
    known: new Set(),
    mayMark: true,
    mayCorrect: true,
    asked: {},
    reach: { isSetUp: true, hasDevice: true, mayOpen: true },
    device: { unsupported: null, endpoint: null, isMine: false },
    answers: {},
    calls: [],
    effect: () => {},
    result: { status: "marked" },
    failure: null,
    answer: null,
    connection: { isWebSocketConnected: true, connectionRetries: 0 },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  state.signOut.mockReset();
});

describe("today's Doses", () => {
  it("come first, each with where it stands, who marked it and when", () => {
    theos(
      due("white", "White tablet", MORNING, mark(day(26, 8, 5), avery)),
      due("oval", "Oval tablet", day(26, 9), mark(day(26, 9, 30), me, "missed", "d2")),
      due("red", "Red tablet", day(26, 9, 30), mark(day(26, 9, 50), avery, "takenBack", "d3")),
      due("pink", "Pink tablet", day(26, 10, 30)),
      due("white", "White tablet", EVENING),
    );
    show(THEOS);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Doses today for Theo", "What Theo takes"]);
    expect(rows("Doses today for Theo")).toEqual([
      "White tablet 10 mg8:00 AMMarked as taken at 8:05 AM by Avery MarloweTake the mark backTaken",
      "Oval tablet 10 mg9:00 AMMarked as missed at 9:30 AM by youTake the mark backMissed",
      "Red tablet 10 mg9:30 AM · 30 min agoNot marked now. Avery Marlowe took the mark back at 9:50 AM.Mark as missedMark as taken",
      "Pink tablet 10 mg10:30 AMNot marked yetMark as taken",
      "White tablet 10 mg8:00 PMNot marked yetMark as taken early",
    ]);
    // Said aloud too, no button is what is so: each is what it does.
    const names = within(screen.getByRole("list", { name: "Doses today for Theo" })).getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual([
      "Take the mark back: White tablet 10 mg, 8:00 AM",
      "Take the mark back: Oval tablet 10 mg, 9:00 AM",
      "Mark as missed: Red tablet 10 mg, 9:30 AM",
      "Mark as taken: Red tablet 10 mg, 9:30 AM",
      "Mark as taken: Pink tablet 10 mg, 10:30 AM",
      "Mark as taken early: White tablet 10 mg, 8:00 PM",
    ]);
  });

  it("read as taken only once that is saved", async () => {
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    state.effect = () => now(due("white", "White tablet", MORNING, mark(NOW)), due("white", "White tablet", EVENING));
    show();
    // As Safari does with a tap: the page has the focus, not the button.
    screen.getByRole("main").focus();
    fireEvent.click(button(taken));
    marked({ medicationId: "white", dueAt: MORNING, status: "taken" });
    expect(rows("Doses today")[0]).toBe("White tablet 10 mg8:00 AM · 2 h agoNot marked yetMark as missedSaving…");
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    await act(async () => answer());
    expect(rows("Doses today")[0]).toBe("White tablet 10 mg8:00 AMMarked as taken at 10:00 AM by youUndoTaken");
    // The button is gone, and the keyboard goes to what the row says now.
    await waitFor(() => expect(screen.getByText("Marked as taken at 10:00 AM by you")).toHaveFocus());
  });

  it("are marked once by two taps, and by more", async () => {
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    show();
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole("button", { name: i === 0 ? taken : "Saving…" }));
    await act(async () => answer());
    expect(state.calls).toHaveLength(1);
  });

  it("let a tap count only for what was in sight when it was made", async () => {
    const top = whiteStandsAt(200);
    theos(due("oval", "Oval tablet", MORNING), due("white", "White tablet", MORNING));
    show(THEOS);
    // Avery's phone marks the first one, and the rows below it move.
    top.y = 150;
    theos(due("oval", "Oval tablet", MORNING, mark(NOW, avery)), due("white", "White tablet", MORNING));
    refresh();
    vi.advanceTimersByTime(300);
    fireEvent.click(button(taken));
    expect(screen.getByRole("alert")).toHaveTextContent(MOVED);
    fireEvent.click(button(/^Take the mark back: Oval/));
    expect(confirmed).not.toHaveBeenCalled();
    expect(state.calls).toEqual([]);
    settle();
    fireEvent.click(button(taken));
    marked({ medicationId: "white", dueAt: MORNING, status: "taken" });
    await act(async () => {});
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("can be marked one right after the other, also when a row is a line shorter then", async () => {
    const top = whiteStandsAt(200);
    const [oval, white] = [due("oval", "Oval tablet", MORNING), due("white", "White tablet", MORNING)];
    now(oval, white);
    state.effect = () => ((top.y = 176), now({ ...oval, dose: mark(NOW) }, white));
    show();
    fireEvent.click(button(/^Mark as taken: Oval/));
    await screen.findByRole("button", { name: /^Undo: Oval/ });
    vi.advanceTimersByTime(300);
    fireEvent.click(button(taken));
    marked({ medicationId: "oval", dueAt: MORNING, status: "taken" }, { medicationId: "white", dueAt: MORNING, status: "taken" });
    await act(async () => {});
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("do not count a tap on a row that appeared under it", () => {
    state.answers = { "health:doses": "loading" };
    show();
    state.answers = {};
    refresh();
    fireEvent.click(button(taken));
    expect(state.calls).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent(MOVED);
  });

  it.each(["taken", "missed"] as const)("say what stands and who was first, for the second of two, when that is %s", async (first) => {
    theos(due("white", "White tablet", MORNING));
    state.result = { status: "already" };
    state.effect = () => theos(due("white", "White tablet", MORNING, mark(day(26, 9, 59), avery, first)));
    show(THEOS);
    fireEvent.click(button(taken));
    await said(`It was marked before you tapped. Marked as ${first} at 9:59 AM by Avery Marlowe`);
    expect(rows("Doses today for Theo")[0]).toMatch(first === "taken" ? /Taken$/ : /Missed$/);
  });

  it("stay as they are when the save fails, and say why", async () => {
    state.failure = new ConvexError("That Dose is no longer due; look at the list again");
    show();
    fireEvent.click(button(taken));
    expect(await screen.findByRole("alert")).toHaveTextContent("That Dose is no longer due");
    expect(button(taken)).toBeEnabled();
    noButton("Undo");
    state.failure = null;
    fireEvent.click(button(taken));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(state.calls).toHaveLength(2);
  });

  it("are not sent without a connection", () => {
    theos(due("white", "White tablet", MORNING));
    state.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    show(THEOS);
    fireEvent.click(button(taken));
    expect(state.calls).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent("No connection, so nothing is marked. Try again once there is one.");
    expect(button(taken)).toBeInTheDocument();
    // What another device marks meanwhile is what is so, and the word goes.
    theos(due("white", "White tablet", MORNING, mark(NOW, avery)));
    refresh();
    expect(rows("Doses today for Theo")).toEqual(["White tablet 10 mg8:00 AMMarked as taken at 10:00 AM by Avery MarloweTake the mark backTaken"]);
  });

  it("say that the page must stay open when the connection goes while one is saved", async () => {
    state.answer = new Promise(() => {});
    show();
    fireEvent.click(button(taken));
    state.connection = { isWebSocketConnected: false, connectionRetries: 1 };
    refresh();
    await said("No connection. This is saved as soon as there is one: keep this page open.");
    expect(rows("Doses today")[0]).toContain("Not marked yet");
  });

  it("are not marked on a page left open past midnight: it shows the new day first", async () => {
    show();
    now(due("white", "White tablet", MORNING), due("white", "White tablet", EVENING), due("white", "White tablet", day(27, 8)));
    vi.setSystemTime(day(27, 0, 1));
    fireEvent.click(button(taken));
    expect(state.calls).toEqual([]);
    await said("It is a new day now, so nothing was marked. Look at the Doses again.");
    expect(rows("Doses today")).toEqual(["White tablet 10 mg8:00 AMNot marked yetMark as taken early"]);
    expect(rows("Doses yesterday")).toEqual(["White tablet 10 mgYesterday, 8:00 AMNot marked yetMark as missedMark as taken", "White tablet 10 mgYesterday, 8:00 PMNot marked yetMark as missedMark as taken"]);
  });

  it("of yesterday that were marked by midnight are shown on request, and their mark can be taken back", async () => {
    const white = due("white", "White tablet", day(25, 20), mark(day(25, 20, 5)));
    theos(due("oval", "Oval tablet", day(25, 21)), white, due("red", "Red tablet", day(25, 21), mark(day(25, 21, 5), avery, "missed", "d2")));
    show(THEOS);
    expect(rows("Doses yesterday for Theo")).toEqual(["Oval tablet 10 mgYesterday, 9:00 PMNot marked yetMark as missedMark as taken"]);
    expect(document.body.textContent).not.toContain("White tablet 10 mgYesterday");
    fireEvent.click(button("Show the 2 Doses that were marked"));
    expect(rows("Marked yesterday for Theo")).toEqual([
      "White tablet 10 mgYesterday, 8:00 PMMarked as taken yesterday, 8:05 PM by youTake the mark backTaken",
      "Red tablet 10 mgYesterday, 9:00 PMMarked as missed yesterday, 9:05 PM by Avery MarloweTake the mark backMissed",
    ]);
    settle();
    fireEvent.click(button("Take the mark back: White tablet 10 mg, Yesterday, 8:00 PM"));
    expect(state.calls).toEqual([["health:takeBackDose", { doseId: "d1", at: day(25, 20, 5) }]]);
    await act(async () => {});
    fireEvent.click(button("Hide the 2 Doses that were marked"));
    expect(screen.queryByRole("list", { name: "Marked yesterday" })).toBeNull();
    theos(white);
    refresh();
    expect(button("Show the Dose that was marked")).toBeInTheDocument();
  });

  it("ask first when one is marked long before it is due", async () => {
    show();
    const early = button("Mark as taken early: White tablet 10 mg, 8:00 PM");
    confirmed.mockReturnValue(false);
    fireEvent.click(early);
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("White tablet is due at 8:00 PM. Mark it as taken now?");
    expect(state.calls).toEqual([]);
    confirmed.mockReturnValue(true);
    fireEvent.click(early);
    marked({ medicationId: "white", dueAt: EVENING, status: "taken" });
    await act(async () => {});
  });

  it("can be missed, once their time has passed", async () => {
    show();
    expect(screen.getAllByRole("button", { name: /^Mark as missed/ })).toHaveLength(1);
    fireEvent.click(button("Mark as missed: White tablet 10 mg, 8:00 AM"));
    marked({ medicationId: "white", dueAt: MORNING, status: "missed" });
    await act(async () => {});
  });

  it("are the Doses of whoever is picked", () => {
    show();
    fireEvent.click(button("Theo"));
    expect(rows("Doses today for Theo")).toEqual(["Cough syrup 10 mg8:00 AM · 2 h agoNot marked yetMark as missedMark as taken"]);
    expect(document.body.textContent).not.toContain("White tablet");
  });

  it.each(["/health/medications", "/health"])("keep their Member on %s while one is saved, so that a save that fails is seen", async (page) => {
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    state.failure = new ConvexError("That Dose is no longer due; look at the list again");
    show(page);
    fireEvent.click(button(taken));
    expect(button("Theo")).toBeDisabled();
    await act(async () => answer());
    expect(screen.getByRole("alert")).toHaveTextContent("That Dose is no longer due");
    expect(button("Theo")).toBeEnabled();
  });

  it("are marked by a Parent for a Child whose changes wait", () => {
    state.mayMark = false;
    theos(due("white", "White tablet", MORNING, mark(NOW, avery)), due("white", "White tablet", EVENING));
    show(undefined, theo);
    expect(screen.getByText("A Parent marks your Doses.")).toBeInTheDocument();
    expect(rows("Doses today")).toEqual(["White tablet 10 mg8:00 AMMarked as taken at 10:00 AM by Avery MarloweTaken", "White tablet 10 mg8:00 PMNot marked yet"]);
  });

  it("say so on a day without any, and fail without the list", () => {
    now();
    show();
    expect(screen.getByText("No Dose is due today.")).toBeInTheDocument();
    cleanup();
    state.answers = { "health:doses": new Error("Server Error") };
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The Doses could not load.");
    expect(rows("Medications")).toHaveLength(1);
  });
});

describe("a mark that was wrong", () => {
  it("is undone at once by whoever made it, for ten minutes", async () => {
    now(due("white", "White tablet", MORNING, mark(NOW - 9 * MIN)));
    show();
    fireEvent.click(button("Undo: White tablet 10 mg, 8:00 AM"));
    expect(confirmed).not.toHaveBeenCalled();
    expect(state.calls).toEqual([["health:takeBackDose", { doseId: "d1", at: NOW - 9 * MIN }]]);
    await act(async () => {});
  });

  it("is asked about from the tenth minute on, also between two looks at the clock", async () => {
    now(due("white", "White tablet", MORNING, mark(NOW - 9 * MIN - 30_000)));
    show();
    confirmed.mockReturnValue(false);
    vi.advanceTimersByTime(30_000);
    fireEvent.click(button(/^Undo: White/));
    expect(confirmed).toHaveBeenCalledOnce();
    expect(state.calls).toEqual([]);
  });

  it("is taken back after a question that says whose it is and when, later or by another", async () => {
    theos(due("white", "White tablet", MORNING, mark(day(26, 8, 5))), due("oval", "Oval tablet", MORNING, mark(day(26, 9, 59), avery, "missed", "d2")));
    show(THEOS);
    noButton(/^Undo/);
    confirmed.mockReturnValue(false);
    fireEvent.click(button(/^Take the mark back: White/));
    fireEvent.click(button(/^Take the mark back: Oval/));
    expect(confirmed.mock.calls.flat()).toEqual([
      "You marked this as taken at 8:05 AM. Take the mark back? Everyone who sees this Dose then reads that you did.",
      "Avery Marlowe marked this as missed at 9:59 AM. Take the mark back? Everyone who sees this Dose then reads that you did.",
    ]);
    expect(state.calls).toEqual([]);
    confirmed.mockReturnValue(true);
    fireEvent.click(button(/^Take the mark back: Oval/));
    expect(state.calls).toEqual([["health:takeBackDose", { doseId: "d2", at: day(26, 9, 59) }]]);
    await act(async () => {});
  });

  it("cannot be undone by the second tap of the first", async () => {
    state.effect = () => now(due("white", "White tablet", MORNING, mark(Date.now())));
    show();
    fireEvent.click(button(taken));
    fireEvent.click(await screen.findByRole("button", { name: /^Undo/ }));
    expect(state.calls).toHaveLength(1);
    // Where the button was, the row now says that it is taken.
    expect(rows("Doses today")[0]).toBe(`White tablet 10 mg8:00 AMMarked as taken at 10:00 AM by youUndoTaken${MOVED}`);
  });
});

describe("a Medication taken as needed", () => {
  const before = mark(day(25, 22, 30), me, "taken", "d2");

  it("says when the last one was, and nothing about the next", () => {
    state.asNeeded.theo = [asNeeded([mark(day(26, 7), avery), before])];
    show(THEOS);
    expect(rows("As needed for Theo")).toEqual(["Blue drops 2 dropsLast one at 7:00 AM by Avery Marlowe · 3 h agoBefore that: yesterday, 10:30 PM by youTake the mark backTake back an earlier mark of Blue drops 2 dropsMark as taken"]);
    cleanup();
    state.asNeeded.theo = [asNeeded([])];
    show(THEOS);
    expect(rows("As needed for Theo")).toEqual(["Blue drops 2 dropsNone marked yetMark as taken"]);
  });

  it("lets go of each of the last days' marks, not of the last one alone", async () => {
    const third = mark(day(25, 9), avery, "taken", "d4");
    state.asNeeded.theo = [asNeeded([mark(day(26, 7), avery), before, third, mark(day(23, 9), avery, "taken", "d5")])];
    show({ pathname: "/health/medications", state: { whose: "theo" } });
    expect(screen.getAllByRole("button", { name: /^Take the mark back/ })).toHaveLength(1);
    fireEvent.click(button("Take back an earlier mark of Blue drops 2 drops"));
    // Not one of more than three days ago.
    expect(screen.getAllByRole("button", { name: /^Take the mark back/ }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Take the mark back: Blue drops 2 drops, the last one",
      "Take the mark back: Blue drops 2 drops, yesterday, 10:30 PM",
      "Take the mark back: Blue drops 2 drops, yesterday, 9:00 AM",
    ]);
    confirmed.mockReturnValue(false);
    const earlier = () => button("Take the mark back: Blue drops 2 drops, yesterday, 9:00 AM");
    fireEvent.click(earlier());
    expect(confirmed).toHaveBeenLastCalledWith("Avery Marlowe marked this as taken yesterday, 9:00 AM. Take the mark back? Everyone who sees this Dose then reads that you did.");
    expect(state.calls).toEqual([]);
    confirmed.mockReturnValue(true);
    state.effect = () => (state.asNeeded.theo = [asNeeded([mark(day(26, 7), avery), before])]);
    fireEvent.click(earlier());
    await act(async () => {});
    expect(state.calls).toEqual([["health:takeBackDose", { doseId: "d4", at: day(25, 9) }]]);
    // The line that says what is so takes the focus.
    expect(screen.getByText(/^Last one at 7:00 AM/)).toHaveFocus();
  });

  it("says when a Parent corrected the last one", () => {
    const last = { ...mark(day(20, 9), avery), corrections: [mark(day(25, 9), me, "notTaken", "c1")] } as unknown as Mark;
    state.asNeeded.theo = [asNeeded([last])];
    show({ pathname: "/health/medications", state: { whose: "theo" } });
    expect(rows("As needed for Theo")[0]).toMatch(/by Avery Marlowe · 6 days agoCorrected later to not taken by you\./);
  });

  it("says who took a mark back, and when", () => {
    state.asNeeded.theo = [{ ...asNeeded([before]), takenBack: mark(day(26, 9), avery, "takenBack", "d3") } as AsNeeded];
    show(THEOS);
    expect(rows("As needed for Theo")[0]).toMatch(/^Blue drops 2 dropsLast one yesterday, 10:30 PM by you · 11 h agoAvery Marlowe took a mark back at 9:00 AM\.Take the mark back/);
  });

  it("is marked after the last one that was in sight", async () => {
    state.asNeeded.dana = [asNeeded([before])];
    show();
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    expect(confirmed).not.toHaveBeenCalled();
    marked({ medicationId: "drops", status: "taken", last: "d2" });
    await act(async () => {});
  });

  it("asks when the last one was minutes ago: it may be the same", async () => {
    state.asNeeded.theo = [asNeeded([mark(NOW - 4 * MIN, avery)])];
    show(THEOS);
    confirmed.mockReturnValue(false);
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Avery Marlowe marked one 4 min ago. Mark another one?");
    expect(state.calls).toEqual([]);
  });

  it("says so when someone else was a moment faster", async () => {
    state.asNeeded.theo = [asNeeded([])];
    state.result = { status: "already" };
    state.effect = () => (state.asNeeded.theo = [asNeeded([mark(NOW, avery)])]);
    show(THEOS);
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    await said("The last one changed just before you tapped, so yours is not added. If you took another one, mark it again. Last one at 10:00 AM by Avery Marlowe · just now");
  });

  it("is not there before it starts, or once it ended", () => {
    state.asNeeded.dana = [{ ...asNeeded([]), from: NOW + 1 }, { ...asNeeded([]), until: NOW }];
    show();
    expect(screen.queryByRole("heading", { name: "As needed" })).toBeNull();
  });
});

describe("the list of Medications", () => {
  it("shows what starts now at once, also when the page looked at the clock before that", () => {
    show();
    vi.advanceTimersByTime(20_000);
    const at = Date.now() - 5_000;
    state.medications.dana = [medication("drops", "Blue drops", { amount: "2 drops", times: [], days: [], from: at }), medication("white", "White tablet", {}, { schedules: [timing({ until: at }), timing({ amount: "15 mg", from: at })] })];
    state.asNeeded.dana = [{ ...asNeeded([]), from: at }];
    refresh();
    expect(rows("As needed")[0]).toMatch(/^Blue drops 2 drops/);
    expect(rows("Medications")).toEqual(["Blue drops 2 dropsAs neededShareEdit", "White tablet 15 mgEvery day at 8:00 AM and 8:00 PMShareEdit"]);
  });

  it("says how much and when, what changes tomorrow, and what was stopped", () => {
    state.medications.dana = [
      medication("white", "White tablet", {}, { schedules: [timing({ until: day(27) }), timing({ amount: "20 mg", times: [540], from: day(27) })] }),
      medication("gel", "Knee gel", { amount: undefined, times: [1260], days: [1, 3, 5] }),
      medication("old", "Pink syrup", { amount: "5 ml" }, { stoppedAt: day(17, 12) }),
    ];
    show();
    expect(rows("Medications")).toEqual(["White tablet 10 mgEvery day at 8:00 AM and 8:00 PMShareEditFrom tomorrow: 20 mg, every day at 9:00 AM", "Knee gelMon, Wed, and Fri at 9:00 PMShareEdit"]);
    expect(rows("Stopped")).toEqual(["Pink syrup 5 mlStopped Dec 17Add againDelete"]);
    expect(screen.getAllByText(/not advice/)).toHaveLength(1);
  });

  it("is empty without a word about Doses", () => {
    state.medications.dana = [];
    now();
    show();
    expect(screen.getByText("No Medication is on the list.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Doses today" })).toBeNull();
  });

  it("deletes a stopped one after a question, and says so", async () => {
    state.medications.dana = [medication("old", "Pink syrup", {}, { stoppedAt: day(17), version: 4 })];
    state.result = { status: "applied" };
    show();
    fireEvent.click(button("Delete Pink syrup"));
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Delete Pink syrup, with every Dose marked for it?");
    await said("Medication deleted.");
    expect(state.calls).toEqual([["health:removeMedication", { medicationId: "old", version: 4 }]]);
  });

  it("says what came of a delete where the row was, with the focus there, also when it was the last one", async () => {
    const old = (id: string, name: string) => medication(id, name, {}, { stoppedAt: day(17) });
    state.medications.dana = [old("a", "Pink syrup"), old("b", "Blue drops")];
    state.result = { status: "applied" };
    state.effect = () => void state.medications.dana.pop();
    show();
    const words = () => rows("Stopped").map((row) => row.replace(/Stopped .*/, "").trim());
    for (const [name, left] of [["Blue drops", ["Pink syrup 10 mg", "Medication deleted."]], ["Pink syrup", ["Medication deleted."]]] as const) {
      const pressed = button(`Delete ${name}`);
      pressed.focus();
      fireEvent.click(pressed);
      await act(async () => {});
      expect(words()).toEqual(left);
      expect(within(screen.getByRole("list", { name: "Stopped" })).getByRole("status")).toHaveFocus();
    }
    // It is of the change before, once a form opens.
    fireEvent.click(button("Add a Medication"));
    fireEvent.click(button("Cancel"));
    expect(screen.queryByText("Medication deleted.")).toBeNull();
    state.medications.dana = [old("a", "Pink syrup"), old("b", "Blue drops")];
    refresh();
    fireEvent.click(button("Delete Blue drops"));
    await said("Medication deleted.");
    fireEvent.click(button("Add Pink syrup again"));
    fireEvent.click(button("Cancel"));
    expect(screen.queryByText("Medication deleted.")).toBeNull();
  });

  it("says one thing at a time, in the list or at the top", async () => {
    const [ASKED, BACK] = ["You asked a Parent to delete a Medication. It stays here until a Parent says yes.", "Taken back: Pink syrup."];
    state.medications.theo = [medication("a", "Pink syrup", {}, { stoppedAt: day(17) })];
    state.result = { status: "proposed" };
    show(undefined, theo);
    for (let i = 0; i < 2; i++) {
      state.effect = () => void (state.asked.theo = [{ proposalId: "p1", ask: "delete", medicationId: "a" }]);
      fireEvent.click(button("Ask a Parent to delete Pink syrup"));
      await said(ASKED);
      expect(screen.queryByText(BACK)).toBeNull();
      state.effect = () => void (state.asked.theo = []);
      fireEvent.click(button("Take it back: Pink syrup"));
      await said(BACK);
      expect(screen.queryByText(ASKED)).toBeNull();
    }
  });

  it("stays with the Member until a delete is done", async () => {
    let go = () => {};
    state.answer = new Promise((resolve) => (go = resolve));
    state.medications.dana = [medication("old", "Pink syrup", {}, { stoppedAt: day(17) })];
    state.result = { status: "applied" };
    show();
    fireEvent.click(button("Delete Pink syrup"));
    expect(button("Theo")).toBeDisabled();
    await act(async () => go());
    expect(button("Theo")).toBeEnabled();
  });

  it("says one thing at a time also when a delete is done while a form is open", async () => {
    for (const isSaved of [true, false]) {
      let go = () => {};
      state.answer = new Promise((resolve) => (go = resolve));
      state.medications.dana = [medication("old", "Pink syrup", {}, { stoppedAt: day(17) })];
      state.result = { status: "applied" };
      show();
      fireEvent.click(button("Delete Pink syrup"));
      fireEvent.click(button("Add a Medication"));
      await act(async () => go());
      state.answer = null;
      if (isSaved) {
        type("Name", "White tablet");
        type("Time 1", "08:00");
      }
      fireEvent.click(button(isSaved ? "Add" : "Cancel"));
      await said(isSaved ? "Medication added." : "Medication deleted.");
      expect(screen.queryAllByText(/^Medication (added|deleted)\.$/)).toHaveLength(1);
      cleanup();
    }
  });

  it("adds a stopped one again as a new one, with what it had", async () => {
    state.medications.dana = [medication("old", "Pink syrup", { amount: "5 ml", times: [495], days: [1, 5] }, { stoppedAt: day(17) })];
    state.result = { status: "applied" };
    show();
    fireEvent.click(button("Add Pink syrup again"));
    expect(screen.getByRole("heading", { name: "Add a Medication" })).toHaveFocus();
    expect([field("Name").value, field("How much").value, field("Time 1").value]).toEqual(["Pink syrup", "5 ml", "08:15"]);
    // Cancel gives the focus back to the button that opened the form.
    fireEvent.click(button("Cancel"));
    expect(button("Add Pink syrup again")).toHaveFocus();
    fireEvent.click(button("Add Pink syrup again"));
    fireEvent.click(button("Add"));
    await said("Medication added.");
    expect(state.calls).toEqual([["health:addMedication", { memberId: "dana", name: "Pink syrup", amount: "5 ml", times: [495], days: [1, 5], every: null, timeZone: zone, remind: false }]]);
  });
});

describe("the form of a Medication", () => {
  const add = () => fireEvent.click(button("Add a Medication"));
  const edit = () => fireEvent.click(button("Edit White tablet"));
  beforeEach(() => void (state.result = { status: "applied" }));

  it("adds one with its times and days", async () => {
    show();
    add();
    type("Name", "  Oval  tablet ");
    type("Time 1", "08:00");
    fireEvent.click(button("Add a time"));
    expect(field("Time 2")).toHaveFocus();
    type("Time 2", "00:00");
    expect(field("Every day")).toBeChecked();
    fireEvent.click(field("Days of the week"));
    // None is picked for the Member: a day too many is a Dose too many.
    expect(button("Sunday")).toHaveAttribute("aria-pressed", "false");
    ["Tuesday", "Monday", "Friday", "Sunday", "Sunday"].forEach((d) => fireEvent.click(button(d)));
    expect(button("Monday")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button("Add"));
    await said("Medication added.");
    expect(state.calls).toEqual([["health:addMedication", { memberId: "dana", name: "Oval tablet", amount: undefined, times: [0, 480], days: [1, 2, 5], every: null, timeZone: zone, remind: true }]]);
  });

  it("saves once for two taps, and says so while it is saved", async () => {
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    show();
    add();
    type("Name", "Oval tablet");
    type("Time 1", "08:00");
    fireEvent.click(button("Add"));
    fireEvent.click(button("Saving…"));
    expect(state.calls).toHaveLength(1);
    await act(async () => answer());
    await said("Medication added.");
    expect(state.calls).toHaveLength(1);
  });

  it("asks before Cancel loses what was typed, and not when nothing was", () => {
    show();
    add();
    type("Name", "Oval tablet");
    confirmed.mockReturnValue(false);
    fireEvent.click(button("Cancel"));
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Leave this without saving what you wrote?");
    expect(field("Name")).toHaveValue("Oval tablet");
    type("Name", "");
    fireEvent.click(button("Cancel"));
    expect(confirmed).toHaveBeenCalledOnce();
    expect(button("Add a Medication")).toHaveFocus();
  });

  it("adds one that is taken as needed, for a Child", async () => {
    show();
    add();
    fireEvent.change(field("Whose"), { target: { value: "theo" } });
    type("Name", "Blue inhaler");
    fireEvent.click(field("As needed"));
    expect(screen.queryByLabelText("Time 1")).toBeNull();
    fireEvent.click(button("Add"));
    await said("Medication added for Theo.");
    expect(state.calls).toEqual([["health:addMedication", { memberId: "theo", name: "Blue inhaler", amount: undefined, times: [], days: [], every: null, timeZone: zone, remind: true }]]);
  });

  it.each([
    ["A Medication needs a name", () => type("Time 1", "08:00")],
    ["Say at what time it is taken, or pick As needed", () => type("Name", "Oval tablet")],
    ["Fill in every time, or remove it", () => (type("Name", "Oval tablet"), type("Time 1", "08:00"), fireEvent.click(button("Add a time")))],
    ["Two of the times are the same", () => (type("Name", "Oval tablet"), type("Time 1", "08:00"), fireEvent.click(button("Add a time")), type("Time 2", "08:00"))],
    ["Pick at least one day of the week", () => (type("Name", "Oval tablet"), type("Time 1", "08:00"), fireEvent.click(field("Days of the week")))],
    ["Say the first day", () => (type("Name", "Oval tablet"), type("Time 1", "08:00"), fireEvent.click(field("Every other day")), type("First day", ""))],
  ])("says %s, and sends nothing", (text, fill) => {
    show();
    add();
    fill();
    fireEvent.click(button("Add"));
    expect(screen.getByRole("alert")).toHaveTextContent(text);
    expect(state.calls).toEqual([]);
  });

  it("asks when a change of the amount or the times starts, and tomorrow is the answer unless picked", async () => {
    show();
    edit();
    expect(screen.queryByLabelText("Tomorrow")).toBeNull();
    type("Name", "Round tablet");
    expect(screen.queryByLabelText("Tomorrow")).toBeNull();
    type("How much", "20 mg");
    expect(field("Tomorrow")).toBeChecked();
    expect(screen.getByText("Today's Doses stay as they are.")).toBeInTheDocument();
    fireEvent.click(field("Now"));
    expect(screen.getByText(/one that was already taken may be there again/)).toBeInTheDocument();
    fireEvent.click(button("Remove time 2"));
    fireEvent.click(button("Save"));
    await said("Medication saved.");
    expect(state.calls).toEqual([["health:editMedication", { medicationId: "white", version: 1, starts: "now", name: "Round tablet", amount: "20 mg", times: [480], days: EVERY_DAY, every: null, timeZone: zone, remind: false }]]);
    expect(button("Edit White tablet")).toHaveFocus();
  });

  it("opens with the change that waits for tomorrow, which can start now", () => {
    state.medications.dana = [medication("white", "White tablet", {}, { schedules: [timing({ until: day(27) }), timing({ amount: "20 mg", from: day(27) })] })];
    show();
    edit();
    expect(field("How much")).toHaveValue("20 mg");
    expect(field("Tomorrow")).toBeChecked();
  });

  it("offers another clock only where there is one, and keeps the one it has", () => {
    show();
    edit();
    expect(screen.queryByLabelText(/By the clock of/)).toBeNull();
    cleanup();
    state.medications.dana = [medication("white", "White tablet", { timeZone: "Asia/Tokyo" })];
    show();
    edit();
    expect(screen.getByLabelText(/By the clock of/)).toHaveValue("Asia/Tokyo");
    expect(within(screen.getByLabelText(/By the clock of/)).getAllByRole("option")).toHaveLength(2);
  });

  it("stops one, or deletes it, after a question that says what stays", async () => {
    show();
    edit();
    fireEvent.click(button("Stop this Medication"));
    await said("Medication stopped.");
    edit();
    fireEvent.click(button("Delete"));
    await said("Medication deleted.");
    expect(confirmed.mock.calls.flat()).toEqual([
      "Stop this Medication? No Dose of it is due from now on. What was marked stays.",
      "Delete this Medication, with every Dose marked for it? To keep them, stop it instead.",
    ]);
    expect(state.calls).toEqual([
      ["health:stopMedication", { medicationId: "white", version: 1 }],
      ["health:removeMedication", { medicationId: "white", version: 1 }],
    ]);
  });

  it("shows a change made elsewhere, and goes on as a new one when it was stopped or deleted", () => {
    show();
    edit();
    type("How much", "15 mg");
    state.medications.dana = [medication("white", "White tablet", { amount: "20 mg" }, { version: 2 })];
    refresh();
    expect(screen.getByRole("group", { name: "The Medication as it is now" })).toHaveTextContent("White tablet 20 mgEvery day at 8:00 AM and 8:00 PM");
    state.medications.dana = [medication("white", "White tablet", { amount: "20 mg" }, { version: 3, stoppedAt: NOW })];
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent(/^This Medication was stopped\./);
    noButton("Save");
    state.medications.dana = [];
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent(/^This Medication is gone\./);
    fireEvent.click(button("Make it a new Medication"));
    expect(field("How much")).toHaveValue("15 mg");
    expect(button("Add")).toBeInTheDocument();
  });

  it("keeps what was typed on another page, and the Overview leads back", async () => {
    show();
    add();
    type("Name", "Oval tablet");
    fireEvent.click(screen.getAllByRole("link", { name: "Home" })[0]);
    fireEvent.click(screen.getAllByRole("link", { name: /^Health/ })[0]);
    fireEvent.click(await screen.findByRole("link", { name: "Go on with it" }));
    expect(field("Name")).toHaveValue("Oval tablet");
  });

  const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const page = () => document.querySelector(".shell")!.parentElement;

  it("hides the page at a sign-out that would lose what was typed, asks, and leads back to it from any page", async () => {
    const router = show();
    add();
    type("Name", "Oval tablet");
    await act(async () => router.navigate("/chores"));
    fireEvent.click(button("Sign out"));
    expect(screen.getByText(/^What you wrote about a Medication is not saved\./)).toBeInTheDocument();
    expect(page()).not.toBeVisible();
    await act(async () => fireEvent.click(button("Go back to it")));
    expect(router.state.location.pathname).toBe("/health/medications");
    expect(field("Name")).toHaveValue("Oval tablet");

    fireEvent.click(button("Sign out"));
    // The browser asks until the Member lets it go, and not after.
    expect(leaves()).toBe(false);
    fireEvent.click(button("Sign out and lose it"));
    expect(document.body.innerHTML).not.toContain("Oval tablet");
    await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
    expect(leaves()).toBe(true);
  });

  it("asks once for a Visit and a Medication that both wait, stays on the page of either, and loses both", async () => {
    const router = show();
    add();
    type("Name", "Oval tablet");
    await act(async () => router.navigate("/health/visits"));
    fireEvent.click(button("Add a Visit"));
    type("With whom", "Dr. Chen");
    fireEvent.click(button("Sign out"));
    expect(screen.getByText(/^What you wrote about a Visit and a Medication is not saved\./)).toBeInTheDocument();
    await act(async () => fireEvent.click(button("Go back to it")));
    expect(router.state.location.pathname).toBe("/health/visits");
    await act(async () => router.navigate("/health/medications"));
    fireEvent.click(button("Sign out"));
    await act(async () => fireEvent.click(button("Go back to it")));
    expect(router.state.location.pathname).toBe("/health/medications");

    fireEvent.click(button("Sign out"));
    fireEvent.click(button("Sign out and lose it"));
    await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
    expect(document.body.innerHTML).not.toMatch(/Oval tablet|Dr\. Chen/);
  });

  it("is lost with a word when the session ends, which says nothing of Health", () => {
    show();
    add();
    type("Name", "Oval tablet");
    state.signedIn = false;
    refresh();
    expect(button("Sign in")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/^Your session ended before what you wrote or marked was saved/);
    expect(document.body.textContent).not.toMatch(/Medication|Health|Oval/);
  });
});

describe("a change of a Dose that is not saved at a sign-out", () => {
  const QUESTION = "A change to a Dose is not saved. With no answer, you are signed out in 30 seconds and it is lost.";
  const asks = () => screen.queryByText(QUESTION) !== null;
  const signsOut = () => waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
  // A mark that is on its way until the caller lets the answer in.
  function markOnItsWay(): () => Promise<void> {
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    fireEvent.click(button(taken));
    return () => act(async () => answer());
  }

  it("holds it up until the mark is saved, with the page hidden", async () => {
    show();
    const answer = markOnItsWay();
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
    expect(document.querySelector(".shell")!.parentElement).not.toBeVisible();
    expect(state.signOut).not.toHaveBeenCalled();
    await answer();
    await signsOut();
    expect(state.calls).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/tablet|Dose/);
  });

  it("is lost when the Member says so, and is asked about on every page", async () => {
    const router = show();
    markOnItsWay();
    await act(async () => router.navigate("/chores"));
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
    fireEvent.click(button("Sign out and lose it"));
    await signsOut();
    expect(document.body.textContent).not.toMatch(/tablet|Dose/);
  });

  it("goes on asking when the mark fails meanwhile, and leads back to why", async () => {
    state.failure = new ConvexError("That Dose is no longer due; look at the list again");
    show();
    const answer = markOnItsWay();
    fireEvent.click(button("Sign out"));
    await answer();
    expect(asks()).toBe(true);
    fireEvent.click(button("Go back to it"));
    expect(screen.getByRole("alert")).toHaveTextContent("That Dose is no longer due");
    expect(state.signOut).not.toHaveBeenCalled();
  });

  it("is asked about when it failed on a page that the Member had left", async () => {
    state.failure = new Error("Server Error");
    const router = show();
    const answer = markOnItsWay();
    await act(async () => router.navigate("/chores"));
    await answer();
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
    await act(async () => fireEvent.click(button("Go back to it")));
    expect(router.state.location.pathname).toBe("/health/medications");
    expect(rows("Doses today")[0]).toContain("Not marked yet");
  });

  it.each([
    ["without a connection", () => void (state.connection = { isWebSocketConnected: false, connectionRetries: 2 })],
    ["that the backend refused", () => void (state.failure = new Error("Server Error"))],
  ])("waits for a retry, for a mark %s", async (_, fail) => {
    fail();
    show();
    fireEvent.click(button(taken));
    await screen.findByRole("alert");
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
    fireEvent.click(button("Go back to it"));

    state.failure = null;
    state.connection = { isWebSocketConnected: true, connectionRetries: 0 };
    refresh();
    await act(async () => fireEvent.click(button(taken)));
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(false);
    await signsOut();
  });

  it("is nothing any more once someone else marked the Dose", async () => {
    theos(due("white", "White tablet", MORNING));
    state.failure = new Error("Server Error");
    show(THEOS);
    fireEvent.click(button(taken));
    await screen.findByRole("alert");
    theos(due("white", "White tablet", MORNING, mark(NOW, avery)));
    refresh();
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(false);
    await signsOut();
  });

  it("is still on its way after the Member left the page and came back, so it is not made twice", async () => {
    state.asNeeded = { dana: [asNeeded([])] };
    const router = show();
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate("/health/medications"));
    settle();
    fireEvent.click(button("Saving…"));
    expect(state.calls).toHaveLength(1);

    await act(async () => answer());
    expect(button("Mark as taken: Blue drops 2 drops")).toBeInTheDocument();
    expect(state.calls).toHaveLength(1);
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(false);
    await signsOut();
  });

  it.each([
    ["while the Member looks at another page", false],
    ["once the Member is back", true],
  ])("says why it was not saved, when it fails %s", async (_, isBack) => {
    state.failure = new ConvexError("That Dose is no longer due; look at the list again");
    const router = show();
    const answer = markOnItsWay();
    await act(async () => router.navigate("/chores"));
    if (!isBack) await answer();
    await act(async () => router.navigate("/health/medications"));
    settle();
    if (isBack) {
      expect(button("Saving…")).toBeInTheDocument();
      await answer();
    }
    expect(screen.getByRole("alert")).toHaveTextContent("That Dose is no longer due");

    state.failure = null;
    await act(async () => fireEvent.click(button(taken)));
    expect(state.calls).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says that a Dose taken as needed was not added, once the Member is back", async () => {
    state.asNeeded = { theo: [asNeeded([])] };
    state.result = { status: "already" };
    state.effect = () => (state.asNeeded = { theo: [asNeeded([mark(NOW, avery, "taken", "theirs")])] });
    const router = show(THEOS);
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate(THEOS.pathname, { state: THEOS.state }));
    await act(async () => answer());
    expect(screen.getByRole("status")).toHaveTextContent(/so yours is not added/);
  });

  it("takes the focus to what the row says, when it is saved after the Member came back and tapped again", async () => {
    state.effect = () => now(due("white", "White tablet", MORNING, mark(NOW)));
    const router = show();
    const answer = markOnItsWay();
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate("/health/medications"));
    settle();
    button("Saving…").focus();
    fireEvent.click(button("Saving…"));
    await answer();
    expect(state.calls).toHaveLength(1);
    expect(screen.getByText("Marked as taken at 10:00 AM by you")).toHaveFocus();
  });

  it("is still on its way when someone else's mark comes in first", async () => {
    theos(due("white", "White tablet", MORNING));
    show(THEOS);
    const answer = markOnItsWay();
    theos(due("white", "White tablet", MORNING, mark(NOW, avery)));
    refresh();
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
    await answer();
    await signsOut();
  });

  it("is nothing when someone else marked the Dose just before", async () => {
    theos(due("white", "White tablet", MORNING));
    state.result = { status: "already" };
    state.effect = () => theos(due("white", "White tablet", MORNING, mark(NOW, avery)));
    show(THEOS);
    await act(async () => fireEvent.click(button(taken)));
    expect(rows("Doses today for Theo")[0]).toContain("It was marked before you tapped.");
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(false);
    await signsOut();
  });

  it("is a Dose taken as needed that was not added, because another one was", async () => {
    state.asNeeded = { theo: [asNeeded([])] };
    state.result = { status: "already" };
    state.effect = () => (state.asNeeded = { theo: [asNeeded([mark(NOW, avery, "taken", "theirs")])] });
    show(THEOS);
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    fireEvent.click(button("Sign out"));
    await act(async () => answer());
    expect(asks()).toBe(true);
    fireEvent.click(button("Go back to it"));
    expect(screen.getByText(/so yours is not added/)).toBeInTheDocument();
  });

  it("is still not saved once the Dose is overdue", async () => {
    now(due("white", "White tablet", day(26, 10, 30)));
    state.failure = new Error("Server Error");
    show();
    fireEvent.click(button("Mark as taken: White tablet 10 mg, 10:30 AM"));
    await screen.findByRole("alert");
    vi.setSystemTime(day(26, 10, 45));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(rows("Doses today")[0]).toContain("15 min ago");
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
  });

  it("is still not saved once someone else marks another Dose taken as needed", async () => {
    state.asNeeded = { theo: [asNeeded([])] };
    state.failure = new Error("Server Error");
    show(THEOS);
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    await screen.findByRole("alert");
    state.asNeeded = { theo: [asNeeded([mark(NOW, avery, "taken", "theirs")])] };
    refresh();
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
    fireEvent.click(button("Go back to it"));

    settle();
    state.failure = null;
    await act(async () => fireEvent.click(button("Mark as taken: Blue drops 2 drops")));
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(false);
    await signsOut();
  });

  it("is an undo that failed, until that mark is gone", async () => {
    const mine = mark(NOW, me, "taken", "mine");
    state.asNeeded = { theo: [asNeeded([mine])] };
    state.failure = new Error("Server Error");
    show(THEOS);
    fireEvent.click(button("Undo: Blue drops 2 drops, the last one"));
    await screen.findByRole("alert");
    state.asNeeded = { theo: [asNeeded([mark(NOW, avery, "taken", "theirs"), mine])] };
    refresh();
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
    fireEvent.click(button("Go back to it"));

    state.asNeeded = { theo: [asNeeded([mark(NOW, avery, "taken", "theirs")])] };
    refresh();
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(false);
    await signsOut();
  });

  it("leads back to the Member that it is about", async () => {
    state.failure = new Error("Server Error");
    const router = show({ pathname: "/health/medications", state: { whose: "theo" } });
    fireEvent.click(button(/^Mark as taken: Cough syrup/));
    await screen.findByRole("alert");
    await act(async () => router.navigate("/chores"));
    fireEvent.click(button("Sign out"));
    await act(async () => fireEvent.click(button("Go back to it")));
    expect(rows("Doses today for Theo")[0]).toContain("Cough syrup");
  });

  it("leads back to a Dose taken as needed, which the Overview does not show", async () => {
    state.asNeeded = { dana: [asNeeded([])] };
    state.failure = new Error("Server Error");
    const router = show();
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    await screen.findByRole("alert");
    await act(async () => router.navigate("/health"));
    fireEvent.click(button("Sign out"));
    await act(async () => fireEvent.click(button("Go back to it")));
    expect(rows("As needed")[0]).toContain("Blue drops");
  });

  it("leads back from another Member's Overview to the one that it is about", async () => {
    state.failure = new Error("Server Error");
    show({ pathname: "/health", state: { whose: "theo" } });
    fireEvent.click(button(/^Mark as taken: Cough syrup/));
    await screen.findByRole("alert");
    fireEvent.click(button("Mine"));
    fireEvent.click(button("Sign out"));
    await act(async () => fireEvent.click(button("Go back to it")));
    expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
  });

  describe("on the page of past Doses", () => {
    const PAST = "/health/medications/past";
    const syrup = /^Mark as taken: Cough syrup 10 mg, Thu, Dec 24, 8:00 AM$/;
    beforeEach(() => {
      now();
      state.scheduled.theo = [due("syrup", "Cough syrup", day(24, 8))];
    });
    const goBack = () => act(async () => fireEvent.click(button("Go back to it")));

    it.each<[string, string | RegExp, () => void]>([
      ["is on its way", "Saving…", () => void (state.answer = new Promise(() => {}))],
      ["failed", syrup, () => void (state.failure = new Error("Server Error"))],
      ["was refused without a connection", syrup, () => void (state.connection = { isWebSocketConnected: false, connectionRetries: 2 })],
    ])("is a mark of a Child's Dose that %s, and leads back to it", async (_, itsButton, meanwhile) => {
      meanwhile();
      const router = show({ pathname: PAST, state: { whose: "theo" } });
      await act(async () => fireEvent.click(button(syrup)));
      await act(async () => router.navigate("/health/medications"));
      fireEvent.click(button("Sign out"));
      expect(asks()).toBe(true);
      await goBack();
      expect(router.state.location).toMatchObject({ pathname: PAST, state: { whose: "theo" } });
      expect(screen.getByText("Cough syrup")).toBeInTheDocument();
      expect(button(itsButton)).toBeInTheDocument();
      expect(state.signOut).not.toHaveBeenCalled();
    });

    it("leads back from another Member's on the same page", async () => {
      state.failure = new Error("Server Error");
      show({ pathname: PAST, state: { whose: "theo" } });
      await act(async () => fireEvent.click(button(syrup)));
      fireEvent.click(button("Mine"));
      expect(screen.queryByRole("button", { name: syrup })).toBeNull();
      fireEvent.click(button("Sign out"));
      await goBack();
      expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
      expect(button(syrup)).toBeInTheDocument();
    });

    it("is nothing once it is saved", async () => {
      show({ pathname: PAST, state: { whose: "theo" } });
      await act(async () => fireEvent.click(button(syrup)));
      fireEvent.click(button("Sign out"));
      expect(asks()).toBe(false);
      await signsOut();
    });
  });

  it("signs out without an answer, also when the mark fails just as the wait ends", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "performance", "setTimeout", "clearTimeout"] });
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    state.failure = new Error("Server Error");
    show();
    fireEvent.click(button(taken));
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      answer();
      // Both in one go: the page is drawn again only after this.
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(state.signOut).toHaveBeenCalledOnce();
    expect(asks()).toBe(false);
  });

  it("is said to be lost when the session ends first", () => {
    show();
    markOnItsWay();
    state.signedIn = false;
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("Your session ended before what you wrote or marked was saved, so it is gone. Sign in to do it again.");
    expect(document.body.textContent).not.toMatch(/tablet|Dose|Health/);
  });

  it("is asked about once, by the app and not by the browser as well", async () => {
    show();
    // As the Convex client does while a change is on its way.
    const ask = (event: Event) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    let left = false;
    state.signOut.mockImplementation(() => (left = window.dispatchEvent(new Event("beforeunload", { cancelable: true }))));
    markOnItsWay();
    fireEvent.click(button("Sign out"));
    fireEvent.click(button("Sign out and lose it"));
    await signsOut();
    window.removeEventListener("beforeunload", ask);
    expect(left).toBe(true);
  });
});

describe("a Child's Medications", () => {
  beforeEach(() => void (state.result = { status: "proposed" }));

  it("go to a Parent first, while Doses are marked at once", async () => {
    show(undefined, theo);
    fireEvent.click(button("Edit Cough syrup"));
    type("How much", "10 ml");
    expect(screen.getByText(/^It starts the day after a Parent says yes\./)).toBeInTheDocument();
    fireEvent.click(button("Send to a Parent"));
    await said("Sent to a Parent as a Proposal.");
    fireEvent.click(button("Edit Cough syrup"));
    fireEvent.click(button("Ask a Parent to stop it"));
    expect(confirmed).toHaveBeenLastCalledWith("Ask a Parent to stop this Medication?");
    await said("Sent to a Parent as a Proposal.");
    fireEvent.click(button(/^Mark as taken: Cough syrup/));
    expect(state.calls.at(-1)).toEqual(["health:markDose", { medicationId: "syrup", dueAt: MORNING, status: "taken" }]);
    await act(async () => {});
  });

  it("show what waits, to a Parent, and to the Child, who can take it back", async () => {
    const fields = { name: "Green tablet", amount: "1 tablet", times: [1260], days: EVERY_DAY, timeZone: zone };
    state.medications.theo = ["a", "b", "c"].map((id) => medication(id, `Tablet ${id}`));
    state.asked.theo = [
      { proposalId: "p1", ask: "add", then: fields },
      { proposalId: "p2", ask: "change", medicationId: "a", then: fields, starts: "now" },
      { proposalId: "p3", ask: "stop", medicationId: "b" },
      { proposalId: "p4", ask: "delete", medicationId: "c" },
    ];
    show({ pathname: "/health/medications", state: { whose: "theo" } });
    expect(rows("Asked for")).toEqual(["Green tablet 1 tabletEvery day at 9:00 PMDecide in Proposals"]);
    expect(rows("Medications for Theo").map((text) => text.split("PM").slice(1).join("PM"))).toEqual([
      "EditTheo asked to change it to this:Green tablet 1 tabletEvery day at 9:00 PMDecide in Proposals",
      "EditTheo asked to stop it.Decide in Proposals",
      "EditTheo asked to delete it.Decide in Proposals",
    ]);
    noButton(/^Take it back/);
    cleanup();
    show(undefined, theo);
    expect(screen.getByRole("heading", { name: "Waiting for a Parent" })).toBeInTheDocument();
    expect(rows("Medications")[1]).toMatch(/You asked a Parent to stop it\.Take it back$/);
    noButton(/^Edit/);
    for (const name of ["Green tablet", "Tablet a", "Tablet b", "Tablet c"]) {
      fireEvent.click(button(`Take it back: ${name}`));
      await said(`Taken back: ${name}.`);
    }
    expect(state.calls).toEqual(["p1", "p2", "p3", "p4"].map((proposalId) => ["health:takeBackAsk", { proposalId }]));
  });
});

describe("Reminders of Doses", () => {
  const CAN_FAIL = /can fail to arrive, so do not rely on it alone/;
  const OFF = "Notifications are off on this device, so no Reminder arrives. Turn them on";
  const page = async (whose = "dana") => {
    state.medications = { dana: [medication("white", "White tablet", {}, { remind: true })], theo: [medication("syrup", "Cough syrup", { times: [450] }, { remind: true })] };
    show({ pathname: "/health/medications", state: { whose } });
    await act(async () => {});
    return document.body.textContent!.replaceAll("\u00a0", " ");
  };
  // Only what is said of them on a device that gets them.
  const isMine = () => (state.device = { unsupported: null, endpoint: "https://push.example.org/1", isMine: true });

  it("are said of the Medications that have one, and once that they can fail", async () => {
    isMine();
    state.medications.dana = [
      medication("white", "White tablet", {}, { remind: true }),
      medication("oval", "Oval tablet", {}, { remind: true }),
      medication("gel", "Knee gel", { times: [1260] }),
      medication("drops", "Blue drops", { times: [], days: [] }, { remind: true }),
    ];
    show();
    await act(async () => {});
    expect(rows("Medications")).toEqual([
      "White tablet 10 mgEvery day at 8:00 AM and 8:00 PM, with a ReminderShareEdit",
      "Oval tablet 10 mgEvery day at 8:00 AM and 8:00 PM, with a ReminderShareEdit",
      "Knee gel 10 mgEvery day at 9:00 PMShareEdit",
      "Blue drops 10 mgAs neededShareEdit",
    ]);
    expect(screen.getAllByText(CAN_FAIL)).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/on this device|your other devices/);
  });

  it.each([
    ["has none", () => medication("white", "White tablet")],
    ["is taken as needed", () => medication("drops", "Blue drops", { times: [], days: [] }, { remind: true })],
    ["was stopped", () => medication("white", "White tablet", {}, { remind: true, stoppedAt: day(20) })],
  ])("are not spoken of where the only Medication %s", async (_, only) => {
    state.medications.dana = [only()];
    state.reach.hasDevice = false;
    show();
    await act(async () => {});
    expect(document.body.textContent).not.toMatch(/Reminder/);
  });

  it("say what to do on a device where they are off", async () => {
    state.reach.hasDevice = false;
    expect(await page()).toContain(OFF);
    expect(screen.getByRole("link", { name: "Turn them on" })).toHaveAttribute("href", "/notifications");
  });

  it("say so where this device shows the notifications of someone else", async () => {
    state.device = { unsupported: null, endpoint: "https://push.example.org/1", isMine: false };
    state.reach.hasDevice = false;
    expect(await page()).toContain(OFF);
  });

  it("say that they come to the other devices only", async () => {
    expect(await page()).toContain("so your Reminders arrive on your other devices only.");
    expect(screen.queryByRole("link", { name: "Turn them on" })).toBeNull();
  });

  it("say what to do where notifications are blocked, or cannot work", async () => {
    state.reach.hasDevice = false;
    vi.stubGlobal("Notification", { permission: "denied" });
    expect(await page()).toContain("so no Reminder arrives. Notifications are blocked for ForteFamily on this device. Allow them in the device's settings, then try again.");
    cleanup();
    state.device.unsupported = "This browser cannot show notifications.";
    expect(await page()).toContain("so no Reminder arrives. This browser cannot show notifications.");
    expect(screen.queryByRole("link", { name: "Turn them on" })).toBeNull();
  });

  it("say when the Family has none set up", async () => {
    state.reach = { isSetUp: false, hasDevice: false, mayOpen: true };
    expect(await page()).toContain("Notifications are not set up for this Family yet, so no Reminder arrives.");
  });

  it.each([
    ["goes to the Child's devices, not to the Parent's", { hasDevice: true, mayOpen: true }, "Reminders go to the devices of Theo, not to yours."],
    ["reaches no device, and does not come to the Parent instead", { hasDevice: false, mayOpen: true }, "Theo has no device with notifications on, so no Reminder arrives, and none comes to you instead. Theo can turn them on in the app, under More, Notifications."],
    ["does not go out while the Child's Access is Off", { hasDevice: true, mayOpen: false }, "Access to Health is Off for Theo, so no Reminder arrives."],
  ])("tell a Parent that a Child's %s", async (_, reach, text) => {
    state.reach = { isSetUp: true, ...reach };
    expect(await page("theo")).toContain(text);
    // This device is the Parent's: what it does says nothing of the Child's.
    expect(document.body.textContent).not.toContain("on this device");
  });

  it("leave the form, with what is typed, when it cannot be told what this device does", async () => {
    state.device.endpoint = "https://push.example.org/1";
    show();
    fireEvent.click(button("Add a Medication"));
    type("Name", "Oval tablet");
    await act(async () => {});
    state.answers["push:isOn"] = new Error("The server is away");
    refresh();
    expect(field("Name")).toHaveValue("Oval tablet");
    expect(logged).toHaveBeenCalled();
  });

  it("are on for a new Medication until the tick is taken away", async () => {
    state.result = { status: "applied" };
    state.reach.hasDevice = false;
    show();
    fireEvent.click(button("Add a Medication"));
    await act(async () => {});
    const tick = field("Send a Reminder at each time");
    expect(tick).toBeChecked();
    expect(tick).toHaveAccessibleDescription("It says only “You have a Reminder”. It can fail to arrive, so do not rely on it alone.");
    expect(document.body.textContent).toContain(OFF);
    fireEvent.click(field("As needed"));
    expect(screen.queryByLabelText("Send a Reminder at each time")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Reminder/);
    fireEvent.click(field("At set times"));
    fireEvent.click(field("Send a Reminder at each time"));
    expect(document.body.textContent).not.toContain(OFF);
    type("Name", "Oval tablet");
    type("Time 1", "08:00");
    fireEvent.click(button("Add"));
    await said("Medication added.");
    expect(state.calls).toMatchObject([["health:addMedication", { remind: false }]]);
  });

  it("are turned on or off at once: no day to pick, and Cancel asks", async () => {
    state.result = { status: "applied" };
    show();
    fireEvent.click(button("Edit White tablet"));
    expect(field("Send a Reminder at each time")).not.toBeChecked();
    fireEvent.click(field("Send a Reminder at each time"));
    expect(screen.queryByLabelText("Tomorrow")).toBeNull();
    confirmed.mockReturnValue(false);
    fireEvent.click(button("Cancel"));
    expect(confirmed).toHaveBeenCalledOnce();
    fireEvent.click(button("Save"));
    await said("Medication saved.");
    expect(state.calls).toMatchObject([["health:editMedication", { medicationId: "white", times: [480, 1200], remind: true }]]);
  });

  it("are in what a Child asked for", () => {
    const fields = { name: "Green tablet", times: [1260], days: EVERY_DAY, timeZone: zone };
    state.asked.theo = [
      { proposalId: "p1", ask: "add", then: { ...fields, remind: true } },
      { proposalId: "p2", ask: "change", medicationId: "syrup", then: { ...fields, remind: false }, starts: "now" },
    ];
    show({ pathname: "/health/medications", state: { whose: "theo" } });
    expect(rows("Asked for")[0]).toContain("Every day at 9:00 PM, with a Reminder");
    expect(rows("Medications for Theo")[0]).toContain("Every day at 9:00 PM, without a Reminder");
  });

  it("lead from the notification to the Medications of whoever is signed in", async () => {
    state.medications.dana = [medication("white", "White tablet", {}, { remind: true })];
    const router = show("/reminder");
    await act(async () => {});
    expect(router.state.location.pathname).toBe("/health/medications");
    expect(screen.getByRole("heading", { name: "Medications" })).toBeInTheDocument();
  });

  it("tell someone without one nothing of whose it is, or of Health", () => {
    const router = show("/reminder");
    expect(router.state.location.pathname).toBe("/reminder");
    const page = screen.getByRole("heading", { name: "Reminder" }).closest("section")!;
    expect(page.textContent).toBe("ReminderThere is nothing here for you now. A Reminder is for one Member, who may use this device too.Go home");
  });

  it("say nothing until it is known who is signed in for", () => {
    state.answers["health:hasReminders"] = "loading";
    show("/reminder");
    expect(screen.queryByRole("heading", { name: "Reminder" })).toBeNull();
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
});

describe("Doses on the Health page", () => {
  it("are today's, to mark there too, with the way to all", async () => {
    now(due("white", "White tablet", day(25, 20)), due("white", "White tablet", MORNING), due("white", "White tablet", EVENING));
    show("/health");
    expect(rows("Doses today")).toEqual(["White tablet 10 mg8:00 AM · 2 h agoNot marked yetMark as missedMark as taken", "White tablet 10 mg8:00 PMNot marked yetMark as taken early"]);
    expect(screen.getByRole("link", { name: "1 Dose of yesterday is not marked" })).toHaveAttribute("href", "/health/medications");
    fireEvent.click(button(taken));
    marked({ medicationId: "white", dueAt: MORNING, status: "taken" });
    await act(async () => {});
    fireEvent.click(screen.getByRole("link", { name: "All Medications" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Medications");
  });

  it("are said to load while they do, not left out as if none were due", () => {
    state.answers = { "health:doses": "loading" };
    show("/health");
    expect(screen.getByText("Loading the Doses of today…")).toHaveAttribute("role", "status");
  });

  it("are not there when none is due", () => {
    now();
    state.asNeeded.dana = [asNeeded([])];
    show("/health");
    expect(screen.queryByRole("heading", { name: "Doses today" })).toBeNull();
    expect(document.body.textContent).not.toContain("Blue drops");
  });

  it("fail alone", () => {
    state.answers = { "health:doses": new Error("Server Error") };
    show("/health");
    expect(screen.getByRole("alert")).toHaveTextContent("The Doses could not load.");
    expect(screen.getByRole("heading", { name: "Latest" })).toBeInTheDocument();
  });
});

it("keeps the name of a Medication out of the title, the address, the history, the storage and the log", async () => {
  const title = document.title;
  const asked = vi.spyOn(window.history, "replaceState");
  const router = show();
  fireEvent.click(button(taken));
  await act(async () => {});
  fireEvent.click(button("Edit White tablet"));
  type("Name", "Oval tablet");
  state.failure = new ConvexError("That Medication was stopped");
  fireEvent.click(button("Save"));
  await screen.findByRole("alert");
  fireEvent.click(screen.getAllByRole("link", { name: "Home" })[0]);
  const kept = leftBehind(router.state.location, asked.mock.calls, { ...localStorage }, { ...sessionStorage }, logged.mock.calls);
  expect(kept).not.toMatch(/tablet|10 mg/i);
  expect(document.title).toBe(title);
});

describe("a Medication taken every few days", () => {
  const TODAY = dayOf(NOW, zone);
  const every = (days: number, first: number) => ({ days: [], every: { days, first: TODAY + first } });
  const next = () => screen.queryByText(/^Next Doses/)?.textContent;
  const add = () => {
    show();
    fireEvent.click(button("Add a Medication"));
    type("Name", "Oval tablet");
  };
  const edit = (...schedules: Schedule[]) => {
    state.medications.dana = [medication("white", "White tablet", {}, { schedules })];
    show();
    fireEvent.click(button("Edit White tablet"));
  };
  beforeEach(() => void (state.result = { status: "applied" }));

  it("is added with a tap: every other day from today, and the next days in words before the save", async () => {
    add();
    expect(next()).toBeUndefined();
    fireEvent.click(field("Every other day"));
    expect(field("First day")).toHaveValue("2026-12-26");
    expect(next()).toBe("Next Doses: today, then Mon, Dec 28, then Wed, Dec 30.");
    // Today's time is over.
    type("Time 1", "08:00");
    expect(next()).toBe("Next Doses: Mon, Dec 28, then Wed, Dec 30, then Fri, Jan 1.");
    // In the minute that it is, a new one is still due, as the backend has it.
    vi.setSystemTime(NOW + 20_000);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    type("Time 1", "10:00");
    expect(next()).toBe("Next Doses: today, then Mon, Dec 28, then Wed, Dec 30.");
    type("Time 1", "08:00");
    type("First day", "2026-12-27");
    expect(next()).toBe("Next Doses: tomorrow, then Tue, Dec 29, then Thu, Dec 31.");
    expect(screen.getByRole("group", { name: "Days" })).toHaveAccessibleDescription(next());
    fireEvent.click(button("Add"));
    await said("Medication added.");
    expect(state.calls).toEqual([["health:addMedication", { memberId: "dana", name: "Oval tablet", amount: undefined, times: [480], ...every(2, 1), timeZone: zone, remind: true }]]);
  });

  it("can be every 3 to 31 days", async () => {
    add();
    type("Time 1", "20:00");
    fireEvent.click(field("Every few days"));
    expect(within(field("Every")).getAllByRole("option").map((o) => o.textContent)).toEqual(Array.from({ length: 29 }, (_, i) => `${i + 3} days`));
    expect(next()).toBe("Next Doses: today, then Tue, Dec 29, then Fri, Jan 1.");
    fireEvent.change(field("Every"), { target: { value: "31" } });
    expect(next()).toBe("Next Doses: today, then Tue, Jan 26, then Fri, Feb 26.");
    fireEvent.click(button("Add"));
    await said("Medication added.");
    expect(state.calls[0][1]).toMatchObject(every(31, 0));
  });

  it("shows no next day for a first day that is not there, and none once the days say it", () => {
    add();
    fireEvent.click(field("Every other day"));
    type("First day", "");
    expect(next()).toBeUndefined();
    type("First day", "2026-12-26");
    fireEvent.click(field("Every day"));
    expect(next()).toBeUndefined();
    expect(screen.queryByLabelText("First day")).toBeNull();
    fireEvent.click(field("Every other day"));
    fireEvent.click(field("As needed"));
    expect(next()).toBeUndefined();
  });

  it("reads in the list with two of its days, and with those of a change from tomorrow", () => {
    state.medications.dana = [
      medication("white", "White tablet", { times: [480], ...every(2, -1) }),
      medication("gel", "Knee gel", {}, { schedules: [timing({ until: day(27) }), timing({ times: [480], ...every(3, 0), from: day(27) })] }),
      // Added at 9:00, when the Dose of today was over: the backend has none.
      medication("drops", "Eye drops", { times: [480], ...every(2, 0), from: day(26, 9) }),
      // Every other day until tomorrow, and every day after that.
      medication("round", "Round tablet", {}, { schedules: [timing({ times: [480], ...every(2, 0), until: day(27) }), timing({ times: [480], from: day(27) })] }),
    ];
    show();
    expect(rows("Medications")).toEqual([
      "White tablet 10 mgEvery other day (Dec 27, Dec 29, …) at 8:00 AMShareEdit",
      "Knee gel 10 mgEvery day at 8:00 AM and 8:00 PMShareEditFrom tomorrow: 10 mg, every 3 days (Dec 29, Jan 1, …) at 8:00 AM",
      "Eye drops 10 mgEvery other day (Dec 28, Dec 30, …) at 8:00 AMShareEdit",
      "Round tablet 10 mgEvery other day (Dec 26) at 8:00 AMShareEditFrom tomorrow: 10 mg, every day at 8:00 AM",
    ]);
  });

  it("is asked for as an app that says its days by itself", () => {
    edit(timing({ times: [1200], ...every(2, 0) }));
    expect([...state.known].sort()).toEqual(["health:medication true", "health:medications true", "health:medicationsAsked true"]);
  });

  it("says before the save which day counts next, for a change from tomorrow and from now", async () => {
    edit(timing({ times: [1200] }));
    fireEvent.click(field("Every other day"));
    // Today's Dose stays, and the count is from today.
    expect(field("Tomorrow")).toBeChecked();
    expect(next()).toBe("Next Doses: today, then Mon, Dec 28, then Wed, Dec 30.");
    type("First day", "2026-12-27");
    expect(next()).toBe("Next Doses: today, then tomorrow, then Tue, Dec 29.");
    fireEvent.click(field("Now"));
    expect(next()).toBe("Next Doses: tomorrow, then Tue, Dec 29, then Thu, Dec 31.");
    fireEvent.click(button("Save"));
    await said("Medication saved.");
    expect(state.calls[0][1]).toMatchObject({ starts: "now", ...every(2, 1) });
  });

  it("keeps its days with another time, and says them for the way back to every day too", () => {
    edit(timing({ times: [1200], ...every(2, -7) }));
    expect(field("Every other day")).toBeChecked();
    expect(field("First day")).toHaveValue("2026-12-19");
    expect(screen.queryByLabelText("Tomorrow")).toBeNull();
    type("Time 1", "21:00");
    expect(next()).toBe("Next Doses: tomorrow, then Tue, Dec 29, then Thu, Dec 31.");
    fireEvent.click(field("Every day"));
    expect(next()).toBe("Next Doses: tomorrow, then Mon, Dec 28, then Tue, Dec 29.");
  });

  it("counts on from its next day when the number of days changes, not from a first day long ago", () => {
    edit(timing({ times: [1200], ...every(3, -300 - 1) }));
    expect(field("Every few days")).toBeChecked();
    expect(next()).toBe("Next Doses: Mon, Dec 28, then Thu, Dec 31, then Sun, Jan 3.");
    fireEvent.change(field("Every"), { target: { value: "7" } });
    expect(field("First day")).toHaveValue("2026-12-28");
    expect(next()).toBe("Next Doses: Mon, Dec 28, then Mon, Jan 4, then Mon, Jan 11.");
    // One that is still to come stays.
    type("First day", "2027-02-01");
    fireEvent.click(field("Every other day"));
    expect(field("First day")).toHaveValue("2027-02-01");
  });

  it("that is added again is counted from today", async () => {
    state.medications.dana = [medication("old", "Pink syrup", { times: [1200], ...every(5, -40) }, { stoppedAt: day(17) })];
    show();
    fireEvent.click(button("Add Pink syrup again"));
    expect(next()).toBe("Next Doses: today, then Thu, Dec 31, then Tue, Jan 5.");
    fireEvent.click(button("Add"));
    await said("Medication added.");
    expect(state.calls[0][1]).toMatchObject(every(5, 0));
  });

  it("says to a Child what comes of a yes today", () => {
    state.medications.theo = [medication("syrup", "Cough syrup", { times: [1200] })];
    show(undefined, theo);
    fireEvent.click(button("Edit Cough syrup"));
    fireEvent.click(field("Every other day"));
    expect(next()).toBe("Next Doses, if a Parent says yes today: today, then Mon, Dec 28, then Wed, Dec 30.");
  });

  it("is in what a Child asked for, from the day after a yes", () => {
    const then = { name: "Cough syrup", amount: "5 ml", times: [450], ...every(2, 0), timeZone: zone, remind: false };
    state.asked.theo = [{ proposalId: "p", ask: "change", medicationId: "syrup", then, starts: "tomorrow" }];
    show({ pathname: "/health/medications", state: { whose: "theo" } });
    expect(rows("Medications for Theo")[0]).toContain("Theo asked to change it to this:Cough syrup 5 mlEvery other day (Dec 28, Dec 30, …) at 7:30 AM");
    // A new name starts nothing: the Dose of this morning stays one of its days.
    state.medications.theo = [medication("syrup", "Cough syrup", { times: [480], ...every(2, 0) })];
    state.asked.theo = [{ proposalId: "p", ask: "change", medicationId: "syrup", then: { name: "Oat syrup", amount: "10 mg", times: [480], ...every(2, 0), timeZone: zone }, starts: "tomorrow" }];
    refresh();
    expect(rows("Medications for Theo")[0]).toContain("Theo asked to change it to this:Oat syrup 10 mgEvery other day (Dec 26, Dec 28, …) at 8:00 AM");
  });
});

describe("past Doses", () => {
  const PAST = "/health/medications/past";
  const headings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  const older = () => button("Show older Doses");
  const white = (date: number, hour: number, dose?: Mark) => due("white", "White tablet", day(date, hour), dose);

  it("are one tap from the Medications, of the same Member, and lead back there", () => {
    const router = show({ pathname: "/health/medications", state: { whose: "theo" } });
    fireEvent.click(screen.getByRole("link", { name: "Past Doses" }));
    expect(router.state.location).toMatchObject({ pathname: PAST, state: { whose: "theo" } });
    expect(screen.getByRole("heading", { name: "Past Doses" })).toBeInTheDocument();
    expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("link", { name: "Medications" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("link", { name: "Back to Medications" }));
    expect(router.state.location).toMatchObject({ pathname: "/health/medications", state: { whose: "theo" } });
  });

  it("have no way there from a list with no Medication, and one from a list with only stopped ones", () => {
    state.medications.dana = [];
    show();
    expect(screen.queryByRole("link", { name: "Past Doses" })).toBeNull();
    state.medications.dana = [medication("old", "Pink syrup", {}, { stoppedAt: day(17) })];
    refresh();
    expect(screen.getByRole("link", { name: "Past Doses" })).toBeInTheDocument();
  });

  it("say of each day what was taken, missed, not marked and taken as needed, by whom and when", () => {
    theos(
      white(25, 8),
      white(21, 8, mark(day(21, 8, 5))),
      white(21, 20, mark(day(22, 9), avery, "missed")),
      { ...white(20, 8), amount: "5 mg" },
      white(20, 20, mark(day(20, 21), avery, "takenBack")),
    );
    state.takenBefore = [{ medicationId: "drops", name: "Blue drops", amount: "2 drops", dose: mark(day(21, 12, 30), avery) }] as PastDoses["asNeeded"];
    show(ofTheo);
    // Yesterday's are on the page of Medications.
    expect(headings()).toEqual(["Mon, Dec 21", "Sun, Dec 20"]);
    expect(rows("Doses for Theo, Mon, Dec 21")).toEqual([
      "White tablet 10 mg8:00 AMMarked at 8:05 AM by youTaken",
      "Blue drops 2 dropsAs needed, at 12:30 PMMarked by Avery MarloweTaken",
      "White tablet 10 mg8:00 PMMarked on Tue, Dec 22, 9:00 AM by Avery MarloweMissed",
    ]);
    expect(rows("Doses for Theo, Sun, Dec 20")).toEqual(["White tablet 5 mg8:00 AMNot marked", "White tablet 10 mg8:00 PMAvery Marlowe took the mark back at 9:00 PMNot marked"]);
    // It keeps no score.
    expect(document.querySelector("main")!.textContent).not.toMatch(/%|streak|in a row|\d+ of \d+/i);
  });

  it("can be marked for three days after they were due, and keep their mark after that, as the page says", async () => {
    theos(white(24, 8), white(23, 20, mark(day(23, 20), avery)), white(23, 8), white(22, 8, mark(day(22, 8))));
    show(ofTheo);
    expect(screen.getByText("What was due in the last three days can still be marked, or its mark taken back. After that a mark stays, and a wrong one can be corrected beside it.")).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Mine",
      "Theo",
      "Correct a wrong mark",
      "Mark as missed: White tablet 10 mg, Thu, Dec 24, 8:00 AM",
      "Mark as taken: White tablet 10 mg, Thu, Dec 24, 8:00 AM",
      "Take the mark back: White tablet 10 mg, Wed, Dec 23, 8:00 PM",
      "Show older Doses",
    ]);
    fireEvent.click(button(/^Mark as taken/));
    await act(async () => {});
    marked({ medicationId: "white", dueAt: day(24, 8), status: "taken" });
    fireEvent.click(button(/^Take the mark back/));
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Avery Marlowe marked this as taken Wed, Dec 23, 8:00 PM\u00a0· 3\u00a0days\u00a0ago. Take the mark back? Everyone who sees this Dose then reads that you did.");
    await act(async () => {});
    expect(state.calls[1]).toEqual(["health:takeBackDose", { doseId: "d1", at: day(23, 20) }]);
  });

  it("are for a Parent to mark where a Child's changes wait", () => {
    state.mayMark = false;
    state.scheduled.theo = [due("syrup", "Cough syrup", day(24, 8))];
    show(PAST, theo);
    expect(screen.getByText("A Parent marks your Doses.")).toBeInTheDocument();
    noButton(/^Mark as/);
    expect(screen.queryByText(/can still be marked/)).toBeNull();
  });

  it("come three weeks at a time, and the first day of the older ones takes the focus", () => {
    state.since = day(1) - 60 * 24 * 60 * MIN;
    now(white(24, 8), white(3, 8), white(-10, 8));
    show(PAST);
    expect([...state.windows]).toEqual(["dana Fri Dec 04 2026 to Fri Dec 25 2026"]);
    expect(headings()).toEqual(["Thu, Dec 24"]);
    fireEvent.click(older());
    expect([...state.windows].at(-1)).toBe("dana Fri Nov 13 2026 to Fri Dec 04 2026");
    expect(headings()).toEqual(["Thu, Dec 24", "Thu, Dec 3", "Fri, Nov 20"]);
    expect(screen.getByRole("heading", { name: "Thu, Dec 3" })).toHaveFocus();
    fireEvent.click(older());
    expect(screen.getByText("No Dose from Oct 23 to Nov 12.")).toHaveFocus();
    fireEvent.click(older());
    noButton("Show older Doses");
    // Not that none was taken before: the app does not know that.
    expect(screen.getByText("This list has no Doses from before these.")).toBeInTheDocument();
  });

  it("pass over the time without any Medication, and say the year of another one", () => {
    state.since = new Date(2025, 0, 1).getTime();
    state.endedAt = new Date(2025, 5, 11, 12).getTime();
    now(due("white", "White tablet", new Date(2025, 5, 10, 8).getTime(), mark(new Date(2025, 5, 11, 9).getTime())));
    show(PAST);
    expect(screen.getByText("No Dose from Dec 4 to Dec 24.")).toBeInTheDocument();
    fireEvent.click(older());
    expect([...state.windows].at(-1)).toBe("dana Thu May 22 2025 to Thu Jun 12 2025");
    expect(headings()).toEqual(["Tue, Jun 10, 2025"]);
    expect(rows("Doses, Tue, Jun 10, 2025")).toEqual(["White tablet 10 mg8:00 AMMarked on Jun 11, 2025, 9:00 AM by youTaken"]);
  });

  it("begin anew on another day, so that no day is left out between two parts", () => {
    state.since = 0;
    now(white(25, 8), white(3, 8), white(4, 8));
    show(PAST);
    fireEvent.click(older());
    expect(headings()).toEqual(["Fri, Dec 4", "Thu, Dec 3"]);
    vi.setSystemTime(day(27, 0, 1));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(headings()).toEqual(["Fri, Dec 25"]);
    fireEvent.click(older());
    expect(headings()).toEqual(["Fri, Dec 25", "Fri, Dec 4", "Thu, Dec 3"]);
  });

  it("say so when there are none, while they load, when they fail and without Access", () => {
    state.since = NOW;
    now();
    show(PAST);
    expect(screen.getByText("No Dose from before yesterday yet.")).toBeInTheDocument();
    cleanup();
    state.answers["health:pastDoses"] = "loading";
    show(PAST);
    expect(within(screen.getByRole("main")).getByRole("status")).toHaveTextContent("Loading…");
    cleanup();
    state.answers["health:pastDoses"] = new Error("Server Error");
    show(PAST);
    expect(within(screen.getByRole("main")).getByRole("alert")).toHaveTextContent(/could not load/);
    expect(button("Theo")).toBeInTheDocument();
    cleanup();
    state.people = [];
    show(PAST);
    expect(within(screen.getByRole("main")).getByRole("alert")).toHaveTextContent("No Access to Health");
  });

  const corrected = (first: Mark, ...corrections: Mark[]) => ({ ...first, corrections }) as unknown as Mark;
  const correct = () => fireEvent.click(button("Correct a wrong mark"));
  const ofTheo = { pathname: PAST, state: { whose: "theo" } };

  it("show the first mark and every correction of it, with who and when, and stand as the last one says", () => {
    theos(
      white(20, 8, corrected(mark(day(20, 8, 5), avery), mark(day(26, 9), me, "missed", "c1"))),
      white(20, 20, corrected(mark(day(20, 20, 5), avery, "missed"), mark(day(25, 9), avery, "taken", "c1"), mark(day(26, 9), me, "missed", "c2"))),
    );
    state.takenBefore = [{ medicationId: "drops", name: "Blue drops", amount: "2 drops", dose: corrected(mark(day(20, 12, 30), avery, "taken", "d2"), mark(day(26, 9), me, "notTaken", "c3")) }] as PastDoses["asNeeded"];
    show(ofTheo);
    expect(rows("Doses for Theo, Sun, Dec 20")).toEqual([
      "White tablet 10 mg8:00 AMFirst marked as taken at 8:05 AM by Avery MarloweCorrected to missed on Sat, Dec 26, 9:00 AM by youMissed",
      "Blue drops 2 dropsAs needed, at 12:30 PMFirst marked as taken by Avery MarloweCorrected to not taken on Sat, Dec 26, 9:00 AM by youNot taken",
      "White tablet 10 mg8:00 PMFirst marked as missed at 8:05 PM by Avery MarloweCorrected to taken on Fri, Dec 25, 9:00 AM by Avery MarloweCorrected to missed on Sat, Dec 26, 9:00 AM by youMissed",
    ]);
  });

  it("are corrected on request, after a question, once the three days are over", async () => {
    theos(white(23, 20, mark(day(23, 20), avery)), white(23, 8, mark(day(23, 8, 5), avery, "taken", "d2")), white(22, 20), white(22, 8, mark(day(22, 9), avery, "takenBack", "d3")));
    show(ofTheo);
    noButton(/^Correct to/);
    correct();
    // Not one that can be taken back, and none that has no mark.
    expect(screen.getAllByRole("button", { name: /^Correct to/ }).map((b) => b.getAttribute("aria-label"))).toEqual(["Correct to missed: White tablet 10 mg, Wed, Dec 23, 8:00 AM"]);
    confirmed.mockReturnValue(false);
    fireEvent.click(button(/^Correct to missed/));
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Avery Marlowe marked this as taken at 8:05 AM. Correct it to missed? The first mark stays in sight beside your correction, and no other Dose changes.");
    expect(state.calls).toEqual([]);
    confirmed.mockReturnValue(true);
    state.effect = () => theos(white(23, 8, corrected(mark(day(23, 8, 5), avery, "taken", "d2"), mark(NOW, me, "missed", "c1"))));
    fireEvent.click(button(/^Correct to missed/));
    fireEvent.click(button(/^Saving|^Correct to missed/));
    await act(async () => {});
    expect(state.calls).toEqual([["health:correctDose", { doseId: "d2", at: day(23, 8, 5), last: undefined, status: "missed" }]]);
    expect(screen.getByText(/^Corrected to missed/)).toHaveFocus();
    // And back again, from what it is now.
    settle();
    fireEvent.click(button(/^Correct to taken/));
    expect(confirmed).toHaveBeenLastCalledWith("You corrected this to missed on Sat, Dec 26, 10:00 AM. Correct it to taken? The first mark stays in sight beside your correction, and no other Dose changes.");
    await act(async () => {});
    expect(state.calls[1]).toEqual(["health:correctDose", { doseId: "d2", at: day(23, 8, 5), last: "c1", status: "taken" }]);
    fireEvent.click(button("Hide the corrections"));
    noButton(/^Correct to/);
  });

  it("have no way to a correction where nothing can be corrected, or for whoever may only look", () => {
    now(white(24, 8, mark(day(24, 8))), white(22, 8));
    show(PAST);
    noButton("Correct a wrong mark");
    cleanup();
    state.mayCorrect = state.mayMark = false;
    now(white(22, 8, mark(day(22, 8))));
    show(PAST);
    noButton("Correct a wrong mark");
  });

  it("say why a correction failed, and keep the first mark", async () => {
    theos(white(22, 8, mark(day(22, 8, 5), avery)));
    state.failure = new ConvexError("That Dose changed since; look at it again");
    show(ofTheo);
    correct();
    fireEvent.click(button(/^Correct to missed/));
    await act(async () => {});
    expect(within(screen.getByRole("main")).getByRole("alert")).toHaveTextContent("That Dose changed since; look at it again");
    expect(rows("Doses for Theo, Tue, Dec 22")[0]).toContain("Marked at 8:05 AM by Avery Marlowe");
    // Not lost without a word at a sign-out.
    fireEvent.click(button("Sign out"));
    expect(button("Go back to it")).toBeInTheDocument();
  });

  it("say that a correction is on its way after the Parent left the page and came back, so it is not made twice", async () => {
    theos(white(22, 8, mark(day(22, 8, 5), avery)));
    const router = show(ofTheo);
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    correct();
    fireEvent.click(button(/^Correct to missed/));
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate(PAST, { state: ofTheo.state }));
    settle();
    correct();
    fireEvent.click(button("Saving…"));
    expect(state.calls).toHaveLength(1);

    await act(async () => answer());
    expect(button(/^Correct to missed/)).toBeInTheDocument();
    expect(state.calls).toHaveLength(1);
  });

  it("are for a Child to ask a Parent to correct, and say so to both until the answer", async () => {
    state.result = { status: "proposed", proposalId: "p1" };
    const asked = { ...mark(day(22, 8, 5), me), asked: "missed", askedIn: "p1" } as unknown as Mark;
    state.scheduled.theo = [due("syrup", "Cough syrup", day(22, 8), mark(day(22, 8, 5), me))];
    state.effect = () => (state.scheduled.theo = [due("syrup", "Cough syrup", day(22, 8), asked)]);
    show(PAST, theo);
    expect(screen.getByText(/After that a mark stays, and a Parent can correct a wrong one beside it\.$/)).toBeInTheDocument();
    fireEvent.click(button("Ask for a correction"));
    fireEvent.click(button("Ask to correct to missed: Cough syrup 10 mg, Tue, Dec 22, 8:00 AM"));
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("You marked this as taken at 8:05 AM. Ask a Parent to correct it to missed? The first mark stays in sight.");
    await act(async () => {});
    expect(state.calls).toMatchObject([["health:correctDose", { status: "missed" }]]);
    expect(rows("Doses, Tue, Dec 22")).toEqual(["Cough syrup 10 mg8:00 AMMarked at 8:05 AM by youYou asked a Parent to correct this to missed. Take it backTaken"]);
    noButton(/^Ask to correct/);
    // The button goes with the ask: the mark takes the focus.
    state.effect = () => (state.scheduled.theo = [due("syrup", "Cough syrup", day(22, 8), mark(day(22, 8, 5), me))]);
    const back = button("Take it back: Cough syrup 10 mg, Tue, Dec 22, 8:00 AM");
    back.focus();
    fireEvent.click(back);
    await act(async () => {});
    expect(state.calls.at(-1)).toEqual(["health:takeBackAsk", { proposalId: "p1" }]);
    expect(rows("Doses, Tue, Dec 22")[0]).not.toContain("You asked");
    expect(screen.getByText("Marked at 8:05 AM by you")).toHaveFocus();
    expect(button(/^Ask to correct to missed/)).toBeInTheDocument();
    cleanup();
    state.scheduled.theo = [due("syrup", "Cough syrup", day(22, 8), asked)];
    state.people = FAMILY;
    show({ pathname: PAST, state: { whose: "theo" } });
    expect(rows("Doses for Theo, Tue, Dec 22")).toEqual(["Cough syrup 10 mg8:00 AMMarked at 8:05 AM by youTheo asked to correct this to missed. Decide in ProposalsTaken"]);
  });

  it("let go of the mark of one taken as needed for three days, and its day takes the focus", async () => {
    theos(white(24, 8));
    state.takenBefore = [
      { medicationId: "drops", name: "Blue drops", amount: "2 drops", dose: mark(day(24, 11), avery) },
      { medicationId: "drops", name: "Blue drops", amount: "2 drops", dose: mark(day(22, 11), avery, "taken", "d2") },
    ] as PastDoses["asNeeded"];
    state.effect = () => (state.takenBefore = state.takenBefore.slice(1));
    show(ofTheo);
    button("Take the mark back: Blue drops 2 drops, Thu, Dec 24, at 11:00 AM").focus();
    fireEvent.click(button(/^Take the mark back/));
    await act(async () => {});
    expect(state.calls).toEqual([["health:takeBackDose", { doseId: "d1", at: day(24, 11) }]]);
    expect(rows("Doses for Theo, Thu, Dec 24")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Thu, Dec 24" })).toHaveFocus();
    correct();
    expect(button("Correct to not taken: Blue drops 2 drops, Tue, Dec 22, at 11:00 AM")).toBeInTheDocument();
  });

  it("give the focus to the day of a mark that was taken back, also where a tapped button gets none (Safari)", async () => {
    theos(white(24, 8));
    state.takenBefore = [{ medicationId: "drops", name: "Blue drops", amount: "2 drops", dose: mark(day(24, 11), avery) }] as PastDoses["asNeeded"];
    state.effect = () => (state.takenBefore = []);
    show(ofTheo);
    expect(document.body).toHaveFocus();
    fireEvent.click(button(/^Take the mark back/));
    await act(async () => {});
    expect(screen.getByRole("heading", { name: "Thu, Dec 24" })).toHaveFocus();
  });

  describe("of one taken as needed, whose mark is taken back on", () => {
    const thursday = mark(day(24, 11), avery);
    const wednesday = mark(day(23, 12), avery, "taken", "d2");
    const drops = (...marks: Mark[]) => {
      state.asNeeded.theo = [asNeeded(marks)];
      state.takenBefore = marks.map((dose) => ({ medicationId: "drops", name: "Blue drops", amount: "2 drops", dose })) as PastDoses["asNeeded"];
    };
    const last = "Take the mark back: Blue drops 2 drops, the last one";
    const ofThursday = "Take the mark back: Blue drops 2 drops, Thu, Dec 24, at 11:00 AM";
    const ofWednesday = "Take the mark back: Blue drops 2 drops, Wed, Dec 23, at 12:00 PM";
    const LISTS = [
      ["the page of past Doses", ofTheo, ofThursday, THEOS, last],
      ["the page of Medications", THEOS, last, ofTheo, ofThursday],
    ] as const;
    beforeEach(() => {
      theos();
      drops(thursday, wednesday);
      state.effect = () => drops(wednesday);
    });
    async function startsOn(here: { pathname: string; state: unknown }, itsButton: string, there: { pathname: string; state: unknown }) {
      const router = show(here);
      let answer = () => {};
      state.answer = new Promise((resolve) => (answer = resolve));
      fireEvent.click(button(itsButton));
      await act(async () => router.navigate(there.pathname, { state: there.state }));
      settle();
      return () => act(async () => answer());
    }

    it.each(LISTS)("%s, say so on the other page, so that it is not done twice", async (_, here, itsButton, there, sameButton) => {
      const answer = await startsOn(here, itsButton, there);
      noButton(sameButton);
      screen.getAllByRole("button", { name: "Saving…" }).forEach((b) => fireEvent.click(b));
      expect(state.calls).toEqual([["health:takeBackDose", { doseId: "d1", at: day(24, 11) }]]);

      await answer();
      noButton("Saving…");
      expect(state.calls).toHaveLength(1);
      fireEvent.click(button("Sign out"));
      await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
    });

    it.each(LISTS)("%s, say on the other page why it failed, and it can be done there", async (_, here, itsButton, there, sameButton) => {
      state.failure = new ConvexError("That mark can no longer be taken back");
      const answer = await startsOn(here, itsButton, there);
      await answer();
      expect(screen.getByRole("alert")).toHaveTextContent("That mark can no longer be taken back");
      state.failure = null;
      await act(async () => fireEvent.click(button(sameButton)));
      expect(state.calls).toHaveLength(2);
      expect(screen.queryByRole("alert")).toBeNull();
      // Nothing of the first try is left to ask about.
      fireEvent.click(button("Sign out"));
      await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
    });

    it("the page of Medications, leave the other marks to take back, and their day takes the focus", async () => {
      const answer = await startsOn(THEOS, last, ofTheo);
      expect(button(ofWednesday)).toHaveAttribute("aria-disabled", "false");
      button("Saving…").focus();
      fireEvent.click(button("Saving…"));
      state.effect = () => drops(mark(day(24, 11), avery, "taken", "d3"), wednesday);
      await answer();
      expect(screen.getByRole("heading", { name: "Thu, Dec 24" })).toHaveFocus();
    });

    it("the page of Medications, still say why it failed once the mark is too old to take back", async () => {
      drops(mark(day(23, 10, 1), avery));
      const router = show(THEOS);
      let answer = () => {};
      state.answer = new Promise((resolve) => (answer = resolve));
      state.failure = new ConvexError("That mark can no longer be taken back");
      fireEvent.click(button(last));
      await act(async () => router.navigate("/chores"));
      await act(async () => answer());
      vi.setSystemTime(day(26, 10, 2));
      await act(async () => router.navigate(THEOS.pathname, { state: THEOS.state }));
      expect(screen.getByRole("alert")).toHaveTextContent("That mark can no longer be taken back");
      noButton(last);
    });

    it("the page of past Doses, are not the correction of an old one, which says nothing on the page of Medications", async () => {
      drops(mark(day(22, 11), avery));
      const router = show(ofTheo);
      state.failure = new Error("Server Error");
      correct();
      await act(async () => fireEvent.click(button(/^Correct to not taken/)));
      await act(async () => router.navigate(THEOS.pathname, { state: THEOS.state }));
      expect(screen.queryByRole("alert")).toBeNull();
      fireEvent.click(button("Sign out"));
      expect(button("Go back to it")).toBeInTheDocument();
    });
  });

  it("have no button to take back one taken as needed days ago, on the page of Medications", () => {
    theos();
    state.asNeeded.theo = [asNeeded([mark(day(23, 11), avery)])];
    show(THEOS);
    expect(button(/^Take the mark back/)).toBeInTheDocument();
    cleanup();
    state.asNeeded.theo = [asNeeded([mark(day(23, 9), avery)])];
    show(THEOS);
    noButton(/^Take the mark back/);
  });
});
