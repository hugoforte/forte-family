import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";

type Point = { _id: string; at: number; value: number; second?: number };

// Each answer: undefined while it loads, an Error when it fails. What a query
// gives is worked out from `points`, as the backend does.
const state = vi.hoisted(() => ({
  people: undefined as unknown,
  points: {} as Record<string, Record<string, Point[]>>,
  every: undefined as number | undefined,
  trend: undefined as Error | "loading" | undefined,
  recent: undefined as Error | "loading" | undefined,
  asked: [] as { memberId: string; kind: string; since: number }[],
}));

const listeners = vi.hoisted(() => new Set<() => void>());
const refresh = () => act(() => listeners.forEach((again) => again()));
const useLive = () => {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(again);
    return () => void listeners.delete(again);
  }, []);
};
vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: { memberId: string; kind: string; since: number }) => {
    useLive();
    const name = getFunctionName(query);
    if (name === "health:people") {
      if (state.people instanceof Error) throw state.people;
      return state.people;
    }
    const kinds = state.points[args.memberId];
    if (name === "health:latest") return kinds && Object.entries(kinds).map(([kind, points]) => ({ kind, version: 1, ...points[points.length - 1] }));
    if (name === "health:trend") {
      state.asked.push(args);
      if (state.trend instanceof Error) throw state.trend;
      if (state.trend === "loading") return undefined;
      return { points: kinds[args.kind].filter(({ at }) => at >= args.since), every: state.every };
    }
    throw new Error(`Unexpected query ${name}`);
  },
  useQueries: ({ recent: { args } }: { recent: { args: { memberId: string; since: number } } }) => {
    useLive();
    if (state.recent === "loading") return { recent: undefined };
    if (state.recent) return { recent: state.recent };
    const kinds = state.points[args.memberId] ?? {};
    return { recent: Object.entries(kinds).map(([kind, points]) => ({ kind, points: points.filter(({ at }) => at >= args.since) })) };
  },
  useConvexConnectionState: () => ({ isWebSocketConnected: true, connectionRetries: 0 }),
}));

import { HealthTrends } from "./HealthTrends";

const NOW = new Date(2026, 11, 25, 20, 0).getTime();
const dana = { _id: "dana" as Id<"members">, name: "Dana Marlowe", role: "parent" } as Doc<"members">;
const theo = { _id: "theo" as Id<"members">, name: "Theo Marlowe", role: "child" } as Doc<"members">;
const FAMILY = [
  { _id: "dana", name: "Dana Marlowe", isMe: true },
  { _id: "theo", name: "Theo Marlowe", isMe: false },
  { _id: "wren", name: "Wren Marlowe", isMe: false },
];
// One at 8 in the morning of each of the last days, oldest first; `of` gives
// the value of so many days ago.
const daily = (count: number, of: (ago: number) => number, second?: number): Point[] =>
  Array.from({ length: count }, (_, i) => ({ _id: `o${i}`, at: new Date(2026, 11, 25 - i, 8).getTime(), value: of(i), ...(second !== undefined && { second }) })).reverse();

