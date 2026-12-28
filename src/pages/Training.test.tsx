import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { ConvexError } from "convex/values";
import { toKg } from "../lib/training";
import { queriesFrom } from "../test/queriesFrom";

const AT = new Date(2026, 11, 20, 7, 30).getTime();
const squat = { id: "lib:Barbell_Squat", name: "Barbell Squat", type: "weightReps", equipment: "barbell", muscles: ["quadriceps"] };
const plank = { id: "lib:Plank", name: "Plank", type: "duration", muscles: [] };
const workout = (over: object = {}) => ({
  _id: "w1",
  memberId: "sam",
  memberName: "Sam",
  at: AT,
  durationMin: 45,
  title: "Leg day",
  exercises: [{ exerciseId: squat.id, name: squat.name, equipment: "barbell", sets: [1, 2, 3].map(() => ({ kind: "normal", reps: 5, weightKg: 60, done: true })) }],
  version: 1,
  ...over,
});

const state = vi.hoisted(() => ({
  // Each Member's Workouts ("" for everyone's) and how many pages are loaded.
  workouts: new Map<string, unknown[]>(),
  loaded: 1,
  // Whether the first page is still on its way.
  loading: false,
  listArgs: [] as unknown[],
  calls: [] as [string, unknown][],
  result: { status: "applied" } as unknown,
  failure: null as Error | null,
  // An answer waits for this, when a test sets it.
  answer: null as Promise<unknown> | null,
  extra: [] as unknown[],
  program: null as unknown,
  members: undefined as unknown,
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name === "programs:get") return state.program;
    if (name === "exercises:catalog") return { exercises: [...state.extra, squat, plank] };
    throw new Error(`Unexpected query ${name}`);
  },
  useQueries: queriesFrom((query) => {
    if (getFunctionName(query) !== "members:list") throw new Error(`Unexpected query ${getFunctionName(query)}`);
    if (state.members instanceof Error) throw state.members;
    return state.members;
  }),
  // One Workout a page, so paging shows with a few.
  usePaginatedQuery: (query: Parameters<typeof getFunctionName>[0], args: { memberId?: string }) => {
    if (getFunctionName(query) !== "workouts:list") throw new Error(`Unexpected paginated query ${getFunctionName(query)}`);
    state.listArgs.push(args);
    if (state.loading) return { results: [], status: "LoadingFirstPage", loadMore: () => {} };
    const all = state.workouts.get(args.memberId ?? "") ?? [];
    return {
      results: all.slice(0, state.loaded),
      status: all.length > state.loaded ? "CanLoadMore" : "Exhausted",
      loadMore: () => {
        state.loaded += 1;
      },
    };
  },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    state.calls.push([getFunctionName(mutation), args]);
    await state.answer;
    if (state.failure) throw state.failure;
    return state.result;
  },
}));

import { Training } from "./Training";

const sam = { _id: "sam" as Id<"members">, name: "Sam", role: "child" } as Doc<"members">;

// Sam's StrongLifts in kg, next B, with one Exercise to keep it short.
const enrollment = {
  programId: "stronglifts",
  name: "StrongLifts 5×5",
  unit: "kg",
  equipment: "barbell",
  warmUps: true,
  restSeconds: 180,
  version: 3,
  next: {
    workoutKey: "B",
    title: "StrongLift B",
    exercises: [
      {
        key: "squat",
        name: "Squat",
        exerciseId: "lib:Barbell_Squat",
        sets: 5,
        reps: 5,
        weight: 60,
        failures: 1,
        warmUps: [{ weight: 20, reps: 5 }, { weight: 20, reps: 5 }, { weight: 40, reps: 2 }],
        plates: "20 kg a side",
      },
    ],
  },
  weights: [
    { key: "squat", name: "Squat", weight: 60 },
    { key: "bench", name: "Bench press", weight: 40 },
  ],
  recent: [{ at: AT, workoutKey: "A", exercises: [{ key: "squat", equipment: "barbell", outcome: "failure", from: 60, to: 60 }] }],
};

const FAMILY = [
  { _id: "pat", name: "Pat", role: "parent" },
  { _id: "sam", name: "Sam", role: "child" },
];

beforeEach(() => {
  state.members = FAMILY;
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.workouts.clear();
  state.loaded = 1;
  state.loading = false;
  state.failure = null;
  state.answer = null;
  state.extra = [];
  state.program = null;
  state.listArgs = [];
  state.calls = [];
  state.result = { status: "applied" };
});

