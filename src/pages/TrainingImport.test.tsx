import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";

const members = [
  { _id: "m-pat", name: "Pat", role: "parent" },
  { _id: "m-sam", name: "Sam", role: "child" },
];

const state = vi.hoisted(() => ({
  calls: [] as [string, unknown][],
  answers: {} as Record<string, unknown>,
  failure: null as Error | null,
}));

vi.mock("convex/react", () => ({
  useQuery: (query: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(query);
    if (name === "members:list") return members;
    throw new Error(`Unexpected query ${name}`);
  },
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
    const name = getFunctionName(fn);
    state.calls.push([name, args]);
    if (state.failure) throw state.failure;
    return state.answers[name];
  },
}));

import { readExport, TrainingImport } from "./TrainingImport";

const viewer = (role: "parent" | "child") => ({ _id: role === "parent" ? "m-pat" : "m-sam", name: role === "parent" ? "Pat" : "Sam", role }) as unknown as Doc<"members">;
const workout = (i: number) => ({ externalId: String(i), at: Date.parse("2026-11-01T07:00:00Z") + i * 86_400_000, title: "Workout", exercises: [] });
const exported = (workouts: number) => ({
  format: "forte-family/training-history",
  version: 1,
  exportedAt: "2026-12-21T10:00:00.000Z",
  people: [
    {
      userId: 1,
      workouts: Array.from({ length: workouts }, (_, i) => workout(i)),
      tonalSessions: 312,
      program: { id: "stronglifts", plannedOn: "tonal", warmUps: false, lastKey: "B", weights: [{ exercise: "squat", equipment: "barbell", weightLb: 230, failures: 0 }] },
    },
  ],
});

function chooseFile(text: string) {
  fireEvent.change(screen.getByLabelText("Export file"), { target: { files: [new File([text], "training.json", { type: "application/json" })] } });
}

afterEach(() => {
  cleanup();
  state.calls = [];
  state.answers = {};
  state.failure = null;
});

describe("the history import page", () => {
  it("reads only the export file it knows, and says what is wrong with any other", () => {
    expect(() => readExport("not json")).toThrow("That file is not JSON.");
    expect(() => readExport(JSON.stringify({ format: "other" }))).toThrow("That file is not a training history export.");
    expect(() => readExport(JSON.stringify({ ...exported(0), version: 2 }))).toThrow("That export is version 2; this page reads version 1.");
    expect(readExport(JSON.stringify(exported(1)))).toHaveLength(1);
  });

  it("shows what a file holds, and brings it in batch by batch as the chosen Member, then carries StrongLifts on", async () => {
    state.answers = { "imports:workouts": { added: 25, untagged: 0, refused: [] }, "imports:program": { leftOut: ["squat on the tonal at 120 lb"] } };
    render(<TrainingImport viewer={viewer("parent")} />, { wrapper: MemoryRouter });
    chooseFile(JSON.stringify(exported(60)));
    expect(await screen.findByText("Person 1 in the old planner")).toBeInTheDocument();
    expect(screen.getByText(/^60 Workouts, /)).toBeInTheDocument();
    expect(screen.getByText("312 Tonal sessions, left for the Tonal Connection")).toBeInTheDocument();
    expect(screen.getByText("StrongLifts 5×5 on the tonal: squat 230 lb on the barbell")).toBeInTheDocument();
    // A Parent chooses whom each person is, every time.
    expect(screen.getByLabelText("Bring in as")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Bring in" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Bring in as"), { target: { value: "m-sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Bring in" }));
    expect(await screen.findByText(/StrongLifts carries on from its weights/)).toHaveTextContent(
      "50 Workouts brought in; the rest were in already. StrongLifts carries on from its weights. Left out, since StrongLifts here keeps barbell weights only: squat on the tonal at 120 lb.",
    );
    expect(state.calls.map(([name, args]) => [name, (args as { memberId: string }).memberId, (args as { workouts?: unknown[] }).workouts?.length])).toEqual([
      ["imports:workouts", "m-sam", 50],
      ["imports:workouts", "m-sam", 10],
      ["imports:program", "m-sam", undefined],
    ]);
    expect(state.calls[2][1]).toEqual({ memberId: "m-sam", program: { id: "stronglifts", warmUps: false, lastKey: "B", weights: [{ exercise: "squat", equipment: "barbell", weightLb: 230, failures: 0 }] } });
  });

  it("lets a Child bring in only their own, leaves StrongLifts alone when asked, and names what was refused", async () => {
    state.answers = { "imports:workouts": { added: 1, untagged: 1, refused: ["Workout: A Workout is not in the future"] } };
    render(<TrainingImport viewer={viewer("child")} />, { wrapper: MemoryRouter });
    chooseFile(JSON.stringify(exported(2)));
    await screen.findByText("Person 1 in the old planner");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Sam"]);
    fireEvent.click(screen.getByLabelText("Carry on StrongLifts from these weights"));
    fireEvent.click(screen.getByRole("button", { name: "Bring in" }));
    expect(await screen.findByText("1 Workout not brought in:")).toBeInTheDocument();
    expect(screen.getByText("Workout: A Workout is not in the future")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 StrongLifts session came in untagged, since the Member follows a Program here already.");
    expect(state.calls.map(([name]) => name)).toEqual(["imports:workouts"]);
  });

  it("leaves Carry on unticked when the planner kept no barbell weights, and shows the weights it leaves out", async () => {
    render(<TrainingImport viewer={viewer("child")} />, { wrapper: MemoryRouter });
    const onTonal = exported(1);
    onTonal.people[0].program.weights = [{ exercise: "squat", equipment: "tonal", weightLb: 120, failures: 0 }];
    chooseFile(JSON.stringify(onTonal));
    await screen.findByText("Person 1 in the old planner");
    expect(screen.getByLabelText("Carry on StrongLifts from these weights")).not.toBeChecked();
    expect(screen.getByText(/^Not carried over/)).toHaveTextContent(
      "Not carried over, since StrongLifts here keeps barbell weights only; note them before you delete the file: squat 120 lb on the tonal",
    );
  });

  it("refuses a file whose people are not as the export writes them, and keeps the file picker", async () => {
    const broken = { ...exported(1), people: [null] };
    expect(() => readExport(JSON.stringify(broken))).toThrow("Person 1 in that export is not as the export command writes one.");
    expect(() => readExport(JSON.stringify({ ...exported(1), people: [{ userId: 1, tonalSessions: 0, workouts: [{}] }] }))).toThrow("Person 1");
    render(<TrainingImport viewer={viewer("child")} />, { wrapper: MemoryRouter });
    chooseFile(JSON.stringify(broken));
    expect(await screen.findByRole("alert")).toHaveTextContent("Person 1 in that export is not as the export command writes one.");
    expect(screen.getByLabelText("Export file")).toBeInTheDocument();
  });

  it("shows why the backend refused", async () => {
    state.failure = new ConvexError("Bringing history in logs Workouts as yours, so it needs Act in Training");
    render(<TrainingImport viewer={viewer("child")} />, { wrapper: MemoryRouter });
    chooseFile(JSON.stringify(exported(1)));
    await screen.findByText("Person 1 in the old planner");
    fireEvent.click(screen.getByRole("button", { name: "Bring in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Bringing history in logs Workouts as yours, so it needs Act in Training");
  });

  it("says when the file is not an export", async () => {
    render(<TrainingImport viewer={viewer("child")} />, { wrapper: MemoryRouter });
    chooseFile("{}");
    expect(await screen.findByRole("alert")).toHaveTextContent("That file is not a training history export.");
  });
});