function show(viewer: Doc<"members"> = dana, carried: unknown = null) {
  const router = createMemoryRouter(
    [
      { path: "/health/trends", element: <HealthTrends viewer={viewer} /> },
      { path: "/health/add", element: null },
    ],
    { initialEntries: [{ pathname: "/health/trends", state: carried }] },
  );
  render(<RouterProvider router={router} />);
  return router;
}
const button = (name: string) => screen.getByRole("button", { name });
const chart = () => screen.getByRole("img");
// The facts under the chart, as "Latest: 60 bpm, …".
const facts = () => screen.getAllByRole("term").map((term, i) => `${term.textContent}: ${screen.getAllByRole("definition")[i].textContent}`);
const observations = () => within(screen.getByRole("list", { name: "Observations" })).getAllByRole("listitem").map((li) => li.textContent!.replace(/\s/g, " "));

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(state, {
    people: FAMILY,
    points: {
      dana: { pulse: daily(40, (ago) => 60 + (ago % 5)), bloodPressure: daily(20, (ago) => 118 + (ago % 3), 76) },
      theo: { height: daily(300, (ago) => 150 - ago / 100).filter((_, i) => i % 60 === 0), weight: daily(40, () => 41) },
      wren: {},
    },
    every: undefined,
    trend: undefined,
    recent: undefined,
    asked: [],
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a trend", () => {
  it("is a chart that says itself in a sentence, its facts, and the values it is drawn from", () => {
    show();
    expect(chart()).toHaveAccessibleName("Pulse: 40 Observations from Nov 16 to Dec 25, 60 to 64 bpm. The latest is 60 bpm. The Baseline is 60 to 64 bpm.");
    expect(facts()).toEqual(["Latest: 60 bpm, 12 h ago", "Change: Down 4 bpm since Nov 16", "Lowest to highest: 60 to 64 bpm", "Baseline: 60 to 64 bpm"]);
    // Of 40 days, so it does not speak of 90.
    expect(screen.getByText(/^The Baseline is the usual range: of the days in the last 90 that have a value, about 8 in 10 are in it\. .* It is not medical advice\.$/)).toBeInTheDocument();
    expect(observations()).toHaveLength(20);
    expect(observations()[0]).toBe("Fri, Dec 25, 8:00 AM60 bpm");
    fireEvent.click(button("Show older Observations"));
    expect(observations()).toHaveLength(40);
    expect(screen.queryByRole("button", { name: "Show older Observations" })).toBeNull();
  });

  it("goes back 90 days, 30 or a year, from midnight", () => {
    show();
    expect(state.asked.at(-1)).toEqual({ memberId: "dana", kind: "pulse", since: new Date(2026, 8, 27).getTime() });
    fireEvent.click(button("30 days"));
    expect(state.asked.at(-1)!.since).toBe(new Date(2026, 10, 26).getTime());
    expect(button("30 days")).toHaveAttribute("aria-pressed", "true");
    expect(chart()).toHaveAccessibleName(/^Pulse: 30 Observations from Nov 26 to Dec 25/);
    fireEvent.click(button("A year"));
    expect(state.asked.at(-1)!.since).toBe(new Date(2025, 11, 26).getTime());
  });

  it("is of one kind at a time, a blood pressure as its two numbers", () => {
    show();
    fireEvent.click(button("Blood pressure"));
    expect(button("Blood pressure")).toHaveAttribute("aria-pressed", "true");
    expect(chart().querySelectorAll(".chart-newest")).toHaveLength(2);
    expect(chart().querySelectorAll(".chart-band")).toHaveLength(2);
    expect(facts()).toContain("Lowest to highest: Upper 118 to 120, lower 76 mmHg");
    expect(observations()[0]).toContain("118/76 mmHg");
  });

  it("shows a Child's growth over a year, with no Baseline", () => {
    show(dana, { whose: "theo", kind: "height" });
    expect(screen.getByRole("heading", { name: "Height for Theo" })).toBeInTheDocument();
    expect(button("A year")).toHaveAttribute("aria-pressed", "true");
    expect(facts()[1]).toBe("Change: Up 2.4 cm since Mar 1");
    expect(facts().join()).not.toContain("Baseline");
    // Nor does a growing Child's weight have one.
    fireEvent.click(button("Weight"));
    expect(button("90 days")).toHaveAttribute("aria-pressed", "true");
    expect(facts().join()).not.toContain("Baseline");
    expect(chart().querySelector(".chart-band")).toBeNull();
  });

  it("has the Baseline over the 90 days it is of, not over the whole year", () => {
    show();
    const band = () => ["x", "width"].map((name) => Number(chart().querySelector(".chart-band")!.getAttribute(name)));
    expect(band()).toEqual([0, 1000]);
    fireEvent.click(button("A year"));
    expect(band()).toEqual([expect.closeTo((275 / 365) * 1000, 0), expect.closeTo((90 / 365) * 1000, 0)]);
  });

  it("is in pounds and inches for a Member who reads those", () => {
    show({ ...dana, weightUnit: "lb" }, { whose: "theo", kind: "weight" });
    expect(facts()[0]).toBe("Latest: 90.39 lb, 12 h ago");
    fireEvent.click(button("Height"));
    expect(facts()[1]).toBe("Change: Up 0.94 in since Mar 1");
  });
});

