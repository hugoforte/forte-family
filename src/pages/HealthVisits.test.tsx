import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";
import { toLocalInput } from "../lib/time";
import { leftBehind } from "../test/leftBehind";

type Visit = { _id: string; kind: string; with: string; at: number; note?: string; version: number };

const state = vi.hoisted(() => ({
  signedIn: true,
  viewer: undefined as unknown,
  people: undefined as unknown,
  visits: {} as Record<string, Visit[]>,
  asked: {} as Record<string, unknown[]>,
  // A query that fails, or loads, by its name.
  answers: {} as Record<string, unknown>,
  loaded: 20,
  calls: [] as [string, unknown][],
  result: { status: "applied" } as unknown,
  failure: null as Error | null,
  // A change waits for this, when a test sets it.
  answer: null as Promise<void> | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
  signOut: vi.fn(),
  loadAnew: vi.fn(),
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
const refresh = () => act(() => listeners.forEach((again) => again()));

type Args = { memberId: string; since: number; before: number; visitId: string };
const byTime = (a: Visit, b: Visit) => a.at - b.at;
function answerOf(name: string, args: Args): unknown {
  if (name in state.answers) return state.answers[name] === "loading" ? undefined : state.answers[name];
  if (name === "members:viewer") return state.viewer;
  if (name === "health:people") return state.people;
  if (name === "health:latest" || name === "health:recent") return [];
  if (name === "health:visitsAsked") return state.asked[args.memberId] ?? [];
  if (name === "health:visitsSince") return { visits: state.visits[args.memberId].filter(({ at }) => at >= args.since).sort(byTime), more: false };
  if (name === "health:visits") return state.visits[args.memberId].filter(({ at }) => at < args.before).sort(byTime).reverse();
  if (name === "health:observations") return [];
  if (name === "health:visit") {
    return Object.values(state.visits).flat().find(({ _id }) => _id === args.visitId) ?? new ConvexError("No such record, or it is not yours to open");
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
  // It hands an Error over rather than throwing it.
  useQueries: (queries: Record<string, { query: Query; args: Args }>) => {
    useLive();
    return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, answerOf(getFunctionName(query), args)]));
  },
  usePaginatedQuery: (query: Query, args: Args) => {
    useLive();
    const all = thrown(answerOf(getFunctionName(query), args)) as unknown[] | undefined;
    if (!all) return { results: [], status: "LoadingFirstPage", loadMore: () => {} };
    return { results: all.slice(0, state.loaded), status: all.length > state.loaded ? "CanLoadMore" : "Exhausted", loadMore: (n: number) => (state.loaded += n) };
  },
  useMutation: (mutation: Query) => async (args: unknown) => {
    state.calls.push([getFunctionName(mutation), args]);
    await state.answer;
    if (state.failure) throw state.failure;
    return state.result;
  },
  useConvexConnectionState: () => state.connection,
}));
vi.mock("@workos-inc/authkit-react", () => ({ useAuth: () => ({ user: null, signOut: state.signOut }) }));
vi.mock("../lib/push", async (original) => ({ ...(await original<object>()), forgetDeviceOnSignOut: async () => {} }));
vi.mock("../lib/signedOut", async (original) => ({ ...(await original<object>()), loadAnew: state.loadAnew }));

const { default: App } = await import("../App");
const { rememberSignOut, SIGNED_OUT_KEY } = await import("../lib/signedOut");

const day = (month: number, date: number, hour = 9, minute = 30, year = 2026) => new Date(year, month - 1, date, hour, minute).getTime();
const NOW = day(12, 26, 10, 0);
const dana = { _id: "dana", name: "Dana Marlowe", role: "parent" } as unknown as Doc<"members">;
const theo = { _id: "theo", name: "Theo Marlowe", role: "child" } as unknown as Doc<"members">;
const FAMILY = [
  { _id: "dana", name: "Dana Marlowe", isMe: true },
  { _id: "theo", name: "Theo Marlowe", isMe: false },
];
const visit = (_id: string, kind: string, who: string, at: number, note?: string): Visit => ({ _id, kind, with: who, at, ...(note !== undefined && { note }), version: 1 });

