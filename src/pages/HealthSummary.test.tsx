import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect, useReducer } from "react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";
import { leftBehind } from "../test/leftBehind";

// Each answer by the query's name and the Member: undefined while it loads, an
// Error when it fails.
const state = vi.hoisted(() => ({
  people: undefined as unknown,
  members: undefined as unknown,
  answers: {} as Record<string, Record<string, unknown>>,
  asked: [] as [string, Record<string, unknown>][],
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
const refresh = () => act(() => listeners.forEach((again) => again()));
type Query = Parameters<typeof getFunctionName>[0];
vi.mock("convex/react", () => ({
  useQuery: (query: Query) => {
    useLive();
    if (getFunctionName(query) !== "health:people") throw new Error(`Unexpected query ${getFunctionName(query)}`);
    return state.people;
  },
  // It hands an Error over rather than throwing it.
  useQueries: (queries: Record<string, { query: Query; args: Record<string, unknown> }>) => {
    useLive();
    return Object.fromEntries(
      Object.entries(queries).map(([key, { query, args }]) => {
        state.asked.push([getFunctionName(query), args]);
        return [key, getFunctionName(query) === "members:list" ? state.members : state.answers[args.memberId as string][getFunctionName(query)]];
      }),
    );
  },
  useMutation: () => () => {
    throw new Error("The summary changes nothing");
  },
  useConvexConnectionState: () => {
    useLive();
    return state.connection;
  },
}));

import { HealthSummary } from "./HealthSummary";

const NOW = new Date(2026, 11, 26, 10, 0).getTime();
const DAY = 24 * 60 * 60_000;
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dana = { _id: "dana", name: "Dana Marlowe", role: "parent", weightUnit: "lb" } as unknown as Doc<"members">;
const theo = { _id: "theo", name: "Theo Marlowe", role: "child" } as unknown as Doc<"members">;
const FAMILY = [
  { _id: "dana", name: "Dana Marlowe", isMe: true },
  { _id: "theo", name: "Theo Marlowe", isMe: false },
  { _id: "wren", name: "Wren Marlowe", isMe: false },
];
const medicine = (_id: string, name: string) => ({ _id, name, version: 1, schedules: [{ times: [480], days: [0, 1, 2, 3, 4, 5, 6], timeZone, amount: "10 mg", from: NOW - 90 * DAY }] });
const visit = (n: number) => ({ _id: `v${n}`, kind: "doctor", with: `Dr. ${n}`, at: NOW - n * 10 * DAY, note: `Private words ${n}`, version: 1 });
const answers = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  "health:medications": { taken: [medicine("white", "White tablet"), medicine("knee", "Knee gel")], stopped: [], moreStopped: false },
  "health:pastDoses": { scheduled: [{ medicationId: "white", name: "White tablet", dueAt: NOW - 3 * DAY, timeZone }], asNeeded: [], mayMark: true, mayCorrect: true },
  "health:documents": { documents: [], mayAdd: true },
  "health:memberValues": { values: [], more: false },
  "health:latest": [{ _id: "o1", kind: "weight", at: NOW - DAY, value: 70, version: 1 }],
  "health:trend": { points: [], every: true },
  "health:visits": { page: [1, 2, 3, 4].map(visit), isDone: true, continueCursor: "" },
  ...over,
});

function show(viewer = dana, whose?: string) {
  const router = createMemoryRouter(
    [
      { path: "/health/summary", element: <HealthSummary viewer={viewer} /> },
      { path: "/health", element: null },
    ],
    { initialEntries: [{ pathname: "/health/summary", state: whose && { whose } }] },
  );
  render(<RouterProvider router={router} />);
  return router;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tick = (name: string | RegExp) => screen.getByRole("checkbox", { name });
const questions = () => screen.getByLabelText(/^Questions for the doctor/);
// What the printer gets: the sheets, and not what they are measured by.
const printed = () => document.querySelector(".paper-out > .paper:not(.paper-measure)");
const words = () => printed()!.textContent!.replace(/\s/g, " ");

let print: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  print = vi.fn();
  vi.stubGlobal("print", print);
  localStorage.clear();
  sessionStorage.clear();
  document.title = "ForteFamily";
  Object.assign(state, { people: FAMILY, members: [...FAMILY, { _id: "avery", name: "Avery Marlowe" }], answers: { dana: answers(), theo: answers(), wren: answers() }, asked: [], connection: { isWebSocketConnected: true, connectionRetries: 0 } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the paper", () => {
  it("says whose it is, the day, who typed it in, and that nobody checked it", () => {
    show();
    expect(words()).toMatch(/^Dana MarlowePage 1 of 1, made on December 26, 2026Typed in by the family\. Nobody checked it\./);
    expect(words()).toContain("A Parent of the family.");
    expect(words()).toContain("Date of birth, to write in by hand:");
    expect(words()).not.toContain("has this name");
  });

  it("is the same on the screen as for the printer", () => {
    show();
    const seen = within(document.querySelector<HTMLElement>(".page")!).getByRole("region", { name: "Page 1 of 1" });
    expect(seen.outerHTML).toBe(printed()!.innerHTML);
  });

  it("tells two of one name apart", () => {
    state.members = state.people = [FAMILY[0], { _id: "theo", name: "dana marlowe", isMe: false }];
    show();
    expect(words()).toContain("Another person in the family has this name.");
    fireEvent.click(within(screen.getByRole("group", { name: "Whose Health" })).getAllByRole("button")[1]);
    expect(words()).toContain("Another person in the family has this name.");
    expect(words()).toContain("A Child of the family.");
  });

  it("says so to a Child too, who opens nobody else's", () => {
    state.people = [{ ...FAMILY[1], isMe: true }];
    state.members = [...FAMILY, { _id: "avery", name: "Theo Marlowe" }];
    show(theo);
    expect(words()).toContain("Another person in the family has this name.");
  });

  it("asks for the days that are over, and for no more than the other pages show", () => {
    show();
    const midnight = new Date(2026, 11, 26).getTime();
    expect(new Set(state.asked.map(([name]) => name))).toEqual(new Set(["members:list", "health:medications", "health:pastDoses", "health:documents", "health:memberValues", "health:latest", "health:trend", "health:visits"]));
    expect(state.asked.find(([name]) => name === "health:pastDoses")![1]).toEqual({ memberId: "dana", from: new Date(2026, 11, 12).getTime(), until: midnight });
  });

  it("has what was measured before the latest one, however long ago that is", () => {
    const at = (month: number, year: number) => new Date(year, month - 1, 5, 8).getTime();
    state.answers.dana = answers({
      "health:latest": [{ _id: "o2", kind: "height", at: at(3, 2024), value: 170, version: 1 }],
      "health:trend": { points: [{ _id: "o1", at: at(1, 2023), value: 165 }, { _id: "o2", at: at(3, 2024), value: 170 }], every: true },
    });
    show();
    expect(state.asked.filter(([name]) => name === "health:trend").at(-1)![1]).toEqual({ memberId: "dana", kind: "height", since: new Date(2022, 11, 1).getTime() });
    expect(words()).toMatch(/Height.* on Mar 5, 2024.* on Jan 5, 2023/);
    expect(words()).not.toContain("none from then");
  });

  it("says when it was made without a connection, and not while the app connects", () => {
    const line = "Made without a connection: it may be out of date.";
    show();
    expect(words()).not.toContain(line);
    state.connection = { isWebSocketConnected: false, connectionRetries: 0 };
    refresh();
    expect(words()).not.toContain(line);
    state.connection = { isWebSocketConnected: false, connectionRetries: 2 };
    refresh();
    expect(words()).toContain(line);
    state.connection = { isWebSocketConnected: true, connectionRetries: 0 };
    refresh();
    expect(words()).not.toContain(line);
  });

  it("is printed by the button", () => {
    show();
    fireEvent.click(button("Print or save as PDF"));
    expect(print).toHaveBeenCalledTimes(1);
  });
});

describe("what goes in", () => {
  it("has no note of a Visit until it is ticked", () => {
    show();
    expect(tick("Notes of these Visits")).not.toBeChecked();
    expect(document.body.textContent).not.toContain("Private words");
    expect(words()).toContain("What came of the Visits: there are notes.");
    fireEvent.click(tick("Notes of these Visits"));
    expect(words()).toContain("Private words 1");
    // Only of the Visits that are in.
    expect(document.body.textContent).not.toContain("Private words 4");
    fireEvent.click(tick("Last Visits"));
    expect(document.body.textContent).not.toContain("Private words");
  });

  it("is chosen thing by thing, and the paper says how many are left out but not which", () => {
    show();
    expect(screen.queryByRole("checkbox", { name: "Knee gel" })).toBeNull();
    const choose = button("Choose (2 of 2) for Medications taken now");
    expect(choose).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(choose);
    fireEvent.click(within(screen.getByRole("list", { name: "Medications taken now" })).getByRole("checkbox", { name: "Knee gel" }));
    expect(button("Choose (1 of 2) for Medications taken now")).toHaveAttribute("aria-expanded", "true");
    expect(words()).toContain("White tablet");
    expect(words()).not.toContain("Knee gel");
    expect(words()).toContain("1 Medication that is taken now.");
    // Beside the list, and in bold: a doctor may read no further.
    expect(within(printed() as HTMLElement).getByText("Not the whole list: the family left out 1 more Medication. Ask which.").tagName).toBe("STRONG");
  });

  it("has what is typed for this print", () => {
    show();
    expect(words()).not.toContain("Questions for the doctor");
    fireEvent.change(questions(), { target: { value: "Is it the tablet?" } });
    expect(words()).toContain("Questions for the doctorIs it the tablet?");
  });
});

describe("what was ticked and typed", () => {
  it("does not go to another Member's paper, nor come back", () => {
    show();
    fireEvent.click(tick("Notes of these Visits"));
    fireEvent.change(questions(), { target: { value: "Is it the tablet?" } });
    fireEvent.click(button("Theo"));
    expect(words()).toMatch(/^Theo Marlowe/);
    expect(questions()).toHaveValue("");
    expect(screen.getByLabelText("Questions for the doctor for Theo")).toBe(questions());
    expect(tick("Notes of these Visits")).not.toBeChecked();
    expect(document.body.textContent).not.toMatch(/Private words|Is it the tablet/);
    fireEvent.click(button("Mine"));
    expect(questions()).toHaveValue("");
    expect(tick("Notes of these Visits")).not.toBeChecked();
  });

  it("is kept nowhere, and is gone with the page", async () => {
    const router = show();
    fireEvent.click(tick("Notes of these Visits"));
    fireEvent.change(questions(), { target: { value: "Is it the tablet?" } });
    expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
    expect(document.title).toBe("ForteFamily");
    expect(leftBehind(router.state.location)).not.toMatch(/tablet|notes/);
    await act(() => router.navigate("/health"));
    expect(document.querySelector(".paper-out")).toBeNull();
    expect(document.body.textContent).toBe("");
    await act(() => router.navigate("/health/summary"));
    expect(questions()).toHaveValue("");
  });

  it("is lost without a question, and the page says when", () => {
    show();
    expect(screen.getByText(/^Only for this print\./)).toHaveTextContent("What you tick and type here is kept nowhere: it is gone, without a question, when you leave this page, look at someone else or sign out.");
    cleanup();
    state.people = [{ ...FAMILY[1], isMe: true }];
    show(theo);
    expect(screen.getByText(/^Only for this print\./)).toHaveTextContent("What you tick and type here is kept nowhere: it is gone, without a question, when you leave this page or sign out.");
  });

  it("stays while a new Dose or a minute goes by", () => {
    show();
    fireEvent.change(questions(), { target: { value: "Is it the tablet?" } });
    fireEvent.click(tick("Last Visits"));
    state.answers.dana = answers({ "health:latest": [] });
    refresh();
    expect(questions()).toHaveValue("Is it the tablet?");
    expect(tick("Last Visits")).not.toBeChecked();
  });
});

describe("whose it is", () => {
  it("is a Child's own, with no other Member to choose", () => {
    state.people = [{ ...FAMILY[1], isMe: true }];
    show(theo);
    expect(screen.queryByRole("group", { name: "Whose Health" })).toBeNull();
    expect(words()).toMatch(/^Theo Marlowe/);
    expect(words()).toContain("A Child of the family.");
    expect(words()).toContain("Changes that wait for a Parent's answer, if there are any.");
  });

  it("is of the Member that the page of Health showed", () => {
    show(dana, "wren");
    expect(words()).toMatch(/^Wren Marlowe/);
    expect(screen.getByRole("heading", { name: "The paper for Wren" })).toBeInTheDocument();
  });

  it("is nobody's without Access", () => {
    state.people = [];
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("No Access to Health");
    expect(document.querySelector(".paper-out")).toBeNull();
  });
});

describe("while a part loads, and when one fails", () => {
  it("has nothing to print while the Family's names load", () => {
    state.members = undefined;
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
  });

  it.each(Object.keys(answers()))("has nothing to print without %s", (name) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.answers.dana = answers({ [name]: undefined });
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(document.querySelector(".paper-out")).toBeNull();
    state.answers.dana = answers({ [name]: new Error("It broke") });
    refresh();
    expect(screen.getByRole("alert")).toHaveTextContent("The summary could not load, so there is nothing to print.");
    expect(document.querySelector(".paper-out")).toBeNull();
    expect(screen.queryByRole("button", { name: /Print/ })).toBeNull();
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it("tells a refusal without a line in the log", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.answers.dana = answers({ "health:visits": new ConvexError("No Access to Health") });
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("nothing to print");
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("more than fits", () => {
  // Each row of the paper is so many parts of a page high.
  const rowsOf = (high: () => number) =>
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const rows = this.matches("[data-section]") ? this.querySelectorAll("[data-row]").length : this.matches("[data-row]") ? 1 : 0;
      return { height: rows * high() } as DOMRect;
    });
  const PAGE = (241 * 96) / 25.4;

  it("goes on another page, with the name, the number and the title on it", () => {
    // 14 rows, 5 of them on a page.
    state.answers.dana = answers({ "health:medications": { taken: "abcdef".split("").map((n) => medicine(n, `Tablet ${n}`)), stopped: [], moreStopped: false } });
    rowsOf(() => PAGE / 5.5);
    show();
    const pages = within(printed() as HTMLElement).getAllByRole("region", { hidden: true });
    expect(pages).toHaveLength(3);
    pages.forEach((page, i) => expect(page.textContent).toContain(`Dana MarlowePage ${i + 1} of 3, made on December 26, 2026`));
    expect(pages[0].textContent).toContain("Medications taken now");
    expect(pages[1].textContent).toContain("Medications taken now (continued)");
    // Each once.
    for (const n of "abcdef") expect(printed()!.textContent!.split(`Tablet ${n}`)).toHaveLength(2);
  });

  it("is not printed when it is more than 3 pages, and says what to do", () => {
    rowsOf(() => PAGE / 1.5);
    show();
    expect(screen.getByRole("alert")).toHaveTextContent(/^This is \d+ pages, and more than 3 are not printed/);
    expect(button("Print or save as PDF")).toBeDisabled();
    expect(printed()).toBeNull();
    // The browser's own way to print gets a line that says so, and no empty page.
    expect(document.querySelector(".paper-out > .paper-none")).toHaveTextContent(/^Not printed: this summary is \d+ pages, and 3 is the most\./);
    expect(document.querySelector(".paper-out > .paper-none")).not.toHaveTextContent(/Dana|tablet/);
  });

  it("is printed whole when only the Medications taken now are on it", () => {
    rowsOf(() => PAGE / 1.5);
    state.answers.dana = answers({ "health:medications": { taken: "abcdef".split("").map((n) => medicine(n, `Tablet ${n}`)), stopped: [], moreStopped: false } });
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("The Medications taken now are printed on as many pages as they need when nothing else is ticked.");
    for (const name of [/^Medications stopped/, "Values of reports", "Measurements", "Last Visits"]) fireEvent.click(tick(name));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button("Print or save as PDF")).toBeEnabled();
    expect(within(printed() as HTMLElement).getAllByRole("region", { hidden: true }).length).toBeGreaterThan(5);
    for (const n of "abcdef") expect(words()).toContain(`Tablet ${n}`);
    expect(document.querySelector(".paper-none")).toBeNull();
  });

  it("is measured again when the browser's text gets larger", () => {
    let high = 1;
    rowsOf(() => high);
    show();
    expect(screen.getByText("1 page")).toBeInTheDocument();
    high = PAGE / 1.5;
    fireEvent(window, new Event("beforeprint"));
    expect(button("Print or save as PDF")).toBeDisabled();
  });
});
