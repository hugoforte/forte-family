import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";
import type { Schedule } from "../../convex/lib/medicationRules";
import type { AsNeeded, DueDose, Mark } from "../lib/medications";
import { deviceTimeZone } from "../lib/time";

type Medication = { _id: string; name: string; schedules: Schedule[]; stoppedAt?: number; version: number };

const state = vi.hoisted(() => ({
  viewer: undefined as unknown,
  signedIn: true,
  people: undefined as unknown,
  medications: {} as Record<string, Medication[]>,
  scheduled: {} as Record<string, DueDose[]>,
  asNeeded: {} as Record<string, AsNeeded[]>,
  mayMark: true,
  asked: {} as Record<string, unknown[]>,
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

type Args = { memberId: string; medicationId: string; from: number; until: number };
function answerOf(name: string, args: Args): unknown {
  if (name in state.answers) return state.answers[name] === "loading" ? undefined : state.answers[name];
  if (name === "members:viewer") return state.viewer;
  if (name === "health:people") return state.people;
  if (["health:latest", "health:recent", "health:observations", "health:visits", "health:visitsAsked"].includes(name)) return [];
  if (name === "health:visitsSince") return { visits: [], more: false };
  if (name === "health:medicationsAsked") return state.asked[args.memberId] ?? [];
  if (name === "health:medications") {
    const all = state.medications[args.memberId] ?? [];
    return { taken: all.filter((m) => m.stoppedAt === undefined), stopped: all.filter((m) => m.stoppedAt !== undefined), moreStopped: false };
  }
  if (name === "health:doses") {
    const scheduled = (state.scheduled[args.memberId] ?? []).filter(({ dueAt }) => dueAt >= args.from && dueAt < args.until);
    return { scheduled, asNeeded: state.asNeeded[args.memberId] ?? [], mayMark: state.mayMark };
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
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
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
const medication = (_id: string, name: string, over: Partial<Schedule> = {}, rest: Partial<Medication> = {}): Medication => ({ _id, name, schedules: [timing(over)], version: 1, ...rest });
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
  Object.assign(state, {
    signedIn: true,
    people: FAMILY,
    medications: { dana: [medication("white", "White tablet")], theo: [medication("syrup", "Cough syrup", { amount: "5 ml", times: [450] })] },
    scheduled: { dana: [due("white", "White tablet", MORNING), due("white", "White tablet", EVENING)], theo: [due("syrup", "Cough syrup", MORNING)] },
    asNeeded: {},
    mayMark: true,
    asked: {},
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
    now(
      due("white", "White tablet", MORNING, mark(day(26, 8, 5), avery)),
      due("oval", "Oval tablet", day(26, 9), mark(day(26, 9, 30), me, "missed", "d2")),
      due("red", "Red tablet", day(26, 9, 30), mark(day(26, 9, 50), avery, "takenBack", "d3")),
      due("pink", "Pink tablet", day(26, 10, 30)),
      due("white", "White tablet", EVENING),
    );
    show();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Doses today", "What you take"]);
    expect(rows("Doses today")).toEqual([
      "White tablet 10 mg8:00 AMMarked as taken at 8:05 AM by Avery MarloweTake the mark backTaken",
      "Oval tablet 10 mg9:00 AMMarked as missed at 9:30 AM by youTake the mark backMissed",
      "Red tablet 10 mg9:30 AM · 30 min agoNot marked now. Avery Marlowe took the mark back at 9:50 AM.Mark as missedMark as taken",
      "Pink tablet 10 mg10:30 AMNot marked yetMark as taken",
      "White tablet 10 mg8:00 PMNot marked yetMark as taken early",
    ]);
    // Said aloud too, no button is what is so: each is what it does.
    const names = within(screen.getByRole("list", { name: "Doses today" })).getAllByRole("button").map((b) => b.getAttribute("aria-label"));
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
    now(due("oval", "Oval tablet", MORNING), due("white", "White tablet", MORNING));
    show();
    // Avery's phone marks the first one, and the rows below it move.
    top.y = 150;
    now(due("oval", "Oval tablet", MORNING, mark(NOW, avery)), due("white", "White tablet", MORNING));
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

  it("say who was first, for the second of two", async () => {
    state.result = { status: "already" };
    state.effect = () => now(due("white", "White tablet", MORNING, mark(day(26, 9, 59), avery)));
    show();
    fireEvent.click(button(taken));
    await said("It was marked before you tapped. Marked as taken at 9:59 AM by Avery Marlowe");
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
    state.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    show();
    fireEvent.click(button(taken));
    expect(state.calls).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent("No connection, so nothing is marked. Try again once there is one.");
    expect(button(taken)).toBeInTheDocument();
    // What another device marks meanwhile is what is so, and the word goes.
    now(due("white", "White tablet", MORNING, mark(NOW, avery)));
    refresh();
    expect(rows("Doses today")).toEqual(["White tablet 10 mg8:00 AMMarked as taken at 10:00 AM by Avery MarloweTake the mark backTaken"]);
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
    now(due("oval", "Oval tablet", day(25, 21)), white, due("red", "Red tablet", day(25, 21), mark(day(25, 21, 5), avery, "missed", "d2")));
    show();
    expect(rows("Doses yesterday")).toEqual(["Oval tablet 10 mgYesterday, 9:00 PMNot marked yetMark as missedMark as taken"]);
    expect(document.body.textContent).not.toContain("White tablet 10 mgYesterday");
    fireEvent.click(button("Show the 2 Doses that were marked"));
    expect(rows("Marked yesterday")).toEqual([
      "White tablet 10 mgYesterday, 8:00 PMMarked as taken yesterday, 8:05 PM by youTake the mark backTaken",
      "Red tablet 10 mgYesterday, 9:00 PMMarked as missed yesterday, 9:05 PM by Avery MarloweTake the mark backMissed",
    ]);
    settle();
    fireEvent.click(button("Take the mark back: White tablet 10 mg, Yesterday, 8:00 PM"));
    expect(state.calls).toEqual([["health:takeBackDose", { doseId: "d1", at: day(25, 20, 5) }]]);
    await act(async () => {});
    fireEvent.click(button("Hide the 2 Doses that were marked"));
    expect(screen.queryByRole("list", { name: "Marked yesterday" })).toBeNull();
    now(white);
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
    now(due("white", "White tablet", MORNING, mark(NOW, avery)), due("white", "White tablet", EVENING));
    state.scheduled.theo = state.scheduled.dana;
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
    now(due("white", "White tablet", MORNING, mark(day(26, 8, 5))), due("oval", "Oval tablet", MORNING, mark(day(26, 9, 59), avery, "missed", "d2")));
    show();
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
    state.asNeeded.dana = [asNeeded([mark(day(26, 7), avery), before])];
    show();
    expect(rows("As needed")).toEqual(["Blue drops 2 dropsLast one at 7:00 AM by Avery Marlowe · 3 h agoBefore that: yesterday, 10:30 PM by youTake the mark backMark as taken"]);
    cleanup();
    state.asNeeded.dana = [asNeeded([])];
    show();
    expect(rows("As needed")).toEqual(["Blue drops 2 dropsNone marked yetMark as taken"]);
  });

  it("says who took a mark back, and when", () => {
    state.asNeeded.dana = [{ ...asNeeded([before]), takenBack: mark(day(26, 9), avery, "takenBack", "d3") } as AsNeeded];
    show();
    expect(rows("As needed")[0]).toMatch(/^Blue drops 2 dropsLast one yesterday, 10:30 PM by you · 11 h agoAvery Marlowe took a mark back at 9:00 AM\.Take the mark back/);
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
    state.asNeeded.dana = [asNeeded([mark(NOW - 4 * MIN, avery)])];
    show();
    confirmed.mockReturnValue(false);
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    expect(confirmed).toHaveBeenCalledExactlyOnceWith("Avery Marlowe marked one 4 min ago. Mark another one?");
    expect(state.calls).toEqual([]);
  });

  it("says so when someone else was a moment faster", async () => {
    state.asNeeded.dana = [asNeeded([])];
    state.result = { status: "already" };
    state.effect = () => (state.asNeeded.dana = [asNeeded([mark(NOW, avery)])]);
    show();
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
    expect(rows("Medications")).toEqual(["Blue drops 2 dropsAs neededEdit", "White tablet 15 mgEvery day at 8:00 AM and 8:00 PMEdit"]);
  });

  it("says how much and when, what changes tomorrow, and what was stopped", () => {
    state.medications.dana = [
      medication("white", "White tablet", {}, { schedules: [timing({ until: day(27) }), timing({ amount: "20 mg", times: [540], from: day(27) })] }),
      medication("gel", "Knee gel", { amount: undefined, times: [1260], days: [1, 3, 5] }),
      medication("old", "Pink syrup", { amount: "5 ml" }, { stoppedAt: day(17, 12) }),
    ];
    show();
    expect(rows("Medications")).toEqual(["White tablet 10 mgEvery day at 8:00 AM and 8:00 PMEditFrom tomorrow: 20 mg, every day at 9:00 AM", "Knee gelMon, Wed, and Fri at 9:00 PMEdit"]);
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
    expect(state.calls).toEqual([["health:addMedication", { memberId: "dana", name: "Pink syrup", amount: "5 ml", times: [495], days: [1, 5], timeZone: zone }]]);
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
    fireEvent.click(button("Sunday"));
    fireEvent.click(button("Saturday"));
    expect(button("Sunday")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button("Add"));
    await said("Medication added.");
    expect(state.calls).toEqual([["health:addMedication", { memberId: "dana", name: "Oval tablet", amount: undefined, times: [0, 480], days: [1, 2, 3, 4, 5], timeZone: zone }]]);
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
    expect(state.calls).toEqual([["health:addMedication", { memberId: "theo", name: "Blue inhaler", amount: undefined, times: [], days: [], timeZone: zone }]]);
  });

  it.each([
    ["A Medication needs a name", () => type("Time 1", "08:00")],
    ["Say at what time it is taken, or pick As needed", () => type("Name", "Oval tablet")],
    ["Fill in every time, or remove it", () => (type("Name", "Oval tablet"), type("Time 1", "08:00"), fireEvent.click(button("Add a time")))],
    ["Two of the times are the same", () => (type("Name", "Oval tablet"), type("Time 1", "08:00"), fireEvent.click(button("Add a time")), type("Time 2", "08:00"))],
    ["Pick at least one day of the week", () => (type("Name", "Oval tablet"), type("Time 1", "08:00"), ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].forEach((d) => fireEvent.click(button(d))))],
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
    expect(state.calls).toEqual([["health:editMedication", { medicationId: "white", version: 1, starts: "now", name: "Round tablet", amount: "20 mg", times: [480], days: EVERY_DAY, timeZone: zone }]]);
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
    state.failure = new Error("Server Error");
    show();
    fireEvent.click(button(taken));
    await screen.findByRole("alert");
    now(due("white", "White tablet", MORNING, mark(NOW, avery)));
    refresh();
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(false);
    await signsOut();
  });

  it("is nothing when someone else marked the Dose just before", async () => {
    state.result = { status: "already" };
    state.effect = () => now(due("white", "White tablet", MORNING, mark(NOW, avery)));
    show();
    await act(async () => fireEvent.click(button(taken)));
    expect(rows("Doses today")[0]).toContain("It was marked before you tapped.");
    fireEvent.click(button("Sign out"));
    expect(asks()).toBe(false);
    await signsOut();
  });

  it("is a Dose taken as needed that was not added, because another one was", async () => {
    state.asNeeded = { dana: [asNeeded([])] };
    state.result = { status: "already" };
    state.effect = () => (state.asNeeded = { dana: [asNeeded([mark(NOW, avery, "taken", "theirs")])] });
    show();
    let answer = () => {};
    state.answer = new Promise((resolve) => (answer = resolve));
    fireEvent.click(button("Mark as taken: Blue drops 2 drops"));
    fireEvent.click(button("Sign out"));
    await act(async () => answer());
    expect(asks()).toBe(true);
    fireEvent.click(button("Go back to it"));
    expect(screen.getByText(/so yours is not added/)).toBeInTheDocument();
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

  it("show what waits, to the Child and to a Parent", () => {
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
    cleanup();
    show(undefined, theo);
    expect(screen.getByRole("heading", { name: "Waiting for a Parent" })).toBeInTheDocument();
    expect(rows("Medications")[1]).toMatch(/You asked a Parent to stop it\.$/);
    noButton(/^Edit/);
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
  const kept = JSON.stringify([router.state.location, asked.mock.calls, { ...localStorage }, { ...sessionStorage }, logged.mock.calls]);
  expect(kept).not.toMatch(/tablet|10 mg/i);
  expect(document.title).toBe(title);
});