function show(at: string | { pathname: string; state: unknown } = "/health/visits", viewer = dana) {
  state.viewer = viewer;
  if (viewer === theo) state.people = [{ _id: "theo", name: "Theo Marlowe", isMe: true }];
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const rows = (name: string) =>
  within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((row) => row.textContent!.replaceAll("\u00a0", " "));
const heading = (name: string) => screen.queryByRole("heading", { name });
const status = (text: string) => screen.findAllByRole("status").then((all) => all.find((s) => s.textContent === text) ?? Promise.reject(new Error(`No status "${text}"`)));

let logged: ReturnType<typeof vi.spyOn>;
let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  localStorage.clear();
  Object.assign(state, {
    signedIn: true,
    people: FAMILY,
    visits: {
      dana: [
        visit("v1", "doctor", "Dr. Chen", day(1, 12, 9, 30, 2027)),
        visit("v2", "dentist", "Dr. Alvarez", day(12, 20, 15, 30)),
        visit("v3", "doctor", "Family doctor", day(11, 30), "Blood pressure is fine.\nCome back in a year."),
        visit("v4", "other", "Physio", day(10, 2, 9, 30, 2025)),
      ],
      theo: [visit("t1", "dentist", "Dr. Alvarez", day(12, 26, 15, 0))],
    },
    asked: {},
    answers: {},
    loaded: 20,
    calls: [],
    result: { status: "applied" },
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
  state.loadAnew.mockReset();
});

describe("the page of Visits", () => {
  it("shows what is coming, then what was, newest first, with what came of it", () => {
    show();
    expect(rows("Coming up")).toEqual(["Doctor, Dr. ChenTue, Jan 12, 9:30 AM · in 17 daysShareEdit"]);
    expect(rows("Earlier")).toEqual([
      "Dentist, Dr. AlvarezSun, Dec 20, 3:30 PM · 6 days agoShareWhat came of it?",
      "Family doctorMon, Nov 30, 9:30 AM · 26 days agoShareEditBlood pressure is fine.\nCome back in a year.",
      "PhysioOct 2, 2025, 9:30 AMShareEdit",
    ]);
  });

  it("names the pages of Health, each for the same Member", () => {
    const router = show({ pathname: "/health/visits", state: { whose: "theo" } });
    const bar = within(screen.getByRole("navigation", { name: "Pages of Health" }));
    expect(bar.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")])).toEqual([
      ["Overview", "/health", null],
      ["Trends", "/health/trends", null],
      ["Visits", "/health/visits", "page"],
      ["Medications", "/health/medications", null],
      ["Reports", "/health/reports", null],
    ]);
    expect(rows("Coming up for Theo")).toEqual(["Dentist, Dr. AlvarezToday, 3:00 PMEdit"]);
    fireEvent.click(bar.getByRole("link", { name: "Trends" }));
    expect(router.state.location).toMatchObject({ pathname: "/health/trends", state: { whose: "theo" } });
    fireEvent.click(screen.getByRole("link", { name: "Visits" }));
    expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
  });

  it("moves a Visit from one list to the other an hour after it began", () => {
    vi.setSystemTime(day(12, 26, 15, 59));
    show({ pathname: "/health/visits", state: { whose: "theo" } });
    expect(rows("Coming up for Theo")).toHaveLength(1);
    cleanup();
    vi.setSystemTime(day(12, 26, 16, 0));
    show({ pathname: "/health/visits", state: { whose: "theo" } });
    expect(screen.getByText("No Visit is coming up.")).toBeInTheDocument();
    expect(rows("Earlier for Theo")).toEqual(["Dentist, Dr. AlvarezToday, 3:00 PMWhat came of it?"]);
  });

  it("stops asking what came of it after 30 days", () => {
    state.visits.dana = [visit("a", "doctor", "Dr. Chen", day(11, 26, 0, 0)), visit("b", "doctor", "Dr. Chen", day(11, 25, 23, 59))];
    show();
    expect(rows("Earlier")).toEqual(["Doctor, Dr. ChenThu, Nov 26, 12:00 AM · 30 days agoShareWhat came of it?", "Doctor, Dr. ChenWed, Nov 25, 11:59 PMShareEdit"]);
  });

  it("says so when there is none", () => {
    state.visits.dana = [];
    show();
    expect(screen.getByText("No Visit is coming up.")).toBeInTheDocument();
    expect(screen.getByText(/listed here once they are over/)).toBeInTheDocument();
  });

  it("shows older ones a page at a time", () => {
    state.visits.dana = Array.from({ length: 23 }, (_, i) => visit(`o${i}`, "other", `Physio ${i}`, day(6, i + 1)));
    show();
    expect(rows("Earlier")).toHaveLength(20);
    fireEvent.click(button("Show older Visits"));
    refresh();
    expect(rows("Earlier")).toHaveLength(23);
  });

  it("offers no form for a kind this app does not know yet", () => {
    state.visits.dana = [visit("x", "telehealth", "Dr. Chen", day(12, 28))];
    show();
    expect(rows("Coming up")).toEqual(["Dr. ChenMon, Dec 28, 9:30 AM · in 2 daysShare"]);
  });

  it("loads, is refused, and fails without taking the page along", () => {
    state.answers = { "health:people": "loading" };
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    cleanup();
    state.answers = { "health:people": [] };
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Health");
    cleanup();
    state.answers = { "health:visits": new Error("Server Error") };
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The Visits could not load.");
    expect(button("Theo")).toBeInTheDocument();
  });
});

