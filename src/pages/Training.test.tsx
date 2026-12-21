import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { toKg } from "../lib/training";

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
  pages: new Map<string, { workouts: unknown[]; more: boolean }>(),
  listArgs: [] as unknown[],
  calls: [] as [string, unknown][],
  result: { status: "applied" } as unknown,
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: { memberId?: string; before?: number }) => {
    const name = getFunctionName(query);
    if (name === "members:list") return [
      { _id: "pat", name: "Pat", role: "parent" },
      { _id: "sam", name: "Sam", role: "child" },
    ];
    if (name === "exercises:catalog") return { exercises: [squat, plank] };
    if (name === "workouts:list") {
      state.listArgs.push(args);
      return state.pages.get(`${args.memberId ?? ""}:${args.before ?? ""}`) ?? { workouts: [], more: false };
    }
    throw new Error(`Unexpected query ${name}`);
  },
  useMutation: (mutation: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    state.calls.push([getFunctionName(mutation), args]);
    return state.result;
  },
}));

import { Training } from "./Training";

const sam = { _id: "sam" as Id<"members">, name: "Sam", role: "child" } as Doc<"members">;

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state.pages.clear();
  state.listArgs = [];
  state.calls = [];
  state.result = { status: "applied" };
});

describe("Training", () => {
  it("shows the Member's Workouts in their unit, and pages back through older ones", () => {
    state.pages.set("sam:", { workouts: [workout()], more: true });
    state.pages.set(`sam:${AT}`, { workouts: [workout({ _id: "w0", title: "Upper body", at: AT - 86400000 })], more: false });
    render(<Training viewer={{ ...sam, weightUnit: "lb" }} />);
    const list = screen.getByRole("list", { name: "Workouts" });
    expect(within(list).getByText("Leg day")).toBeInTheDocument();
    expect(within(list).getByText(/Sam · .* · 45 min/)).toBeInTheDocument();
    expect(within(list).getByText(/3 × 5 at 132.3 lb/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show older Workouts" }));
    expect(within(screen.getByRole("list", { name: "Older Workouts" })).getByText("Upper body")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show older Workouts" })).not.toBeInTheDocument();
  });

  it("shows everyone's Workouts on request, and changes the Member's unit", () => {
    render(<Training viewer={sam} />);
    expect(screen.getByText("No Workouts yet.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Whose Workouts"), { target: { value: "" } });
    expect(state.listArgs.at(-1)).toEqual({ memberId: undefined, before: undefined });
    fireEvent.change(screen.getByLabelText("Weights in"), { target: { value: "lb" } });
    expect(state.calls).toEqual([["workouts:setWeightUnit", { unit: "lb" }]]);
  });

  it("logs a Workout with Exercises picked from the catalogue, weights typed in the Member's unit", async () => {
    render(<Training viewer={{ ...sam, weightUnit: "lb" }} />);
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
          exercises: [
            { exerciseId: squat.id, equipment: "barbell", sets: [set, set] },
            { exerciseId: plank.id, sets: [{ kind: "normal", done: true, durationS: 60 }] },
          ],
        },
      ],
    ]);
  });

  it("refuses an Exercise not picked from the list, without saving", () => {
    render(<Training viewer={sam} />);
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
    state.pages.set("sam:", { workouts: [workout()], more: false });
    state.result = { status: "proposed", proposalId: "p1" };
    render(<Training viewer={sam} />);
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
    state.pages.set("sam:", { workouts: [workout()], more: false });
    render(<Training viewer={sam} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(window.confirm).toHaveBeenCalledWith("Delete the Workout Leg day?");
    expect(await screen.findByRole("status")).toHaveTextContent("Leg day was deleted.");
    expect(state.calls).toEqual([["workouts:remove", { memberId: "sam", workoutId: "w1", version: 1 }]]);
  });

  it("adds an Exercise the catalogue lacks", async () => {
    render(<Training viewer={sam} />);
    fireEvent.click(screen.getByRole("button", { name: "Log a Workout" }));
    fireEvent.click(screen.getByRole("button", { name: "Not in the list? Add an Exercise" }));
    const group = screen.getByRole("group", { name: "Add an Exercise" });
    fireEvent.change(within(group).getByLabelText("Exercise"), { target: { value: "Sled push" } });
    fireEvent.change(within(group).getByLabelText("Records"), { target: { value: "weightDistance" } });
    fireEvent.click(within(group).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Sled push was added; pick it from the list.")).toBeInTheDocument();
    expect(state.calls).toEqual([["exercises:add", { name: "Sled push", type: "weightDistance" }]]);
  });
});
