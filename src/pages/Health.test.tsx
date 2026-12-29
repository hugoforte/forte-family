import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { toLocalInput } from "../lib/time";
import { leftBehind } from "../test/leftBehind";

// Each answer: undefined while it loads, an Error when it fails.
const state = vi.hoisted(() => ({
  people: undefined as unknown,
  latest: {} as Record<string, unknown>,
  recent: {} as Record<string, unknown>,
  history: {} as Record<string, unknown>,
  loaded: 20,
  calls: [] as [string, unknown][],
  result: { status: "applied" } as unknown,
  failure: null as Error | null,
  // A change waits for this, when a test sets it.
  answer: null as Promise<void> | null,
  connection: { isWebSocketConnected: true, connectionRetries: 0 },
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
const answer = (value: unknown) => {
  useLive();
  if (value instanceof Error) throw value;
  return value;
};
const refresh = () => act(() => listeners.forEach((again) => again()));
vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: { memberId?: string }) => {
    const name = getFunctionName(query);
    if (name === "health:latest") return answer(state.latest[args.memberId!]);
    // HealthVisits.test.tsx has the Visits on this page.
    if (name === "health:visitsSince") return { visits: [], more: false };
    if (name === "health:visitsAsked") return [];
    // HealthSharing.test.tsx has what is shared.
    if (name === "health:sharedWithMe") return [];
    if (name === "health:doses") return { scheduled: [], asNeeded: [], mayMark: true };
    throw new Error(`Unexpected query ${name}`);
  },
  // It hands an Error over rather than throwing it.
  useQueries: ({ recent, answer }: { recent?: { args: { memberId: string } }; answer?: { query: Parameters<typeof getFunctionName>[0] } }) => {
    useLive();
    if (recent) return { recent: state.recent[recent.args.memberId] };
    if (getFunctionName(answer!.query) === "health:people") return { answer: state.people };
    throw new Error(`Unexpected query ${getFunctionName(answer!.query)}`);
  },
  usePaginatedQuery: (_: unknown, args: { memberId: string }) => {
    const all = answer(state.history[args.memberId]) as unknown[] | undefined;
    if (!all) return { results: [], status: "LoadingFirstPage", loadMore: () => {} };
    return { results: all.slice(0, state.loaded), status: all.length > state.loaded ? "CanLoadMore" : "Exhausted", loadMore: (n: number) => (state.loaded += n) };
  },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    state.calls.push([getFunctionName(mutation), args]);
    await state.answer;
    if (state.failure) throw state.failure;
    return state.result;
  },
  useConvexConnectionState: () => state.connection,
}));

import { Health } from "./Health";
import { HealthAdd } from "./HealthAdd";
import { OpenMedicationProvider } from "./openMedication";
import { OpenVisitProvider } from "./openVisit";

const NOW = new Date(2026, 11, 25, 20, 0).getTime();
const H = 60 * 60_000;
const dana = { _id: "dana" as Id<"members">, name: "Dana Marlowe", role: "parent" } as Doc<"members">;
const theo = { _id: "theo" as Id<"members">, name: "Theo Marlowe", role: "child" } as Doc<"members">;
const FAMILY = [
  { _id: "dana", name: "Dana Marlowe", isMe: true },
  { _id: "theo", name: "Theo Marlowe", isMe: false },
  { _id: "wren", name: "Wren Marlowe", isMe: false },
];
const obs = (id: string, kind: string, value: number, over: object = {}) => ({ _id: id, kind, at: NOW - 2 * H, value, version: 1, ...over });
const weight = obs("w1", "weight", 61.2);
const pressure = obs("bp1", "bloodPressure", 118, { second: 76, at: NOW - 26 * H });