describe("the form of a Visit", () => {
  const add = () => fireEvent.click(button("Add a Visit"));
  const editChen = () => fireEvent.click(button(/^Edit Doctor, Dr\. Chen/));

  it("adds one, and says so", async () => {
    show();
    add();
    expect(heading("Add a Visit")).toHaveFocus();
    type("What", "dentist");
    type("With whom", "  Dr.  Alvarez ");
    type("When", "2027-01-20T14:15");
    fireEvent.click(button("Add"));
    expect(state.calls).toEqual([["health:addVisit", { memberId: "dana", kind: "dentist", with: "Dr. Alvarez", at: day(1, 20, 14, 15, 2027), note: undefined }]]);
    await status("Visit added.");
    expect(button("Add a Visit")).toHaveFocus();
  });

  it("adds one for a Child, and shows theirs next", async () => {
    show();
    add();
    type("Whose", "theo");
    type("With whom", "Dr. Chen");
    type("When", "2027-01-20T14:15");
    fireEvent.click(button("Add"));
    expect(state.calls[0][1]).toMatchObject({ memberId: "theo" });
    await status("Visit added for Theo.");
    expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
  });

  it.each([
    ["with nobody", { "With whom": " ", When: "2027-01-20T14:15" }, "Say who the Visit is with"],
    ["without a time", { "With whom": "Dr. Chen" }, "Say when the Visit is"],
    ["ten years ahead", { "With whom": "Dr. Chen", When: "2036-01-20T14:15" }, "A Visit's time is from the year 2000 to five years from now"],
    ["with too long a note", { "With whom": "Dr. Chen", When: "2027-01-20T14:15", "What came of it": "x".repeat(2001) }, "A Visit's note is at most 2,000 characters"],
  ])("refuses one %s before it is sent, and keeps what was typed", (_, typed, said) => {
    show();
    add();
    for (const [label, value] of Object.entries(typed)) type(label, value);
    fireEvent.click(button("Add"));
    expect(screen.getByRole("alert")).toHaveTextContent(said);
    expect(state.calls).toEqual([]);
    for (const [label, value] of Object.entries(typed)) expect(field(label).value).toBe(value);
  });

  it("counts the characters once a note is nearly full, and cuts nothing off", () => {
    show();
    add();
    type("What came of it", "x".repeat(1800));
    expect(field("What came of it")).toHaveAccessibleDescription("This can wait until after the Visit. Until then it can hold what to ask.");
    type("What came of it", "x".repeat(2100));
    expect(field("What came of it")).toHaveAccessibleDescription(/2,100 of 2,000 characters\.$/);
    expect(field("What came of it").value).toHaveLength(2100);
    expect(field("What came of it")).not.toHaveAttribute("maxlength");
  });

  it("opens at the note for a Visit that asks what came of it", async () => {
    show();
    fireEvent.click(button(/^What came of it\? Dentist, Dr\. Alvarez/));
    expect(field("What came of it")).toHaveFocus();
    type("What came of it", "No cavity.");
    fireEvent.click(button("Save"));
    expect(state.calls).toEqual([["health:editVisit", { visitId: "v2", version: 1, kind: "dentist", with: "Dr. Alvarez", at: day(12, 20, 15, 30), note: "No cavity." }]]);
    await status("Visit saved.");
  });

  it("keeps the seconds of a time that was not touched", () => {
    state.visits.dana = [visit("s", "doctor", "Dr. Chen", day(1, 12) + 1234)];
    vi.setSystemTime(day(1, 2));
    show();
    editChen();
    expect(field("When").value).toBe(toLocalInput(day(1, 12)));
  });

  it("deletes one, after a question", async () => {
    show();
    editChen();
    confirmed.mockReturnValueOnce(false);
    fireEvent.click(button("Delete"));
    expect(state.calls).toEqual([]);
    fireEvent.click(button("Delete"));
    expect(confirmed).toHaveBeenLastCalledWith("Delete this Visit?");
    expect(state.calls).toEqual([["health:removeVisit", { visitId: "v1", version: 1 }]]);
    await status("Visit deleted.");
  });

  it("goes back to the button that opened it", () => {
    show();
    editChen();
    expect(heading("Edit a Visit")).toHaveFocus();
    fireEvent.click(button("Cancel"));
    expect(confirmed).not.toHaveBeenCalled();
    expect(button(/^Edit Doctor, Dr\. Chen/)).toHaveFocus();
  });

  it("asks before Cancel loses something", () => {
    show();
    editChen();
    type("What came of it", "Ask about the knee.");
    confirmed.mockReturnValueOnce(false);
    fireEvent.click(button("Cancel"));
    expect(field("What came of it").value).toBe("Ask about the knee.");
    fireEvent.click(button("Cancel"));
    expect(heading("Edit a Visit")).toBeNull();
  });

  it("keeps what was typed when the save is refused, and saves once", async () => {
    let done = () => {};
    state.answer = new Promise((resolve) => (done = resolve));
    state.failure = new ConvexError("No such record, or it is not yours to open");
    show();
    editChen();
    type("What came of it", "Ask about the knee.");
    fireEvent.click(button("Save"));
    fireEvent.click(button("Saving…"));
    expect(state.calls).toHaveLength(1);
    expect(field("What came of it")).toHaveAttribute("readonly");
    await act(async () => done());
    expect(screen.getByRole("alert")).toHaveTextContent("No such record");
    expect(field("What came of it").value).toBe("Ask about the knee.");
  });

  it("says so without a connection", () => {
    state.connection = { isWebSocketConnected: false, connectionRetries: 3 };
    show();
    editChen();
    expect(screen.getAllByRole("status").map((s) => s.textContent).join()).toMatch(/connection/i);
  });

  it("shows a change made elsewhere beside what is typed", () => {
    show();
    editChen();
    type("What came of it", "Ask about the knee.");
    state.visits.dana[0] = { ...state.visits.dana[0], at: day(1, 14, 11, 0, 2027), version: 2 };
    refresh();
    expect(screen.getByRole("form")).toHaveTextContent("Thu, Jan 14, 11:00 AM");
    expect(field("What came of it").value).toBe("Ask about the knee.");
    fireEvent.click(button(/Load/));
    expect(field("When").value).toBe("2027-01-14T11:00");
    expect(field("What came of it").value).toBe("");
  });

  it.each(["Save", "Delete"])("%s sends the version it opened with, so the backend refuses it once the Visit changed elsewhere", async (name) => {
    state.failure = new ConvexError("That Visit changed since; look at it again");
    show();
    editChen();
    type("What came of it", "Ask about the knee.");
    state.visits.dana[0] = { ...state.visits.dana[0], with: "Dr. Okafor", version: 2 };
    refresh();
    await act(async () => fireEvent.click(button(name)));
    expect(state.calls).toEqual([[expect.any(String), expect.objectContaining({ visitId: "v1", version: 1 })]]);
    expect(field("What came of it").value).toBe("Ask about the knee.");
  });

  it("keeps what was typed when the Visit was deleted elsewhere, and adds it as a new one", async () => {
    show();
    editChen();
    type("What came of it", "Ask about the knee.");
    state.visits.dana.shift();
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("This Visit is gone.");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(button("Make it a new Visit"));
    fireEvent.click(button("Add"));
    expect(state.calls).toEqual([["health:addVisit", { memberId: "dana", kind: "doctor", with: "Dr. Chen", at: day(1, 12, 9, 30, 2027), note: "Ask about the knee." }]]);
    await status("Visit added.");
  });
});