describe("Training", () => {
  it("shows the Member's Workouts in their unit, and pages back through older ones", () => {
    state.workouts.set("sam", [workout(), workout({ _id: "w0", title: "Upper body", at: AT - 86400000 })]);
    const { rerender } = render(<Training viewer={{ ...sam, weightUnit: "lb" }} />, { wrapper: MemoryRouter });
    const list = screen.getByRole("list", { name: "Workouts" });
    expect(within(list).getByText("Leg day")).toBeInTheDocument();
    expect(within(list).getByText(/Sam · .* · 45 min/)).toBeInTheDocument();
    expect(within(list).getByText(/3 × 5 at 132.3 lb/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show older Workouts" }));
    rerender(<Training viewer={{ ...sam, weightUnit: "lb" }} />);
    expect(within(screen.getByRole("list", { name: "Workouts" })).getByText("Upper body")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show older Workouts" })).not.toBeInTheDocument();
  });

  it("shows everyone's Workouts on request, and changes the Member's unit", () => {
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    expect(screen.getByText("No Workouts yet.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Whose Workouts"), { target: { value: "" } });
    expect(state.listArgs.at(-1)).toEqual({ memberId: undefined });
    fireEvent.change(screen.getByLabelText("Weights in"), { target: { value: "lb" } });
    expect(state.calls).toEqual([["workouts:setWeightUnit", { unit: "lb" }]]);
  });

  it("says when the unit cannot be changed", async () => {
    state.failure = new ConvexError("Not now");
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.change(screen.getByLabelText("Weights in"), { target: { value: "lb" } });
    expect(await screen.findByRole("status")).toHaveTextContent("Not now");
    expect(screen.getByRole("status")).toHaveClass("lost-msg");
  });

  it("logs a Workout with Exercises picked from the catalog, weights typed in the Member's unit", async () => {
    render(<Training viewer={{ ...sam, weightUnit: "lb" }} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    const form = screen.getByRole("form", { name: "Log a Workout" });
    fireEvent.change(within(form).getByLabelText("Workout"), { target: { value: "Leg day" } });
    fireEvent.change(within(form).getByLabelText("When"), { target: { value: "2026-12-20T07:30" } });
    fireEvent.change(within(form).getByLabelText("Minutes"), { target: { value: "45" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add an Exercise" }));
    fireEvent.change(within(form).getByLabelText("Exercise"), { target: { value: "barbell squat" } });
    expect(within(form).getByLabelText("Equipment")).toHaveValue("barbell");
    const sets = within(form).getByRole("list", { name: "Sets of Barbell Squat" });
    fireEvent.change(within(sets).getByLabelText("Reps"), { target: { value: "5" } });
    fireEvent.change(within(sets).getByLabelText("lb"), { target: { value: "135" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add a Set" }));
    expect(within(sets).getAllByLabelText("Reps")[1]).toHaveValue("5");
    fireEvent.click(within(form).getByRole("button", { name: "Add an Exercise" }));
    fireEvent.change(within(form).getAllByLabelText("Exercise")[1], { target: { value: "Plank" } });
    fireEvent.change(within(within(form).getByRole("list", { name: "Sets of Plank" })).getByLabelText("Seconds"), { target: { value: "60" } });
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Leg day was saved.");
    const set = { kind: "normal", done: true, reps: 5, weightKg: toKg(135, "lb") };
    expect(state.calls).toEqual([
      [
        "workouts:add",
        {
          memberId: "sam",
          at: AT,
          title: "Leg day",
          durationMin: 45,
          timeZone: expect.any(String),
          exercises: [
            { exerciseId: squat.id, equipment: "barbell", sets: [set, set] },
            { exerciseId: plank.id, sets: [{ kind: "normal", done: true, durationS: 60 }] },
          ],
        },
      ],
    ]);
  });

  it("refuses an Exercise not picked from the list, without saving", () => {
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    const form = screen.getByRole("form", { name: "Log a Workout" });
    fireEvent.change(within(form).getByLabelText("Workout"), { target: { value: "Leg day" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add an Exercise" }));
    fireEvent.change(within(form).getByLabelText("Exercise"), { target: { value: "Squatz" } });
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    expect(within(form).getByRole("alert")).toHaveTextContent("Pick Squatz from the list, or add it as the Family's own");
    expect(state.calls).toEqual([]);
  });

  it("changes a Workout as it was, and says when it waits for a Parent", async () => {
    state.workouts.set("sam", [workout()]);
    state.result = { status: "proposed", proposalId: "p1" };
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Change Leg day" });
    expect(within(form).getAllByLabelText("kg").map((i) => (i as HTMLInputElement).value)).toEqual(["60", "60", "60"]);
    fireEvent.click(within(form).getAllByRole("button", { name: /Remove Set/ })[2]);
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to a Parent as a Proposal.");
    expect(state.calls[0]).toEqual([
      "workouts:edit",
      expect.objectContaining({ workoutId: "w1", version: 1, exercises: [expect.objectContaining({ sets: [1, 2].map(() => ({ kind: "normal", done: true, reps: 5, weightKg: 60 })) })] }),
    ]);
  });

  it("deletes a Workout once the Member confirms", async () => {
    state.workouts.set("sam", [workout()]);
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(window.confirm).toHaveBeenCalledWith("Delete the Workout Leg day?");
    expect(await screen.findByRole("status")).toHaveTextContent("Leg day was deleted.");
    expect(state.calls).toEqual([["workouts:remove", { memberId: "sam", workoutId: "w1", version: 1 }]]);
  });

  it("adds an Exercise the catalog lacks", async () => {
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    fireEvent.click(screen.getByRole("button", { name: "Not in the list? Add an Exercise" }));
    const group = screen.getByRole("group", { name: "Add an Exercise" });
    fireEvent.change(within(group).getByLabelText("Exercise"), { target: { value: "Sled push" } });
    fireEvent.change(within(group).getByLabelText("Records"), { target: { value: "weightDistance" } });
    fireEvent.click(within(group).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Sled push was added; pick it from the list.")).toBeInTheDocument();
    expect(state.calls).toEqual([["exercises:add", { name: "Sled push", type: "weightDistance" }]]);
  });

  it("keeps what the edit form does not show, and a weight left as it was, exactly", async () => {
    const sets = [{ kind: "normal", reps: 5, weightKg: 61.25, rpe: 8, distanceM: 20, done: true }];
    state.workouts.set("sam", [workout({ exercises: [{ exerciseId: squat.id, name: squat.name, sets }] })]);
    render(<Training viewer={{ ...sam, weightUnit: "lb" }} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Change Leg day" });
    fireEvent.change(within(form).getByLabelText("Workout"), { target: { value: "Legs" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await screen.findByRole("status");
    expect(state.calls[0][1]).toMatchObject({ title: "Legs", exercises: [{ sets }] });
  });

  it("keeps the saved Sets through a name typed and changed back, and the exact time when When is left alone", async () => {
    const sets = [{ kind: "normal", reps: 5, weightKg: 61.25, rpe: 8, distanceM: 20, done: true }];
    const at = AT + 30_123;
    state.workouts.set("sam", [workout({ at, exercises: [{ exerciseId: squat.id, name: squat.name, sets }] })]);
    render(<Training viewer={{ ...sam, weightUnit: "lb" }} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Change Leg day" });
    const name = within(form).getByLabelText("Exercise");
    fireEvent.change(name, { target: { value: `${squat.name}x` } });
    fireEvent.change(name, { target: { value: squat.name } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await screen.findByRole("status");
    expect(state.calls[0][1]).toMatchObject({ at, exercises: [{ sets }] });
  });

  it("saves with the version and the unit the form opened with", async () => {
    state.workouts.set("sam", [workout()]);
    const { rerender } = render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // Someone else changes it, and the Member switches to pounds, while the form is open.
    state.workouts.set("sam", [workout({ version: 2 })]);
    rerender(<Training viewer={{ ...sam, weightUnit: "lb" }} />);
    const form = screen.getByRole("form", { name: "Change Leg day" });
    fireEvent.change(within(form).getAllByLabelText("kg")[0], { target: { value: "62.5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await screen.findByRole("status");
    expect(state.calls[0][1]).toMatchObject({ version: 1, exercises: [{ sets: [{ weightKg: 62.5 }, { weightKg: 60 }, { weightKg: 60 }] }] });
  });

  it("says when someone else changed the Workout, and saves again once the current version is loaded", async () => {
    state.workouts.set("sam", [workout()]);
    const { rerender } = render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = () => screen.getByRole("form", { name: "Change Leg day" });
    fireEvent.change(within(form()).getAllByLabelText("Reps")[0], { target: { value: "4" } });
    // An Agent adds the plank meanwhile.
    const exercises = [...workout().exercises, { exerciseId: plank.id, name: plank.name, sets: [{ kind: "normal", durationS: 60, done: true }] }];
    state.workouts.set("sam", [workout({ version: 2, durationMin: 50, exercises })]);
    rerender(<Training viewer={sam} />);
    expect(within(form()).getByRole("alert")).toHaveTextContent("This Workout was changed while you were editing it.");
    const notice = within(form()).getByRole("group", { name: "The Workout as it is now" });
    expect(notice).toHaveTextContent("50 min");
    expect(notice).toHaveTextContent("Plank");
    expect(within(form()).getAllByLabelText("Reps")[0]).toHaveValue("4");

    fireEvent.click(within(form()).getByRole("button", { name: "Load the current version" }));
    expect(within(form()).getAllByLabelText("Reps")[0]).toHaveValue("5");
    expect(within(form()).getByLabelText("Minutes")).toHaveValue(50);
    fireEvent.change(within(form()).getAllByLabelText("Reps")[0], { target: { value: "4" } });
    fireEvent.click(within(form()).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Leg day was saved.")).toBeInTheDocument();
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0][1]).toMatchObject({ version: 2, durationMin: 50, exercises: [{ sets: [{ reps: 4 }, { reps: 5 }, { reps: 5 }] }, { exerciseId: plank.id, sets: [{ durationS: 60 }] }] });
  });

  it("says a Workout was saved when the save itself moves it past the Workouts loaded", async () => {
    state.workouts.set("sam", [workout()]);
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Change Leg day" });
    fireEvent.change(within(form).getByLabelText("When"), { target: { value: "2026-01-05T07:30" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    // The history and the save's answer arrive together.
    state.workouts.set("sam", []);
    expect(await screen.findByText("No Workouts yet.")).toBeInTheDocument();
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("Leg day was saved.");
  });

  it("puts the new Exercise's equipment in place of the last one's, but keeps what the Member typed", () => {
    state.extra = [{ id: "lib:Dumbbell_Squat", name: "Dumbbell Squat", type: "weightReps", equipment: "dumbbell", muscles: [] }];
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    const form = screen.getByRole("form", { name: "Log a Workout" });
    fireEvent.click(within(form).getByRole("button", { name: "Add an Exercise" }));
    fireEvent.change(within(form).getByLabelText("Exercise"), { target: { value: "Barbell Squat" } });
    fireEvent.change(within(form).getByLabelText("Exercise"), { target: { value: "Dumbbell Squat" } });
    expect(within(form).getByLabelText("Equipment")).toHaveValue("dumbbell");
    fireEvent.change(within(form).getByLabelText("Equipment"), { target: { value: "kettlebell" } });
    fireEvent.change(within(form).getByLabelText("Exercise"), { target: { value: "Barbell Squat" } });
    expect(within(form).getByLabelText("Equipment")).toHaveValue("kettlebell");
  });

  it("adds the Exercise on Enter in its own fields, without logging the Workout, and then picks it by name", async () => {
    const { rerender } = render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    const form = screen.getByRole("form", { name: "Log a Workout" });
    fireEvent.change(within(form).getByLabelText("Workout"), { target: { value: "Sleds" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add an Exercise" }));
    fireEvent.change(within(form).getByLabelText("Exercise"), { target: { value: "Sled push" } });
    fireEvent.click(screen.getByRole("button", { name: "Not in the list? Add an Exercise" }));
    const group = screen.getByRole("group", { name: "Add an Exercise" });
    fireEvent.change(within(group).getByLabelText("Exercise"), { target: { value: "Sled push" } });
    fireEvent.keyDown(within(group).getByLabelText("Exercise"), { key: "Enter" });
    expect(await screen.findByText("Sled push was added; pick it from the list.")).toBeInTheDocument();
    expect(state.calls.map(([name]) => name)).toEqual(["exercises:add"]);
    state.extra = [{ id: "custom:sled", name: "Sled push", type: "weightDistance", muscles: [] }];
    rerender(<Training viewer={sam} />);
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    expect(await screen.findByText("Sleds was saved.")).toBeInTheDocument();
    expect(state.calls[1]).toEqual(["workouts:add", expect.objectContaining({ exercises: [{ exerciseId: "custom:sled", sets: [{ kind: "normal", done: true }] }] })]);
  });

  it("starts a Program, weights given only where they differ from the empty bar", async () => {
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Start StrongLifts 5×5" }));
    const group = screen.getByRole("group", { name: "Start StrongLifts 5×5" });
    fireEvent.change(within(group).getByLabelText("Weights in"), { target: { value: "lb" } });
    fireEvent.change(within(group).getByLabelText("Squat"), { target: { value: "135" } });
    fireEvent.click(within(group).getByRole("button", { name: "Start" }));
    expect(await screen.findByText("StrongLifts 5×5 started.")).toBeInTheDocument();
    expect(state.calls).toEqual([["programs:start", { memberId: "sam", programId: "stronglifts", unit: "lb", weights: [{ exercise: "squat", weight: 135 }] }]]);
  });

  it("shows the next workout, and logs it as that Program workout with its warm-ups and work Sets", async () => {
    state.program = enrollment;
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    const card = screen.getByRole("region", { name: "Program" });
    expect(within(card).getByText("Next: StrongLift B")).toBeInTheDocument();
    expect(within(within(card).getByRole("list", { name: "Exercises of StrongLift B" })).getByRole("listitem")).toHaveTextContent("Squat: 5 × 5 at 60 kg (20 kg a side), missed 1 time in a row");
    expect(within(card).getByText("Warm-up: 20 × 5, 20 × 5, 40 × 2")).toBeInTheDocument();
    expect(within(card).getByText("Last: StrongLift A, Squat missed")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Log StrongLift B" }));
    const form = screen.getByRole("form", { name: "Log a Workout" });
    expect(within(form).getByLabelText("Workout")).toHaveValue("StrongLift B");
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    expect(await screen.findByText("StrongLift B was saved.")).toBeInTheDocument();
    const work = { kind: "normal", reps: 5, weightKg: 60, done: true };
    expect(state.calls[0]).toEqual([
      "workouts:add",
      expect.objectContaining({
        memberId: "sam",
        title: "StrongLift B",
        program: { id: "stronglifts", workoutKey: "B" },
        exercises: [
          {
            exerciseId: "lib:Barbell_Squat",
            equipment: "barbell",
            sets: [{ kind: "warmup", reps: 5, weightKg: 20, done: true }, { kind: "warmup", reps: 5, weightKg: 20, done: true }, { kind: "warmup", reps: 2, weightKg: 40, done: true }, work, work, work, work, work],
          },
        ],
      }),
    ]);
  });

  it("opens the form on the workout Home hands over, once: not again when the page is opened anew", async () => {
    const log = { memberId: "sam", title: "StrongLift B", program: { id: "stronglifts", workoutKey: "B" }, exercises: [{ exerciseId: squat.id, name: squat.name, sets: [{ kind: "normal", reps: 5, weightKg: 60, done: true }] }] };
    function Page() {
      const [shown, setShown] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setShown(!shown)}>
            Toggle
          </button>
          {shown && <Training viewer={sam} />}
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={[{ pathname: "/training", state: { log } }]}>
        <Page />
      </MemoryRouter>,
    );
    const form = screen.getByRole("form", { name: "Log a Workout" });
    expect(within(form).getByLabelText("Workout")).toHaveValue("StrongLift B");
    fireEvent.click(within(form).getByRole("button", { name: "Log" }));
    expect(await screen.findByText("StrongLift B was saved.")).toBeInTheDocument();
    expect(state.calls[0]).toEqual(["workouts:add", expect.objectContaining({ memberId: "sam", program: { id: "stronglifts", workoutKey: "B" } })]);

    // As a reload or a step back would, at the same entry of the history.
    const toggle = screen.getByRole("button", { name: "Toggle" });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Log a Workout" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Log a Workout" })).not.toBeInTheDocument();
  });

  it("changes a Program's weights, warm-ups and next workout, and stops it once confirmed", async () => {
    state.program = enrollment;
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const group = screen.getByRole("group", { name: "Change StrongLifts 5×5" });
    fireEvent.change(within(group).getByLabelText("Squat"), { target: { value: "55" } });
    fireEvent.change(within(group).getByLabelText("Next workout"), { target: { value: "A" } });
    fireEvent.click(within(group).getByLabelText("Plan warm-up Sets"));
    fireEvent.click(within(group).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("StrongLifts 5×5 was changed.")).toBeInTheDocument();
    expect(state.calls[0]).toEqual(["programs:change", { memberId: "sam", version: 3, weights: [{ exercise: "squat", weight: 55 }], warmUps: false, nextKey: "A" }]);
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop StrongLifts 5×5" }));
    expect(window.confirm).toHaveBeenCalledWith("Stop StrongLifts 5×5? The Workouts stay.");
    expect(await screen.findByText("StrongLifts 5×5 was stopped.")).toBeInTheDocument();
    expect(state.calls[1]).toEqual(["programs:stop", { memberId: "sam", version: 3 }]);
  });

  it("leaves the next workout alone when it moved on while the change form was open", async () => {
    state.program = enrollment;
    const { rerender } = render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    state.program = { ...enrollment, next: { ...enrollment.next, workoutKey: "A", title: "StrongLift A" } };
    rerender(<Training viewer={sam} />);
    const group = screen.getByRole("group", { name: "Change StrongLifts 5×5" });
    fireEvent.change(within(group).getByLabelText("Squat"), { target: { value: "55" } });
    fireEvent.click(within(group).getByRole("button", { name: "Save" }));
    await screen.findByText("StrongLifts 5×5 was changed.");
    expect(state.calls[0]).toEqual(["programs:change", { memberId: "sam", version: 3, weights: [{ exercise: "squat", weight: 55 }] }]);
  });

  it("says when the Program was changed meanwhile, and saves again once the current version is loaded", async () => {
    state.program = enrollment;
    const { rerender } = render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const group = () => screen.getByRole("group", { name: "Change StrongLifts 5×5" });
    fireEvent.change(within(group()).getByLabelText("Squat"), { target: { value: "55" } });
    // Sam logs the next workout on another device.
    const next = { workoutKey: "A", title: "StrongLift A", exercises: [{ ...enrollment.next.exercises[0], weight: 62.5 }] };
    const weights = [{ ...enrollment.weights[0], weight: 62.5 }, enrollment.weights[1]];
    state.program = { ...enrollment, version: 4, warmUps: false, next, weights };
    rerender(<Training viewer={sam} />);
    expect(within(group()).getByRole("alert")).toHaveTextContent("This Program was changed while you were editing it.");
    const notice = within(group()).getByRole("group", { name: "The Program as it is now" });
    expect(notice).toHaveTextContent("Next: StrongLift A");
    expect(notice).toHaveTextContent("Squat 62.5 kg · Bench press 40 kg · no warm-up Sets");
    expect(within(group()).getByLabelText("Squat")).toHaveValue("55");

    fireEvent.click(within(group()).getByRole("button", { name: "Load the current version" }));
    expect(within(group()).queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("This is the current version. Make your changes again, then save.")).toHaveFocus();
    expect(within(group()).getByLabelText("Squat")).toHaveValue("");
    expect(within(group()).getByLabelText("Next workout")).toHaveValue("A");
    expect(within(group()).getByLabelText("Plan warm-up Sets")).not.toBeChecked();
    fireEvent.change(within(group()).getByLabelText("Squat"), { target: { value: "55" } });
    fireEvent.click(within(group()).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("StrongLifts 5×5 was changed.")).toBeInTheDocument();
    expect(state.calls).toEqual([["programs:change", { memberId: "sam", version: 4, weights: [{ exercise: "squat", weight: 55 }] }]]);
  });

  it("says so when the Program is stopped while its change form is open, but not when the Member stops it there", async () => {
    state.program = enrollment;
    const { rerender } = render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    state.program = null;
    rerender(<Training viewer={sam} />);
    expect(await screen.findByRole("status")).toHaveTextContent("The Program StrongLifts 5×5 was closed while you were editing it. Your changes are not saved.");
    expect(screen.getByRole("status")).toHaveFocus();

    state.program = enrollment;
    rerender(<Training viewer={sam} />);
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop StrongLifts 5×5" }));
    // The card and the answer arrive together.
    state.program = null;
    expect(await screen.findByRole("button", { name: "Start StrongLifts 5×5" })).toBeInTheDocument();
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("StrongLifts 5×5 was stopped.");
  });

  it("still says what came of a save when another Member's Program is shown before it answers", async () => {
    let answer = (_: unknown) => {};
    state.result = new Promise((resolve) => (answer = resolve));
    state.program = enrollment;
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(screen.getByLabelText("Whose Workouts"), { target: { value: "pat" } });
    await act(async () => {});
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await act(async () => answer({ status: "applied" }));
    expect(screen.getByRole("status")).toHaveTextContent("StrongLifts 5×5 was changed.");
  });

  it("shows the weight changed meanwhile for an Exercise that is not in the next workout", () => {
    state.program = enrollment;
    const { rerender } = render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    state.program = { ...enrollment, version: 4, weights: [enrollment.weights[0], { ...enrollment.weights[1], weight: 45 }] };
    rerender(<Training viewer={sam} />);
    const notice = screen.getByRole("group", { name: "The Program as it is now" });
    expect(notice).toHaveTextContent("Next: StrongLift B");
    expect(notice).toHaveTextContent("Squat 60 kg · Bench press 45 kg · with warm-up Sets");
  });

  it("closes an open change form without a word when another Member's Program is shown, or a Workout is logged", async () => {
    state.program = enrollment;
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    const group = () => screen.queryByRole("group", { name: "Change StrongLifts 5×5" });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(group()).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Whose Workouts"), { target: { value: "pat" } });
    await act(async () => {});
    expect(group()).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    await act(async () => {});
    expect(group()).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => {});
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("says so when the Workout is deleted while its form is open, but not when other Workouts are shown", async () => {
    state.workouts.set("sam", [workout()]);
    state.workouts.set("pat", [workout({ _id: "w2", memberId: "pat", memberName: "Pat", title: "Long run" })]);
    const { rerender } = render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    const whose = (value: string) => fireEvent.change(screen.getByLabelText("Whose Workouts"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    whose("pat");
    await act(async () => {});
    expect(screen.getByText("Long run")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // The history loads anew: nothing is listed until it comes.
    whose("sam");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    state.loading = true;
    rerender(<Training viewer={sam} />);
    await act(async () => {});
    expect(screen.queryByRole("form", { name: "Change Leg day" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    state.loading = false;
    rerender(<Training viewer={sam} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    state.workouts.set("sam", []);
    rerender(<Training viewer={sam} />);
    expect(await screen.findByRole("status")).toHaveTextContent("The Workout Leg day left the list while you were editing it. Your changes are not saved.");
  });

  it("keeps a Program workout one when it is changed", async () => {
    state.workouts.set("sam", [workout({ program: { id: "stronglifts", workoutKey: "A" } })]);
    render(<Training viewer={sam} />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(within(screen.getByRole("form", { name: "Change Leg day" })).getByRole("button", { name: "Save" }));
    await screen.findByText("Leg day was saved.");
    expect(state.calls[0][1]).toMatchObject({ program: { id: "stronglifts", workoutKey: "A" } });
  });
});

describe("a row of the Workouts that is decided", () => {
  const three = ["Leg day", "Long run", "Swim"].map((title, i) => workout({ _id: `w${i}`, title }));
  const rows = () => within(screen.getByRole("list", { name: "Workouts" })).queryAllByRole("listitem").filter((li) => li.parentElement!.getAttribute("aria-label") === "Workouts");
  const texts = () => rows().map((li) => li.querySelector(".row-title")?.textContent ?? li.textContent);
  const statuses = () => screen.queryAllByRole("status").map((one) => one.textContent);
  const pressAt = async (at: number, name: string) => {
    const button = within(rows()[at]).getByRole("button", { name });
    button.focus();
    await act(async () => void fireEvent.click(button));
    return button;
  };
  function show(titles: string[]) {
    state.loaded = 3;
    state.workouts.set("sam", three.filter(({ title }) => titles.includes(title)));
    const page = () => <Training viewer={sam} />;
    const { rerender } = render(page(), { wrapper: MemoryRouter });
    return () => rerender(page());
  }
  // As the backend does it: the row leaves the list, and then the answer is there.
  const removes = async (at: number, title: string) => {
    state.workouts.set("sam", (state.workouts.get("sam") as { title: string }[]).filter((one) => one.title !== title));
    await pressAt(at, "Delete");
  };

  it("says so in its place after “Delete”, with the focus there", async () => {
    show(["Leg day", "Long run", "Swim"]);
    await removes(1, "Long run");
    expect(texts()).toEqual(["Leg day", "Long run was deleted.", "Swim"]);
    expect(screen.getByText("Long run was deleted.")).toHaveFocus();
    // The next one says it in its own place, and once.
    await removes(0, "Leg day");
    expect(texts()).toEqual(["Leg day was deleted.", "Swim"]);
    expect(screen.getByText("Leg day was deleted.")).toHaveFocus();
  });

  it("says so also when it was the last one", async () => {
    show(["Swim"]);
    await removes(0, "Swim");
    expect(texts()).toEqual(["Swim was deleted."]);
    expect(screen.getByText("Swim was deleted.")).toHaveFocus();
    expect(screen.getByText("No Workouts yet.")).toBeInTheDocument();
  });

  it("keeps the focus on its button, says why beside it and takes one press at a time, when it is refused", async () => {
    show(["Leg day", "Swim"]);
    let refuse: () => void = () => {};
    state.answer = new Promise((_, reject) => (refuse = () => reject(new ConvexError("The Workout Swim changed since; look at it again"))));
    const button = await pressAt(1, "Delete");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    await pressAt(0, "Delete");
    await pressAt(0, "Edit");
    expect(state.calls).toHaveLength(1);
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    button.focus();
    await act(async () => refuse());
    expect(texts()).toEqual(["Leg day", "The Workout Swim changed since; look at it again", "Swim"]);
    expect(screen.getByRole("alert")).toHaveTextContent("changed since");
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "false");
  });

  it("says what was saved at the row, with the focus there", async () => {
    show(["Leg day", "Swim"]);
    await pressAt(1, "Edit");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(texts()).toEqual(["Leg day", "Swim was saved.", "Swim"]);
    expect(screen.getByText("Swim was saved.")).toHaveFocus();
  });

  it("says one thing at a time, at the top for a new Workout, with the focus there", async () => {
    show(["Leg day", "Swim"]);
    await removes(1, "Swim");
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    expect(statuses()).toEqual([]);
    fireEvent.change(screen.getByLabelText("Workout"), { target: { value: "Hike" } });
    const log = screen.getByRole("button", { name: "Log" });
    log.focus();
    await act(async () => void fireEvent.click(log));
    expect(statuses()).toEqual(["Hike was saved."]);
    expect(texts()).toEqual(["Leg day"]);
    expect(screen.getByText("Hike was saved.")).toHaveFocus();
  });

  it("is said at the top once the Workouts of somebody else are shown, whatever came of it", async () => {
    show(["Leg day"]);
    for (const isRefused of [false, true]) {
      let settle: () => void = () => {};
      state.answer = new Promise((resolve, reject) => (settle = () => (isRefused ? reject(new ConvexError("Not now")) : resolve(undefined))));
      await pressAt(0, "Delete");
      fireEvent.change(screen.getByLabelText("Whose Workouts"), { target: { value: "pat" } });
      await act(async () => settle());
      expect(screen.getByText(isRefused ? "Not now" : "Leg day was deleted.")).toBeInTheDocument();
      expect(texts()).toEqual([]);
      fireEvent.change(screen.getByLabelText("Whose Workouts"), { target: { value: "sam" } });
      expect(texts()).toEqual(["Leg day"]);
      expect(statuses()).toEqual([]);
    }
  });
});

describe("Training while the names of the Family do not load", () => {
  const LOST = "The names of the Family could not load.";
  const alerts = () => screen.queryAllByRole("alert").map((one) => one.textContent);
  const chosen = (label: string) => (screen.getByLabelText(label) as HTMLSelectElement).selectedOptions[0]?.textContent;
  const options = (label: string) => [...(screen.getByLabelText(label) as HTMLSelectElement).options].map((one) => one.textContent);
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  function show(at: { state?: unknown } = {}) {
    const page = () => (
      <MemoryRouter initialEntries={[{ pathname: "/training", ...at }]}>
        <Training viewer={sam} />
      </MemoryRouter>
    );
    const { rerender } = render(page());
    return (members: unknown) => {
      state.members = members;
      rerender(page());
    };
  }

  it("keeps the form with all that is typed, and logs it for whom it was", async () => {
    const turn = show();
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    type("Workout", "Long run");
    type("Whose", "pat");
    turn(new Error("Server Error"));
    expect(screen.getByLabelText("Workout")).toHaveValue("Long run");
    // Not “Mine”, the first one of the list: it is still Pat's.
    expect(chosen("Whose")).toBe("A name that is not here");
    expect(options("Whose")).toEqual(["Mine", "A name that is not here"]);
    expect(alerts()).toEqual([LOST]);
    turn(undefined);
    expect(screen.getByLabelText("Workout")).toHaveValue("Long run");
    expect(chosen("Whose")).toBe("Loading…");
    turn(new Error("Server Error"));
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Log" })));
    expect(state.calls).toEqual([["workouts:add", expect.objectContaining({ memberId: "pat", title: "Long run" })]]);
  });

  it("keeps the names once they are back, and says when whoever it was for left", () => {
    const turn = show();
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    type("Whose", "pat");
    turn(new Error("Server Error"));
    turn(FAMILY);
    expect(chosen("Whose")).toBe("Pat");
    expect(alerts()).toEqual([]);
    // With nobody else left there is nothing to choose, but this one is not Sam's.
    turn(FAMILY.slice(1));
    expect(chosen("Whose")).toBe("No longer in the Family");
    type("Whose", "sam");
    expect(screen.queryByLabelText("Whose")).not.toBeInTheDocument();
  });

  it("keeps whose Workouts are shown, and a Workout that is being changed", async () => {
    state.workouts.set("pat", [workout({ _id: "w2", memberId: "pat", memberName: "Pat", title: "Long run" })]);
    const turn = show();
    type("Whose Workouts", "pat");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(within(screen.getByRole("form", { name: "Change Long run" })).getByLabelText("Workout"), { target: { value: "Longer run" } });
    turn(new Error("Server Error"));
    expect(screen.getByRole("form", { name: "Change Long run" })).toContainElement(screen.getByDisplayValue("Longer run"));
    expect(chosen("Whose Workouts")).toBe("A name that is not here");
    expect(options("Whose Workouts")).toEqual(["Everyone's", "Mine", "A name that is not here"]);
    expect(alerts()).toEqual([LOST]);
    turn(FAMILY);
    expect(chosen("Whose Workouts")).toBe("Pat");
    expect(screen.getByDisplayValue("Longer run")).toBeInTheDocument();
  });

  it("opens and logs one's own without them", async () => {
    state.members = new Error("Server Error");
    show();
    expect(chosen("Whose Workouts")).toBe("Mine");
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    expect(chosen("Whose")).toBe("Mine");
    type("Workout", "Swim");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Log" })));
    expect(state.calls).toEqual([["workouts:add", expect.objectContaining({ memberId: "sam", title: "Swim" })]]);
  });
});