function show(viewer: Doc<"members">, at: string | { pathname: string; state: unknown } = "/health") {
  const router = createMemoryRouter(
    [
      { path: "/health", element: <Health viewer={viewer} /> },
      { path: "/health/add", element: <HealthAdd viewer={viewer} /> },
      { path: "/health/trends", element: null },
      { path: "/health/summary", element: null },
      { path: "/chores", element: null },
    ],
    { initialEntries: [at] },
  );
  render(
    <OpenVisitProvider>
      <OpenMedicationProvider>
        <RouterProvider router={router} />
      </OpenMedicationProvider>
    </OpenVisitProvider>,
  );
  return router;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const history = () => screen.getByRole("list", { name: "History" });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

let logged: ReturnType<typeof vi.spyOn>;
let confirmed: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  confirmed = vi.spyOn(window, "confirm").mockReturnValue(true);
  Object.assign(state, {
    people: FAMILY,
    latest: { dana: [weight, pressure], theo: [obs("t1", "sleep", 450)], wren: [] },
    recent: { dana: [], theo: [], wren: [] },
    history: { dana: [weight, pressure], theo: [obs("t1", "sleep", 450)], wren: [] },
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
});

describe("Health", () => {
  it("shows the latest of each kind, how old it is, and all of them below", () => {
    show(dana);
    const cards = within(screen.getByRole("list", { name: "Latest" })).getAllByRole("listitem");
    expect(cards.map((card) => card.textContent)).toEqual(["Weight›61.2 kg2 h ago", "Blood pressure›118/76 mmHgyesterday"]);
    expect(within(history()).getAllByRole("listitem")).toHaveLength(2);
    expect(within(history()).getByText("Blood pressure 118/76 mmHg")).toBeInTheDocument();
  });

  it("shows a Parent their own first, and each Child's behind a button", () => {
    show(dana);
    const chips = within(screen.getByRole("group", { name: "Whose Health" })).getAllByRole("button");
    expect(chips.map((chip) => [chip.textContent, chip.getAttribute("aria-pressed")])).toEqual([["Mine", "true"], ["Theo", "false"], ["Wren", "false"]]);
    fireEvent.click(button("Theo"));
    expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Latest for Theo" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "History for Theo" })).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Latest for Theo" })).getByText(/^7/)).toBeInTheDocument();
    expect(screen.queryByText(/61\.2/)).toBeNull();
  });

  it("tells two Members with one first name apart", () => {
    state.people = [...FAMILY, { _id: "theo2", name: "Theo Junior", isMe: false }];
    show(dana);
    expect(button("Theo Marlowe")).toBeInTheDocument();
    expect(button("Theo Junior")).toBeInTheDocument();
  });

  it("shows a Child their own, with nobody to pick", () => {
    state.people = [{ ...FAMILY[1], isMe: true }];
    show(theo);
    expect(screen.queryByRole("group", { name: "Whose Health" })).toBeNull();
    expect(screen.getByRole("list", { name: "Latest" })).toHaveTextContent("Sleep›7 h 30 min2 h ago");
  });

  it.each([
    ["a Parent of their own", dana, null, "Only you see your Health, unless you share a part of it. The other Parent does not, nor does a Child or an Agent."],
    ["a Parent of a Child's", dana, "Wren", "Wren and the Parents see Wren's Health. No other Child does, unless Wren shares a part of it, and no Agent."],
    ["a Child", theo, null, "You and your Parents see your Health. No other Child does, unless you share a part of it, and no Agent."],
  ])("tells %s who sees it, and that whoever runs the app can read everything", (_, viewer, pick, who) => {
    if (viewer === theo) state.people = [{ ...FAMILY[1], isMe: true }];
    show(viewer);
    if (pick) fireEvent.click(button(pick));
    expect(screen.getByText(who)).toBeInTheDocument();
    expect(screen.getByText(/Whoever runs this app for the Family can read everything in it, these records too\./)).toBeInTheDocument();
  });

  it("says so when there is nothing yet", () => {
    state.latest = { dana: [] };
    state.history = { dana: [] };
    show(dana);
    expect(screen.getByText("Nothing added yet.")).toBeInTheDocument();
    expect(screen.getByText("What you add is listed here, to look at again, change or delete.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add an Observation" })).toHaveAttribute("href", "/health/add");
  });

  it("leads to the summary of the Member that it shows", () => {
    const router = show(dana);
    fireEvent.click(button("Theo"));
    fireEvent.click(screen.getByRole("link", { name: "Doctor's summary" }));
    expect(router.state.location).toMatchObject({ pathname: "/health/summary", search: "", state: { whose: "theo" } });
  });

  it("says that it loads, each part on its own", () => {
    state.latest = {};
    show(dana);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(history()).toBeInTheDocument();
  });

  it("keeps the rest when one part fails, and names the part", () => {
    state.latest = { dana: new Error("Server Error"), theo: [] };
    show(dana);
    expect(screen.getByRole("alert")).toHaveTextContent("The latest values could not load.");
    expect(within(history()).getByText("Weight 61.2 kg")).toBeInTheDocument();
    // The next Member's part starts afresh.
    fireEvent.click(button("Theo"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["Off when the page opens", () => (state.people = [])],
    ["refused by the backend", () => (state.people = new ConvexError("No Access to Health"))],
  ])("says that there is no Access: %s", (_, refuse) => {
    refuse();
    show(theo);
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Health");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("says when what it shows may be out of date, but not while it first connects", () => {
    state.connection = { isWebSocketConnected: false, connectionRetries: 0 };
    show(dana);
    expect(screen.queryByText(/No connection/)).toBeNull();
    state.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    refresh();
    expect(screen.getByText("No connection. What you see here may be out of date.")).toBeInTheDocument();
  });

  it("shows older ones when asked", () => {
    state.history = { dana: Array.from({ length: 25 }, (_, i) => obs(`w${i}`, "weight", 60 + i / 10)) };
    show(dana);
    expect(within(history()).getAllByRole("listitem")).toHaveLength(20);
    fireEvent.click(button("Show older Observations"));
    refresh();
    expect(within(history()).getAllByRole("listitem")).toHaveLength(25);
    expect(screen.queryByRole("button", { name: "Show older Observations" })).toBeNull();
  });

  it("shows pounds and inches to a Member who picked them, and lets them pick", async () => {
    state.latest = { dana: [weight, obs("h1", "height", 170)] };
    show({ ...dana, weightUnit: "lb" });
    expect(screen.getByRole("list", { name: "Latest" })).toHaveTextContent("134.92 lb");
    expect(screen.getByRole("list", { name: "Latest" })).toHaveTextContent("66.93 in");
    fireEvent.change(screen.getByLabelText("Units"), { target: { value: "kg" } });
    await waitFor(() => expect(state.calls).toEqual([["workouts:setWeightUnit", { unit: "kg" }]]));
  });

  it("shows a kind that this version of the app does not know, without a way to change it", () => {
    state.history = { dana: [obs("x1", "glucose", 5)] };
    show(dana);
    expect(within(history()).getByText("Observation 5")).toBeInTheDocument();
    expect(within(history()).queryByRole("button")).toBeNull();
  });
});