describe("a note that is not saved", () => {
  const NOTE = "Ask about the knee.";
  const write = () => {
    fireEvent.click(button(/^Edit Doctor, Dr\. Chen/));
    type("What came of it", NOTE);
  };
  const leaves = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it("waits when the Member goes to another page and comes back", async () => {
    const router = show();
    write();
    await act(async () => router.navigate("/chores"));
    expect(document.body.textContent).not.toContain(NOTE);
    await act(async () => router.navigate("/health"));
    expect(document.body.textContent).not.toContain(NOTE);
    expect(screen.getByText(/You have not saved what you wrote about a Visit\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Go on with it" }));
    expect(field("What came of it").value).toBe(NOTE);
    expect(screen.getByText("You wrote this and did not save it yet.")).toBeInTheDocument();
    expect(heading("Edit a Visit")).toHaveFocus();
  });

  it("is not kept waiting when nothing was typed", async () => {
    const router = show();
    fireEvent.click(button(/^Edit Doctor, Dr\. Chen/));
    await act(async () => router.navigate("/chores"));
    await act(async () => router.navigate("/health/visits"));
    expect(heading("Coming up")).toBeInTheDocument();
    expect(heading("Edit a Visit")).toBeNull();
  });

  it("is not replaced when the Member opens another Visit from the Health page", async () => {
    const router = show();
    write();
    await act(async () => router.navigate("/health"));
    fireEvent.click(screen.getByRole("link", { name: /^What came of it\? Dentist/ }));
    expect(field("With whom").value).toBe("Dr. Chen");
    expect(field("What came of it").value).toBe(NOTE);
  });

  it("has the browser ask before the page goes, and only then", () => {
    show();
    expect(leaves()).toBe(false);
    write();
    expect(leaves()).toBe(true);
    type("What came of it", "");
    expect(leaves()).toBe(false);
  });

  const QUESTION = "Sign out without saving?";
  // What hides it is around it: .shell has a display of its own on a laptop.
  const page = () => document.querySelector(".shell")!.parentElement;

  it("hides the page at a sign-out and asks, and is gone after it", async () => {
    show();
    write();
    fireEvent.click(button("Sign out"));
    expect(heading(QUESTION)).toHaveFocus();
    expect(page()).not.toBeVisible();
    expect(state.signOut).not.toHaveBeenCalled();
    // Still asked for by the browser, until the Member lets it go.
    expect(leaves()).toBe(true);

    let asks = true;
    state.signOut.mockImplementation(() => void (asks = leaves()));
    fireEvent.click(button("Sign out and lose it"));
    expect(document.body.innerHTML).not.toContain(NOTE);
    await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
    expect(asks).toBe(false);
    expect(document.body.innerHTML).not.toContain(NOTE);
  });

  it("is there again when the Member goes back to it from the question, on any page", async () => {
    const router = show();
    write();
    fireEvent.click(button("Sign out"));
    fireEvent.click(button("Go back to it"));
    expect(heading(QUESTION)).toBeNull();
    expect(page()).toBeVisible();
    expect(button("Sign out")).toHaveFocus();
    expect(field("What came of it").value).toBe(NOTE);

    await act(async () => router.navigate("/chores"));
    fireEvent.click(button("Sign out"));
    await act(async () => fireEvent.click(button("Go back to it")));
    expect(router.state.location.pathname).toBe("/health/visits");
    expect(field("What came of it").value).toBe(NOTE);
    expect(state.signOut).not.toHaveBeenCalled();
  });

  it("does not hold up a sign-out that nobody answers for", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
    show();
    write();
    // An answer in time ends the wait.
    fireEvent.click(button("Sign out"));
    await act(() => vi.advanceTimersByTimeAsync(29_000));
    fireEvent.click(button("Go back to it"));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(state.signOut).not.toHaveBeenCalled();

    fireEvent.click(button("Sign out"));
    expect(screen.getByText(/With no answer, you are signed out in 30 seconds/)).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(29_000));
    expect(state.signOut).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(state.signOut).toHaveBeenCalledOnce();
    expect(leaves()).toBe(false);
    expect(document.body.innerHTML).not.toContain(NOTE);
  });

  it("signs out without an answer once a save that was under way is through", async () => {
    let saved = () => {};
    state.answer = new Promise((resolve) => (saved = resolve));
    show();
    write();
    fireEvent.click(button("Save"));
    fireEvent.click(button("Sign out"));
    expect(heading(QUESTION)).toBeInTheDocument();
    expect(state.signOut).not.toHaveBeenCalled();
    await act(async () => saved());
    await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
    expect(state.calls).toHaveLength(1);
  });

  it("does not ask at a sign-out with nothing typed", async () => {
    show();
    fireEvent.click(button("Sign out"));
    expect(heading(QUESTION)).toBeNull();
    await waitFor(() => expect(state.signOut).toHaveBeenCalledOnce());
  });

  // As when the session could not be renewed.
  const endSession = () => {
    state.signedIn = false;
    refresh();
  };

  it("is lost with a word when the session ends, which says nothing of Health", () => {
    show();
    write();
    vi.mocked(window.scrollTo).mockClear();
    endSession();
    expect(button("Sign in")).toBeInTheDocument();
    // The form it ended on may have been scrolled down.
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(screen.getByRole("alert")).toHaveTextContent("Your session ended before what you wrote or marked was saved, so it is gone. Sign in to do it again.");
    expect(document.body.textContent).not.toMatch(/Visit|Health|Chen|knee/);
    expect(leaves()).toBe(false);
  });

  it("is not said to be lost when nothing was, or when it was saved", async () => {
    show();
    write();
    fireEvent.click(button("Save"));
    await waitFor(() => expect(heading("Edit a Visit")).toBeNull());
    endSession();
    expect(button("Sign in")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is lost with a word when the Access goes, and never moves to another Member's Health", () => {
    show({ pathname: "/health/visits", state: { whose: "theo" } });
    fireEvent.click(button(/^Edit Dentist, Dr\. Alvarez/));
    type("What came of it", NOTE);
    state.people = [FAMILY[0]];
    refresh();
    expect(screen.getByText("You no longer have Access to this Health. What you wrote about a Visit is not saved.")).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(NOTE);
    expect(rows("Coming up")).toHaveLength(1);
  });

  it("is lost with a word also when no Health is left to see", () => {
    show("/health/visits", theo);
    fireEvent.click(button(/^Edit Dentist, Dr\. Alvarez/));
    type("What came of it", NOTE);
    state.people = [];
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Health");
    expect(screen.getByText("You no longer have Access to this Health. What you wrote about a Visit is not saved.")).toBeInTheDocument();
    expect(leaves()).toBe(false);
  });

  it("is in no title, address, history, storage or log", async () => {
    const router = show();
    const written = [vi.spyOn(Storage.prototype, "setItem"), vi.spyOn(history, "pushState"), vi.spyOn(history, "replaceState")];
    write();
    state.failure = new ConvexError("No such record, or it is not yours to open");
    await act(async () => fireEvent.click(button("Save")));
    act(() => void router.navigate("/chores"));
    act(() => void router.navigate("/health/visits"));
    const kept = leftBehind(document.title, router.state.location, { ...localStorage }, { ...sessionStorage }, written.map((spy) => spy.mock.calls), logged.mock.calls);
    expect(kept).not.toMatch(/knee|Chen/);
  });
});

describe("a Child's Visits", () => {
  it("go to a Parent first", async () => {
    state.result = { status: "proposed" };
    show("/health/visits", theo);
    fireEvent.click(button("Add a Visit"));
    expect(screen.queryByLabelText("Whose")).toBeNull();
    expect(screen.getByText("A Parent looks at it first. Nothing changes until a Parent says yes.")).toBeInTheDocument();
    type("With whom", "Dr. Chen");
    type("When", "2027-01-20T14:15");
    fireEvent.click(button("Send to a Parent"));
    await status("Sent to a Parent as a Proposal.");
  });

  it("show what waits, take one ask at a time, and can take each back", async () => {
    state.asked.theo = [
      { proposalId: "p1", ask: "add", then: { kind: "doctor", with: "Dr. Chen", at: day(1, 5, 8, 0, 2027), note: "My knee" } },
      { proposalId: "p2", ask: "change", visitId: "t1", then: { kind: "dentist", with: "Dr. Alvarez", at: day(12, 26, 16, 0) } },
    ];
    show("/health/visits", theo);
    expect(heading("Waiting for a Parent")).toBeInTheDocument();
    expect(rows("Asked for")).toEqual(["Doctor, Dr. ChenTue, Jan 5, 8:00 AM · in 10 daysMy kneeTake it back"]);
    expect(rows("Coming up")).toEqual(["Dentist, Dr. AlvarezToday, 3:00 PMShareYou asked a Parent to change it to this:Dentist, Dr. AlvarezToday, 4:00 PMTake it back"]);
    fireEvent.click(button(/^Take it back: Doctor, Dr\. Chen, Tue, Jan 5/));
    await status(confirmed.mock.lastCall![0].replace("Take this back", "Taken back").replace(/\?.*/, "."));
    fireEvent.click(button(/^Take it back: Dentist, Dr\. Alvarez, Today, 3:00/));
    await status("Taken back: Dentist, Dr. Alvarez, Today, 3:00 PM.");
    expect(state.calls).toEqual(["p1", "p2"].map((proposalId) => ["health:takeBackAsk", { proposalId }]));
  });

  it("show a Parent what their Child asked for, with the way to decide", () => {
    state.asked.theo = [
      { proposalId: "p1", ask: "add", then: { kind: "doctor", with: "Dr. Chen", at: day(1, 5, 8, 0, 2027) } },
      { proposalId: "p2", ask: "delete", visitId: "t1" },
    ];
    show({ pathname: "/health/visits", state: { whose: "theo" } });
    expect(heading("Theo asked to add")).toBeInTheDocument();
    expect(rows("Coming up for Theo")).toEqual(["Dentist, Dr. AlvarezToday, 3:00 PMEditTheo asked to delete it.Decide in Proposals"]);
    expect(screen.getAllByRole("link", { name: "Decide in Proposals" }).map((a) => a.getAttribute("href"))).toEqual(["/proposals", "/proposals"]);
    expect(screen.queryByRole("button", { name: /^Take it back/ })).toBeNull();
    fireEvent.click(button(/^Edit Dentist/));
    expect(screen.getByText("Theo asked for a change to this Visit, which waits in Proposals. Saving yours ends it.")).toBeInTheDocument();
  });
});

describe("a Visit put on the Calendar", () => {
  const today = Math.floor(Date.UTC(2026, 11, 26) / 86_400_000);
  const calendar = (_id: string, name: string, seenBy: unknown, over = {}) => ({ _id, name, color: "teal", seenBy, readFrom: today - 35, readTo: today + 400, waits: "nothing", ...over });
  const MEMBERS = [
    { _id: "dana", name: "Dana Marlowe", role: "parent" },
    { _id: "alex", name: "Alex Marlowe", role: "parent" },
    { _id: "theo", name: "Theo Marlowe", role: "child" },
    { _id: "wren", name: "Wren Marlowe", role: "child" },
  ];
  const GOOGLE = ", and by anyone who can open this calendar in Google Calendar";
  const put = () => screen.queryByRole("button", { name: /^Put on the Calendar/ });
  const typed = () => ["What", "Starts", "Ends", "Place", "Note", "Calendar"].map((label) => field(label).value);
  const isFor = () => screen.getAllByRole("checkbox", { checked: true }).map((box) => box.closest("label")!.textContent);
  const here = (router: ReturnType<typeof show>) => router.state.location.pathname + router.state.location.search;
  const press = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
  const theirs = { pathname: "/health/visits", state: { whose: "theo" } };
  beforeEach(() => {
    state.visits.dana[0].note = "Ask about the knee.";
    state.answers = {
      "calendar:addTo": [calendar("fam", "Family", "everyone"), calendar("par", "Parents", "parents"), calendar("two", "Soccer", [MEMBERS[0], MEMBERS[2]])],
      "members:list": MEMBERS,
    };
  });

  it("fills in its day and its time, and nothing else", async () => {
    show();
    expect(put()).toHaveAccessibleName(expect.stringMatching(/^Put on the Calendar: Doctor, Dr\. Chen, Tue, Jan 12, 9:30\sAM/));
    await press(/^Put on the Calendar/);
    expect(screen.getByRole("heading", { level: 1, name: "Add an Event" })).toHaveFocus();
    expect(typed()).toEqual(["", "2027-01-12T09:30", "2027-01-12T10:30", "", "", ""]);
    expect(screen.queryAllByRole("checkbox", { checked: true })).toEqual([]);
    expect(document.body.textContent).not.toMatch(/doctor|Chen|knee/i);
  });

  it("tells nobody until the Member has picked the calendar and who it is for", async () => {
    show();
    await press(/^Put on the Calendar/);
    expect(field("Calendar")).toHaveAccessibleDescription("Pick one, and it says here who sees it.");
    expect(screen.getByText("Nobody picked yet.")).toBeInTheDocument();
    type("What", "Dana is away");
    await press("Add");
    expect(screen.getByRole("alert")).toHaveTextContent("Pick the calendar that it goes on.");
    type("Calendar", "par");
    await press("Add");
    expect(screen.getByRole("alert")).toHaveTextContent("Say who it is for: the whole Family, or some of you by name.");
    // One or the other, and to let go of the last one picks nobody again.
    fireEvent.click(field("The whole Family"));
    expect([isFor(), screen.queryByText("For the whole Family. Nobody gets a mail.") !== null]).toEqual([["The whole Family"], true]);
    fireEvent.click(field("Theo Marlowe"));
    expect(isFor()).toEqual(["Theo Marlowe"]);
    fireEvent.click(field("Theo Marlowe"));
    await press("Add");
    expect([screen.queryAllByRole("checkbox", { checked: true }), state.calls]).toEqual([[], []]);
    fireEvent.click(field("Theo Marlowe"));
    await press("Add");
    expect(state.calls).toEqual([["calendar:add", { calendarId: "par", event: { title: "Dana is away", when: expect.anything(), memberIds: ["theo"] } }]]);
  });

  it("asks for the Event as it was typed, and tells the Calendar of no Visit", async () => {
    show();
    await press(/^Put on the Calendar/);
    type("What", "Dana is away");
    type("Calendar", "fam");
    fireEvent.click(field("The whole Family"));
    await press("Add");
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const [start, end] = [9.5, 10.5].map((hour) => ({ day: today + 17, minutes: hour * 60 }));
    // The whole of what goes to the backend.
    expect(state.calls).toEqual([["calendar:add", { calendarId: "fam", event: { title: "Dana is away", when: { start, end, timeZone: zone }, memberIds: [] } }]]);
  });

  it("leaves nothing of the Visit in the address, the title, the history, the storage or the log", async () => {
    const written = [vi.spyOn(Storage.prototype, "setItem"), vi.spyOn(history, "pushState"), vi.spyOn(history, "replaceState")];
    const router = show();
    await press(/^Put on the Calendar/);
    expect([here(router), router.state.location.state]).toEqual(["/calendar/new", { isFilled: true }]);
    const kept = leftBehind(document.title, router.state.location, { ...localStorage }, { ...sessionStorage }, written.map((spy) => spy.mock.calls), logged.mock.calls);
    expect(kept).not.toMatch(new RegExp(`v1|visit|health|knee|chen|doctor|01-12|9:30|${day(1, 12, 9, 30, 2027)}`, "i"));
  });

  it("names everyone who will see the Event, by the calendar that is picked", async () => {
    show();
    await press(/^Put on the Calendar/);
    type("Calendar", "fam");
    expect(field("Calendar")).toHaveAccessibleDescription(`Seen by Dana, Alex, Theo, Wren${GOOGLE}`);
    type("Calendar", "par");
    expect(field("Calendar")).toHaveAccessibleDescription(`Seen by Dana, Alex${GOOGLE}`);
    type("Calendar", "two");
    expect(field("Calendar")).toHaveAccessibleDescription(`Seen by Dana, Theo${GOOGLE}`);
  });

  const COPY = "Only the day and the time are from the Visit. Everyone who sees the calendar can read what you write here, maybe on a locked phone too. The Event is a copy: it stays as it is when the Visit is changed or deleted.";
  it("says that it is a copy, for as long as that form is open, and of no other Event", async () => {
    const router = show();
    await press(/^Put on the Calendar/);
    expect(screen.getByText(COPY)).toBeInTheDocument();
    expect(screen.queryByLabelText("Repeats")).toBeNull();
    type("What", "Dana is away");
    await act(async () => void router.navigate("/calendar/new?day=2027-01-20"));
    expect([screen.queryByText(COPY) !== null, field("Starts").value]).toEqual([true, "2027-01-12T09:30"]);
    await press("Cancel");
    await act(async () => void router.navigate("/calendar/new?day=2027-01-21"));
    expect([screen.queryByText(COPY), field("Starts").value]).toEqual([null, "2027-01-21T09:00"]);
    // Any other new Event starts as before: on the first calendar, for the whole Family.
    // Only such a one can repeat: a Visit is one appointment.
    expect(field("Calendar")).toHaveAccessibleDescription("Seen by everyone");
    expect(screen.queryByLabelText("Repeats")).not.toBeNull();
    expect([screen.queryByLabelText("The whole Family"), screen.queryByText("Nobody picked: it is for the whole Family.") !== null]).toEqual([null, true]);
  });

  it("is forgotten when nothing was typed: the next new Event starts on its own day", async () => {
    const router = show();
    await press(/^Put on the Calendar/);
    await act(async () => void router.navigate("/chores"));
    await act(async () => void router.navigate("/calendar/new?day=2027-01-21"));
    expect([screen.queryByText(COPY), field("Starts").value]).toEqual([null, "2027-01-21T09:00"]);
  });

  it("is gone with a reload, which leaves an empty form of today", () => {
    show({ pathname: "/calendar/new", state: { isFilled: true } });
    expect([typed()[0], typed()[1].slice(0, 10), screen.queryByText(COPY)]).toEqual(["", "2026-12-26", null]);
  });

  it("goes back to the Visits of the same Member with Cancel", async () => {
    const router = show(theirs);
    await press(/^Put on the Calendar/);
    await press("Cancel");
    expect([here(router), router.state.location.state]).toEqual(["/health/visits", { whose: "theo" }]);
    expect(rows("Coming up for Theo")).toHaveLength(1);
  });

  it("does not take the place of an Event that is being written, and says so", async () => {
    const router = show({ pathname: "/calendar/new", state: null });
    type("What", "Picnic");
    const starts = field("Starts").value;
    await act(async () => void router.navigate("/health/visits"));
    await press(/^Put on the Calendar/);
    expect([field("What").value, field("Starts").value]).toEqual(["Picnic", starts]);
    expect(screen.getByText("You wrote this and did not add it yet. Its day and time are as you left them.")).toBeInTheDocument();
    expect(screen.queryByText(COPY)).toBeNull();
  });

  it("is for the Owner, and for a Parent beside a Child's", async () => {
    show(theirs);
    await press(/^Put on the Calendar/);
    expect(typed().slice(0, 3)).toEqual(["", "2026-12-26T15:00", "2026-12-26T16:00"]);
    expect(screen.queryAllByRole("checkbox", { checked: true })).toEqual([]);
  });

  it("starts for a Child as their own, and asks a Parent once it is for others too, with no word of a Visit", async () => {
    state.answers["calendar:addTo"] = [calendar("fam", "Family", "everyone", { waits: "forOthers" })];
    show("/health/visits", theo);
    await press(/^Put on the Calendar/);
    expect([isFor(), field("Calendar").value]).toEqual([["Theo Marlowe"], ""]);
    type("Calendar", "fam");
    // For them alone, and seen by everyone who is named above.
    expect(screen.getByText("This is for you alone, so no Parent has to say yes.")).toBeInTheDocument();
    expect(button("Add")).toBeInTheDocument();
    // Nobody picked is not the whole Family here, and asks for nothing.
    fireEvent.click(field("Theo Marlowe"));
    expect([screen.queryByText(/has to say yes/), button("Add") !== null]).toEqual([null, true]);
    fireEvent.click(field("Theo Marlowe"));
    fireEvent.click(field("The whole Family"));
    expect(isFor()).toEqual(["The whole Family"]);
    expect([button("Ask a Parent") !== null, screen.queryByText("A Parent has to say yes to this first.") !== null]).toEqual([true, true]);
    fireEvent.click(field("Theo Marlowe"));
    type("What", "Theo is away");
    fireEvent.click(field("Dana Marlowe"));
    await press("Ask a Parent");
    expect(state.calls).toEqual([["calendar:add", { calendarId: "fam", ask: true, event: { title: "Theo is away", when: expect.anything(), memberIds: ["theo", "dana"] } }]]);
    expect(JSON.stringify(state.calls)).not.toMatch(/visit|health|dentist|alvarez|t1/i);
  });

  it("is offered for one that is coming up, and not once it is over", () => {
    show();
    expect(screen.getAllByRole("button", { name: /^Put on the Calendar/ })).toHaveLength(1);
    cleanup();
    vi.setSystemTime(day(1, 12, 10, 29, 2027));
    show();
    expect(put()).toBeInTheDocument();
    cleanup();
    vi.setSystemTime(day(1, 12, 10, 30, 2027));
    show();
    expect(put()).toBeNull();
  });

  it("is not offered without a calendar to add to, nor while that is not known, and the Visits stand", () => {
    for (const addTo of [[], "loading", new Error("Server Error"), new ConvexError("No Access to Calendar")]) {
      state.answers["calendar:addTo"] = addTo;
      show();
      expect([put(), rows("Coming up").length, screen.queryByText(/Too far ahead/)]).toEqual([null, 1, null]);
      cleanup();
    }
  });

  it("is offered while one calendar shows its day, and says so when none does", () => {
    const [at, before] = [today + 17, { readTo: today + 16 }];
    state.answers["calendar:addTo"] = [calendar("fam", "Family", "everyone", before), calendar("par", "Parents", "parents", { readTo: at })];
    show();
    expect([put() !== null, screen.queryByText(/Too far ahead/)]).toEqual([true, null]);
    cleanup();
    state.answers["calendar:addTo"] = [calendar("fam", "Family", "everyone", before)];
    show();
    expect([put(), screen.queryByText("Too far ahead for the Calendar") !== null]).toEqual([null, true]);
  });

  it("is nowhere beside what waits for a Parent, on the Health page, or beside what somebody shares", () => {
    state.visits.theo = [];
    state.asked.theo = [{ proposalId: "p1", ask: "add", then: { kind: "doctor", with: "Dr. Chen", at: day(1, 5, 8, 0, 2027) } }];
    show(theirs);
    expect([heading("Theo asked to add") !== null, put()]).toEqual([true, null]);
    cleanup();
    show("/health");
    expect([heading("Visits") !== null, put()]).toEqual([true, null]);
    const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*"], { query: "?raw", import: "default", eager: true });
    const users = (what: RegExp) => Object.keys(sources).filter((file) => what.test(sources[file])).sort();
    expect(users(/<PutOnCalendar\b/)).toEqual(["./HealthVisits.tsx"]);
    expect(users(/\bopener: FROM_VISIT\b/)).toEqual(["./PutOnCalendar.tsx"]);
    // Only these ask both Areas for something: which of them a Member has, and to take
    // back what a Child asked for in either. A new one is looked at.
    const asksHealth = users(/\bapi\s*\.\s*health/);
    expect(users(/\bapi\s*\.\s*calendar\b/).filter((file) => asksHealth.includes(file))).toEqual(["../design/areas.ts", "./TakeBackAsk.tsx"]);
  });
});

describe("Visits on the Health page", () => {
  it("show the next one and ask what came of the last, without a note", () => {
    state.visits.dana[0].note = "Ask about the knee.";
    show("/health");
    expect(rows("Visits")).toEqual([
      "Doctor, Dr. ChenTue, Jan 12, 9:30 AM · in 17 days",
      "Dentist, Dr. AlvarezSun, Dec 20, 3:30 PM · 6 days agoWhat came of it?",
    ]);
    expect(document.body.textContent).not.toMatch(/knee|Blood pressure is fine/);
    fireEvent.click(screen.getByRole("link", { name: /^What came of it\?/ }));
    expect(field("What came of it")).toHaveFocus();
    expect(field("With whom").value).toBe("Dr. Alvarez");
  });

  it("ask about the three newest at most, and not while an ask waits", () => {
    state.visits.dana = [1, 2, 3, 4].map((n) => visit(`p${n}`, "other", `Physio ${n}`, day(12, n)));
    show("/health");
    expect(rows("Visits").map((row) => row!.slice(0, 8))).toEqual(["Physio 4", "Physio 3", "Physio 2"]);
    cleanup();
    state.asked.dana = [{ proposalId: "p", ask: "delete", visitId: "p4" }];
    show("/health");
    expect(rows("Visits").map((row) => row!.slice(0, 8))).toEqual(["Physio 3", "Physio 2", "Physio 1"]);
  });

  it("are not there when nothing is coming and nothing asks", () => {
    state.visits.dana = [state.visits.dana[2]];
    show("/health");
    expect(heading("History")).toBeInTheDocument();
    expect(heading("Visits")).toBeNull();
  });

  it("fail alone", () => {
    state.answers = { "health:visitsSince": new Error("Server Error") };
    show("/health");
    expect(screen.getByRole("alert")).toHaveTextContent("The Visits could not load.");
    expect(heading("History")).toBeInTheDocument();
  });

  it("are nowhere else", () => {
    show("/");
    expect(document.body.textContent).not.toMatch(/Visit|Chen|Alvarez/);
  });
});

// The last test here: from then on this page stays signed out.
it("a note that is not saved is gone, without a question, once someone signs out in another tab", async () => {
  show();
  fireEvent.click(button(/^Edit Doctor, Dr\. Chen/));
  type("What came of it", "Ask about the knee.");
  let asks = false;
  state.loadAnew.mockImplementation(() => (asks = !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))));
  rememberSignOut();
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key: SIGNED_OUT_KEY })));
  await waitFor(() => expect(state.loadAnew).toHaveBeenCalled());
  expect(asks).toBe(false);
  expect(document.body.innerHTML).not.toContain("knee");
});