describe("with little to draw, or much", () => {
  it("says that a line starts with the second", () => {
    state.points = { dana: { pulse: daily(1, () => 62) } };
    show();
    expect(chart()).toHaveAccessibleName("Pulse: one Observation, 62 bpm on Dec 25.");
    expect(screen.getByText("One Observation so far. A line starts with the second.")).toBeInTheDocument();
    expect(facts()).toEqual(["Latest: 62 bpm, 12 h ago", "Baseline: Not yet: 1 of the 14 days it needs"]);
  });

  it("has a Baseline from the 14th day on", () => {
    state.points = { dana: { pulse: daily(13, () => 62) } };
    show();
    expect(facts().at(-1)).toBe("Baseline: Not yet: 13 of the 14 days it needs");
    state.points = { dana: { pulse: daily(14, () => 62) } };
    refresh();
    expect(facts().at(-1)).toBe("Baseline: 62 bpm");
  });

  it("says when there is nothing in the time picked, and what the latest was", () => {
    state.points = { dana: { pulse: daily(60, () => 62).slice(0, 10) } };
    show();
    fireEvent.click(button("30 days"));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText(/^Nothing in the last 30 days\. The latest, 62 bpm, is from Nov 5\.$/)).toBeInTheDocument();
  });

  it("leads to adding one when there is nothing at all", () => {
    show(dana, { whose: "wren" });
    expect(screen.getByText(/^Nothing added yet\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add an Observation" })).toHaveAttribute("href", "/health/add");
  });

  it("draws one value a day above 120, and says so, and says when it has not got them all", () => {
    state.points = { dana: { pulse: daily(60, () => 60).flatMap((o) => [0, 1, 2].map((n) => ({ ...o, _id: `${o._id}-${n}`, at: o.at + n, value: 60 + n }))) } };
    show();
    expect(chart().querySelector(".chart-line")!.getAttribute("d")!.match(/[ML]/g)).toHaveLength(60);
    expect(screen.getByText("The line goes through one value for each day: the middle one where there are several.")).toBeInTheDocument();
    expect(screen.queryByText(/more than a chart can show/)).toBeNull();
    state.every = 9 * 60 * 60_000;
    refresh();
    expect(screen.getByText(/^There are more than a chart can show\. This has the newest of each 9 hours; History on the Health page has them all\.$/)).toBeInTheDocument();
  });

  it("shows a kind that this version of the app does not know", () => {
    state.points = { dana: { glucose: daily(20, () => 5) } };
    show();
    expect(chart()).toHaveAccessibleName(/^Observation: 20 Observations/);
    expect(facts().join()).not.toContain("Baseline");
  });
});

describe("an Alert on Trends", () => {
  const drift = (ago: number) => (ago < 3 ? 75 : 60);

  it("is beside the kind it is about, and not beside another", () => {
    state.points = { dana: { pulse: daily(40, drift), sleep: daily(40, () => 450) } };
    show();
    expect(screen.getByRole("list", { name: "Alerts" })).toHaveTextContent("Pulse above your Baseline");
    // It is where it leads.
    expect(screen.queryByRole("link", { name: /See the trend/ })).toBeNull();
    fireEvent.click(button("Sleep"));
    expect(screen.queryByText(/Alert/)).toBeNull();
  });

  it.each(["weight", "bodyFat", "height"])("never tells a Child, or a Parent of them, that their %s drifted, nor what is usual", (kind) => {
    const drifted = { [kind]: daily(40, (ago) => (ago < 3 ? 45 : 40)) };
    // The same values do drift for a grown-up, but for a Height.
    state.points = { dana: drifted, theo: drifted };
    show(dana);
    expect(screen.queryAllByRole("list", { name: "Alerts" })).toHaveLength(kind === "height" ? 0 : 1);
    const says = () => document.querySelector("section")!.textContent + chart().getAttribute("aria-label")!;
    fireEvent.click(button("Theo"));
    expect(screen.getByRole("heading", { name: / for Theo$/ })).toBeInTheDocument();
    expect(says()).not.toMatch(/Alert|Baseline|usual/);
    expect(chart().querySelector(".chart-band")).toBeNull();
    cleanup();
    state.people = [{ ...FAMILY[1], isMe: true }];
    show(theo);
    expect(says()).not.toMatch(/Alert|Baseline|usual/);
    expect(chart().querySelector(".chart-band")).toBeNull();
  });

  it("speaks to a Child themselves in plainer words", () => {
    state.people = [{ ...FAMILY[1], isMe: true }];
    state.points = { theo: { pulse: daily(40, drift) } };
    show(theo);
    expect(screen.queryByRole("group", { name: "Whose Health" })).toBeNull();
    expect(screen.getByRole("list", { name: "Alerts" })).toHaveTextContent("Your Pulse is higher than usual for youIt was above 60 bpm on 3 days in a row, Dec 23 to Dec 25. Your Parents see this too.");
  });
});

// Not on Home, in a count, a push, the Activity or a page's title: whoever
// looks at a shared screen there would read that something about a Member's
// Health drifted.
it("is worked out by the pages of Health and by nothing else", () => {
  const sources = import.meta.glob<string>(["../**/*.{ts,tsx}", "../../convex/**/*.ts", "!../**/*.test.*", "!../../convex/**/*.test.*", "!../../convex/_generated/**"], { query: "?raw", import: "default", eager: true });
  const users = (what: RegExp) => Object.keys(sources).filter((file) => what.test(sources[file])).sort();
  expect(users(/\bworksOut\(/)).toEqual(["../../convex/lib/healthRules.ts", "../design/healthUi.tsx"]);
  expect(users(/\buseRecent\(|<Alerts\b/)).toEqual(["../design/healthUi.tsx", "./Health.tsx", "./HealthTrends.tsx"]);
  expect(users(/\bhealth\.recent\b/)).toEqual(["../design/healthUi.tsx"]);
});

describe("while it loads, and when it fails", () => {
  it("says that the trend loads, and keeps the buttons", () => {
    state.trend = "loading";
    state.recent = "loading";
    show();
    expect(screen.getAllByRole("status").map((el) => el.textContent)).toEqual(["Loading…", "Loading…"]);
    expect(button("A year")).toBeEnabled();
    state.trend = undefined;
    refresh();
    expect(facts().at(-1)).toBe("Baseline: Loading…");
  });

  it("names the trend when it fails, keeps its Alerts, and starts afresh with the next kind", () => {
    state.points = { dana: { pulse: daily(40, (ago) => (ago < 3 ? 75 : 60)), sleep: daily(3, () => 450) } };
    state.trend = new Error("Server Error");
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The trend could not load.");
    expect(screen.getByRole("list", { name: "Alerts" })).toBeInTheDocument();
    state.trend = undefined;
    fireEvent.click(button("Sleep"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(chart()).toBeInTheDocument();
  });

  it("asks again when the Member says so, as often as it takes, and stays with the kind and the time picked", () => {
    show(dana, { whose: "dana", kind: "bloodPressure" });
    fireEvent.click(button("30 days"));
    state.trend = new Error("Server Error");
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("The trend could not load.");
    const before = state.asked.length;
    button("Try again").focus();
    fireEvent.click(button("Try again"));
    // It failed once more: the button is there, and has the focus.
    expect(state.asked.length).toBeGreaterThan(before);
    expect(screen.getByRole("alert")).toHaveTextContent("The trend could not load.");
    expect(button("Try again")).toHaveFocus();

    state.trend = "loading";
    fireEvent.click(button("Try again"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { name: "Blood pressure" })).toHaveFocus();
    state.trend = new Error("Server Error");
    refresh();
    expect(button("Try again")).toHaveFocus();
    state.trend = undefined;
    fireEvent.click(button("Try again"));
    expect(chart()).toHaveAccessibleName(/^Blood pressure: 20 Observations/);
    expect(button("30 days")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

    // Another kind is another press, and Safari gives its button no focus.
    (document.activeElement as HTMLElement).blur();
    fireEvent.click(button("Pulse"));
    expect(screen.getByRole("heading", { name: "Pulse" })).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it("takes no focus that the Member did not give it", () => {
    show();
    expect(document.body).toHaveFocus();
    state.trend = new Error("Server Error");
    refresh();
    expect(button("Try again")).not.toHaveFocus();
  });

  it("starts afresh with the next Member, too, on the same kind", () => {
    state.points = { dana: { pulse: daily(40, () => 60) }, theo: { pulse: daily(40, () => 80) } };
    state.trend = new Error("Server Error");
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The trend could not load.");
    state.trend = undefined;
    fireEvent.click(button("Theo"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(chart()).toHaveAccessibleName(/^Pulse: 40 Observations .* 80 bpm/);
  });

  it("keeps the chart when only the Baseline and the Alerts fail", () => {
    state.recent = new Error("Server Error");
    show();
    expect(chart()).toHaveAccessibleName("Pulse: 40 Observations from Nov 16 to Dec 25, 60 to 64 bpm. The latest is 60 bpm.");
    expect(facts().at(-1)).toBe("Baseline: Could not load");
    expect(screen.getByRole("alert")).toHaveTextContent("The Alerts could not load.");
  });

  it.each([
    ["Off when the page opens", () => (state.people = [])],
    ["refused by the backend", () => (state.people = new ConvexError("No Access to Health"))],
  ])("says that there is no Access: %s", (_, refuse) => {
    refuse();
    show(theo);
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Health");
    expect(screen.queryByRole("img")).toBeNull();
  });
});

// The browser keeps the address and what a page hands to the next one, also
// after a sign-out. Whose it is stays, for the way back to the same Health.
it("leaves neither a value nor a kind where the browser keeps one", async () => {
  const title = document.title;
  const router = show(dana, { whose: "theo", kind: "height" });
  await waitFor(() => expect(router.state.location.state).toEqual({ whose: "theo" }));
  expect(screen.getByRole("heading", { name: "Height for Theo" })).toBeInTheDocument();
  fireEvent.click(button("Mine"));
  fireEvent.click(button("Blood pressure"));
  fireEvent.click(button("A year"));
  await waitFor(() => expect(router.state.location.state).toEqual({ whose: "dana" }));
  expect(router.state.location).toMatchObject({ pathname: "/health/trends", search: "", hash: "" });
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).toBe("[{},{}]");
  expect(document.title).toBe(title);
  expect(logged).not.toHaveBeenCalled();
});