// 40 days at 60, or as many as `drift` says at 75 instead, the last today.
const pulse = (drift: number) => [
  {
    kind: "pulse",
    points: Array.from({ length: 40 }, (_, i) => ({ _id: `p${i}`, at: new Date(2026, 11, 25 - i, 8).getTime(), value: i < drift ? 75 : 60 })).reverse(),
  },
];

describe("the last weeks at a glance", () => {
  const cards = () => screen.getByRole("list", { name: /^Latest/ });

  it("draws the shape of a trend from two days on, and leads to it", () => {
    state.latest = { dana: [weight, obs("p0", "pulse", 60)] };
    state.recent = { dana: pulse(0) };
    const router = show(dana);
    const [ofWeight, ofPulse] = within(cards()).getAllByRole("link");
    expect(ofWeight.querySelector("svg")).toBeNull();
    expect(ofPulse.querySelector("svg")).not.toBeNull();
    fireEvent.click(ofPulse);
    expect(router.state.location).toMatchObject({ pathname: "/health/trends", search: "", state: { whose: "dana", kind: "pulse" } });
  });

  it("shows no Alert, nor a word about them, when nothing drifted", () => {
    state.recent = { dana: pulse(2) };
    show(dana);
    expect(screen.queryByText(/Alert/)).toBeNull();
  });

  it("says what drifted and over which days, and that it is not medical advice", () => {
    state.recent = { dana: pulse(3) };
    const router = show(dana);
    const alerts = screen.getByRole("list", { name: "Alerts" });
    expect(alerts).toHaveTextContent("Pulse above your BaselineIt was above your usual 60 bpm on 3 days in a row, Dec 23 to Dec 25.");
    expect(screen.getByText(/It does not know why they differ, and it is not medical advice\.$/)).toBeInTheDocument();
    fireEvent.click(within(alerts).getByRole("link", { name: "See the trend of Pulse" }));
    expect(router.state.location).toMatchObject({ pathname: "/health/trends", state: { whose: "dana", kind: "pulse" } });
  });

  it("names the Child to a Parent, and speaks to a Child themselves", () => {
    state.recent = { dana: [], theo: pulse(3) };
    show(dana);
    expect(screen.queryByText(/Alert/)).toBeNull();
    fireEvent.click(button("Theo"));
    expect(screen.getByRole("list", { name: "Alerts for Theo" })).toHaveTextContent("Pulse above Theo's BaselineIt was above Theo's usual 60 bpm");
    cleanup();
    state.people = [{ ...FAMILY[1], isMe: true }];
    show(theo);
    expect(screen.getByRole("list", { name: "Alerts" })).toHaveTextContent("Your Pulse is higher than usual for you");
    expect(screen.getByRole("list", { name: "Alerts" })).toHaveTextContent("Your Parents see this too.");
  });

  it.each(["weight", "bodyFat"])("never tells a Child, or a Parent of them, that their %s drifted", (kind) => {
    const drifted = pulse(3).map((o) => ({ ...o, kind }));
    state.recent = { dana: drifted, theo: drifted };
    show(dana);
    // The same values do drift for a grown-up.
    expect(screen.getByRole("list", { name: "Alerts" })).toBeInTheDocument();
    fireEvent.click(button("Theo"));
    expect(screen.queryByText(/Alert|Baseline|usual/)).toBeNull();
    cleanup();
    state.people = [{ ...FAMILY[1], isMe: true }];
    show(theo);
    expect(screen.queryByText(/Alert|Baseline|usual/)).toBeNull();
  });

  it("keeps the rest when the Alerts fail, and says so, for a silent one would read as none", () => {
    state.recent = { dana: new Error("Server Error") };
    show(dana);
    expect(screen.getByRole("alert")).toHaveTextContent("The Alerts could not load.");
    expect(cards()).toHaveTextContent("61.2 kg");
    expect(history()).toBeInTheDocument();
  });

  // The app's own way back hands on whose Health it was. A phone's has only
  // what the browser kept, and a Parent would take their own for the Child's.
  it("is of the same Member after the browser's way back from a trend", async () => {
    const router = show(dana);
    fireEvent.click(button("Theo"));
    fireEvent.click(within(cards()).getByRole("link"));
    expect(router.state.location.pathname).toBe("/health/trends");
    await act(() => router.navigate(-1));
    expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
    expect(cards()).toHaveTextContent("7 h 30 min");
    // An id and nothing else.
    expect(router.state.location).toMatchObject({ pathname: "/health", search: "", state: { whose: "theo" } });
    expect(Object.keys(router.state.location.state as object)).toEqual(["whose"]);
  });

  // The page reads the time each minute, also while someone types on it.
  it("works them out again for a new day, and not each minute", () => {
    state.recent = { dana: pulse(3) };
    show(dana);
    const worked = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    const comesBackAt = (at: number) => {
      vi.setSystemTime(at);
      fireEvent(document, new Event("visibilitychange"));
    };
    comesBackAt(NOW + 60_000);
    expect(worked).not.toHaveBeenCalled();
    expect(screen.getByRole("list", { name: "Alerts" })).toBeInTheDocument();
    comesBackAt(NOW + 2 * 24 * H);
    expect(worked).toHaveBeenCalled();
    expect(screen.queryByRole("list", { name: "Alerts" })).toBeNull();
  });

  it("says nothing of Alerts to someone who is refused them", () => {
    state.recent = { dana: new ConvexError("No Access to Health") };
    show(dana);
    expect(screen.queryByText(/Alert/)).toBeNull();
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("changing an Observation", () => {
  const edit = () => fireEvent.click(button(/^Edit Weight/));
  const form = () => screen.getByRole("form", { name: "Edit Weight" });

  it("saves what was typed with the version it was opened with, and gives the focus back", async () => {
    show(dana);
    edit();
    expect(screen.getByRole("heading", { name: "Weight" })).toHaveFocus();
    expect(screen.getByLabelText("Weight in kg")).toHaveValue("61.2");
    type("Weight in kg", "60,8");
    fireEvent.click(button("Save"));
    expect(await screen.findByText("Weight saved.")).toBeInTheDocument();
    expect(state.calls).toEqual([["health:editObservation", { observationId: "w1", version: 1, at: weight.at, value: 60.8 }]]);
    expect(button(/^Edit Weight/)).toHaveFocus();
  });

  it("keeps what was typed when the save is refused", async () => {
    state.failure = new ConvexError("Weight is a number from 0.2 to 700 kg");
    show(dana);
    edit();
    type("Weight in kg", "62");
    fireEvent.click(button("Save"));
    expect(await within(form()).findByRole("alert")).toHaveTextContent("Weight is a number from 0.2 to 700 kg");
    expect(screen.getByLabelText("Weight in kg")).toHaveValue("62");
  });

  it("says when the record was changed elsewhere, shows it as it is now, and overwrites nothing", () => {
    show(dana);
    edit();
    type("Weight in kg", "62");
    state.history = { dana: [{ ...weight, value: 59.5, version: 2 }] };
    refresh();
    expect(within(form()).getByRole("alert")).toHaveTextContent("This Observation was changed while you were editing it.");
    expect(within(form()).getByText("Weight 59.5 kg")).toBeInTheDocument();
    // Saved all the same, it goes with the version it opened with, which the
    // backend refuses.
    fireEvent.click(button("Save"));
    expect(state.calls).toMatchObject([["health:editObservation", { version: 1, value: 62 }]]);
  });

  it("starts a form again from the record as it is now", () => {
    show(dana);
    edit();
    type("Weight in kg", "62");
    state.history = { dana: [{ ...weight, value: 59.5, version: 2 }] };
    refresh();
    fireEvent.click(button("Load the current version"));
    expect(screen.getByLabelText("Weight in kg")).toHaveValue("59.5");
    expect(screen.getByText("This is the current version. Make your changes again, then save.")).toHaveFocus();
  });

  it("says when the record went while its form was open", () => {
    show(dana);
    edit();
    state.history = { dana: [pressure] };
    refresh();
    expect(screen.getByText("The Observation Weight left the list while you were editing it. Your changes are not saved.")).toHaveFocus();
  });

  it("says nothing of a form that closed because another Member's was picked", () => {
    show(dana);
    edit();
    fireEvent.click(button("Theo"));
    expect(screen.queryByText(/not saved/)).toBeNull();
  });

  it("says that a save waits for a connection", async () => {
    state.answer = new Promise(() => {});
    state.connection = { isWebSocketConnected: false, connectionRetries: 1 };
    show(dana);
    edit();
    fireEvent.click(button("Save"));
    expect(await within(form()).findByText("No connection. This is saved as soon as there is one: keep this page open.")).toBeInTheDocument();
    expect(button("Saving…")).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button("Saving…"));
    expect(state.calls).toHaveLength(1);
  });

  it("deletes at once for a Parent, after asking, and says so", async () => {
    show(dana);
    edit();
    confirmed.mockReturnValueOnce(false);
    fireEvent.click(button("Delete"));
    expect(state.calls).toEqual([]);
    expect(form()).toBeInTheDocument();
    fireEvent.click(button("Delete"));
    expect(confirmed).toHaveBeenLastCalledWith("Delete this Weight?");
    expect(state.calls).toEqual([["health:removeObservation", { observationId: "w1", version: 1 }]]);
    state.history = { dana: [pressure] };
    refresh();
    expect(await screen.findByText("Weight deleted.")).toBeInTheDocument();
    expect(screen.queryByText(/while you were editing/)).toBeNull();
  });

  it("says what came of a delete where the row was, with the focus there, also when it was the last one", async () => {
    const older = obs("w0", "weight", 60.4, { at: NOW - 50 * H });
    const words = () => screen.getAllByRole("list", { name: "History" }).flatMap((list) => within(list).getAllByRole("listitem")).map((row) => row.textContent!.replace(/(Wed|Thu|Fri),.*/, ""));
    const deleteOne = async (name: RegExp, left: unknown[]) => {
      fireEvent.click(button(name));
      fireEvent.click(button("Delete"));
      state.history = { dana: left };
      refresh();
      await act(async () => {});
      expect(screen.getAllByRole("status").filter((one) => one.textContent !== "")).toEqual([document.activeElement]);
    };
    state.history = { dana: [weight, pressure, older] };
    show(dana, { pathname: "/health", state: { message: "Sleep added." } });
    expect(screen.getByText("Sleep added.")).toBeInTheDocument();
    await deleteOne(/^Edit Blood pressure/, [weight, older]);
    expect(words()).toEqual(["Weight 61.2 kg", "Blood pressure deleted.", "Weight 60.4 kg"]);
    await deleteOne(/^Edit Weight, .*23/, [weight]);
    expect(words()).toEqual(["Weight 61.2 kg", "Weight deleted."]);
    await deleteOne(/^Edit Weight/, []);
    expect(words()).toEqual(["Weight deleted."]);
    expect(screen.getByText(/What you add is listed here/)).toBeInTheDocument();
    fireEvent.click(button("Theo"));
    fireEvent.click(button("Mine"));
    expect(screen.queryByText("Weight deleted.")).toBeNull();
  });

  it("says on the row when a delete is refused", async () => {
    state.failure = new ConvexError("This was changed since. Look at it again first.");
    show(dana);
    edit();
    fireEvent.click(button("Delete"));
    expect(await within(history()).findByRole("alert")).toHaveTextContent("This was changed since.");
    expect(within(history()).getByText("Weight 61.2 kg")).toBeInTheDocument();
  });

  // What comes of a change is said on this Member's own part of the page.
  for (const [what, start] of [
    ["delete", () => fireEvent.click(button("Delete"))],
    ["save", () => (type("Weight in kg", "62"), fireEvent.click(button("Save")))],
  ] as const) {
    for (const [end, failure] of [
      ["is done", null],
      ["is refused", new ConvexError("This was changed since. Look at it again first.")],
    ] as const) {
      it(`stays with the Member until a ${what} ${end}`, async () => {
        let go = () => {};
        state.answer = new Promise((resolve) => (go = resolve));
        state.failure = failure;
        show(dana);
        edit();
        start();
        expect(button("Mine")).toBeDisabled();
        expect(button("Theo")).toBeDisabled();
        await act(async () => go());
        if (failure) expect(screen.getByRole("alert")).toHaveTextContent("This was changed since.");
        else expect(screen.getByText(`Weight ${what}d.`)).toBeInTheDocument();
        fireEvent.click(button("Theo"));
        expect(screen.getByRole("heading", { name: "Latest for Theo" })).toBeInTheDocument();
      });
    }
  }

  it("tells a Child that a delete waits for a Parent, before and after", async () => {
    state.people = [{ ...FAMILY[1], isMe: true }];
    state.result = { status: "proposed", proposalId: "p1" };
    state.history = { theo: [weight] };
    show(theo);
    edit();
    expect(screen.getByText("A Parent looks at it first. It stays here until a Parent says yes.")).toBeInTheDocument();
    fireEvent.click(button("Ask a Parent to delete it"));
    expect(confirmed).toHaveBeenCalledWith("Ask a Parent to delete this Weight?");
    expect(await screen.findByText("You asked a Parent to delete the Weight. It stays here until a Parent says yes.")).toBeInTheDocument();
    expect(within(history()).getByText("Weight 61.2 kg")).toBeInTheDocument();
  });
});

describe("adding an Observation", () => {
  const add = (viewer = dana, carried: unknown = null) => show(viewer, { pathname: "/health/add", state: carried });

  it("is for whom the Health page showed, and comes back to them with what was done", async () => {
    show(dana);
    fireEvent.click(button("Theo"));
    fireEvent.click(screen.getByRole("link", { name: "Add an Observation" }));
    expect(screen.getByLabelText("Whose")).toHaveValue("theo");
    expect(screen.getByText("Theo and the Parents see Theo's Health. No other Child does, unless Theo shares a part of it, and no Agent.")).toBeInTheDocument();
    type("Weight in kg", "41.5");
    fireEvent.click(button("Add"));
    expect(await screen.findByText("Weight added for Theo.")).toBeInTheDocument();
    expect(state.calls).toEqual([["health:addObservation", { memberId: "theo", kind: "weight", at: NOW, value: 41.5 }]]);
    expect(button("Theo")).toHaveAttribute("aria-pressed", "true");
  });

  it("asks for what each kind needs, and forgets the number typed for another", async () => {
    add();
    type("Weight in kg", "61");
    fireEvent.change(screen.getByLabelText("What"), { target: { value: "bloodPressure" } });
    expect(screen.getByLabelText("Upper (systolic)")).toHaveValue("");
    type("Upper (systolic)", "118");
    type("Lower (diastolic)", "76");
    type("When", toLocalInput(NOW - H));
    fireEvent.click(button("Add"));
    await waitFor(() => expect(state.calls).toEqual([["health:addObservation", { memberId: "dana", kind: "bloodPressure", at: NOW - H, value: 118, second: 76 }]]));
  });

  it("stores kilograms for a Member who types pounds", async () => {
    add({ ...dana, weightUnit: "lb" } as Doc<"members">);
    type("Weight in lb", "150");
    fireEvent.click(button("Add"));
    await waitFor(() => expect(state.calls).toHaveLength(1));
    expect((state.calls[0][1] as { value: number }).value).toBeCloseTo(68.0389, 4);
  });

  it("says what is missing without asking the backend, and never repeats what was typed", () => {
    add();
    fireEvent.click(button("Add"));
    expect(screen.getByRole("alert")).toHaveTextContent("Type the weight first");
    type("Weight in kg", "98765");
    fireEvent.click(button("Add"));
    expect(screen.getByRole("alert").textContent).not.toContain("98765");
    expect(state.calls).toEqual([]);
  });

  it("says that a Child who may only suggest sent it to a Parent", async () => {
    state.people = [{ ...FAMILY[1], isMe: true }];
    state.result = { status: "proposed", proposalId: "p1" };
    add(theo);
    expect(screen.queryByLabelText("Whose")).toBeNull();
    type("Weight in kg", "41.5");
    fireEvent.click(button("Add"));
    expect(await screen.findByText("Sent to a Parent as a Proposal.")).toBeInTheDocument();
  });

  it("leaves a Member where they went while it was saving", async () => {
    let go = () => {};
    state.answer = new Promise((resolve) => (go = resolve));
    const router = add();
    type("Weight in kg", "61");
    fireEvent.click(button("Add"));
    await act(async () => router.navigate("/chores"));
    await act(async () => go());
    expect(state.calls).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/chores");
  });

  it("never moves what is typed to another Member when a Parent loses sight of the one picked", () => {
    add(dana, { whose: "theo" });
    type("Weight in kg", "41.5");
    state.people = [FAMILY[0]];
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("You no longer have Access to this Health");
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });
});

// A tablet that two Members share. The browser keeps the address, the title
// and what a page hands to the next one, also after a sign-out.
it("leaves no value where the browser keeps one", async () => {
  const title = document.title;
  const kept: string[] = [];
  const router = show(dana, "/health/add");
  router.subscribe(({ location }) => kept.push(leftBehind(location)));
  type("Weight in kg", "87.654");
  fireEvent.click(button("Add"));
  await screen.findByText("Weight added.");
  await waitFor(() => expect(router.state.location.state).toEqual({ whose: "dana" }));
  expect(kept.length).toBeGreaterThan(0);
  expect(kept.join()).not.toMatch(/87[.,]?654/);
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.title])).not.toMatch(/87[.,]?654|61\.2/);
  expect(document.title).toBe(title);
  fireEvent.click(button(/^Edit Weight/));
  for (const field of screen.getAllByRole("textbox")) expect(field).toHaveAttribute("autocomplete", "off");
  expect(logged).not.toHaveBeenCalled();
});
