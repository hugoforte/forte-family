import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "../../convex/_generated/dataModel";
import { queriesFrom } from "../test/queriesFrom";

const members = [
  { _id: "m-pat", name: "Pat", role: "parent" },
  { _id: "m-sam", name: "Sam", role: "child" },
];

const state = vi.hoisted(() => ({
  calls: [] as [string, unknown][],
  answers: {} as Record<string, unknown>,
  failure: null as Error | null,
  members: undefined as unknown,
}));

vi.mock("convex/react", () => ({
  useQueries: queriesFrom((query) => {
    if (getFunctionName(query) !== "members:list") throw new Error(`Unexpected query ${getFunctionName(query)}`);
    if (state.members instanceof Error) throw state.members;
    return state.members;
  }),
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

beforeEach(() => {
  state.members = members;
});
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

  describe("while the names of the Family do not load", () => {
    const as = () => screen.getByLabelText("Bring in as") as HTMLSelectElement;
    const chosen = () => as().selectedOptions[0]?.textContent;
    const bringIn = () => screen.getByRole("button", { name: "Bring in" });
    async function show(role: "parent" | "child") {
      const page = () => <TrainingImport viewer={viewer(role)} />;
      const { rerender } = render(page(), { wrapper: MemoryRouter });
      chooseFile(JSON.stringify(exported(2)));
      await screen.findByText("Person 1 in the old planner");
      return (names: unknown) => {
        state.members = names;
        rerender(page());
      };
    }

    it("keeps the file and whom it was for, and brings nothing in for a name that is not here", async () => {
      const turn = await show("parent");
      fireEvent.change(as(), { target: { value: "m-sam" } });
      fireEvent.click(screen.getByLabelText("Carry on StrongLifts from these weights"));
      turn(new Error("Server Error"));
      expect(chosen()).toBe("A name that is not here");
      expect(screen.getByRole("alert")).toHaveTextContent("The names of the Family could not load. Nothing is brought in without them. What you wrote is still here. Try again in a moment.");
      expect(bringIn()).toBeDisabled();
      turn(undefined);
      expect(chosen()).toBe("Loading…");
      expect(bringIn()).toBeDisabled();
      turn(members);
      expect(chosen()).toBe("Sam");
      expect(screen.getByLabelText("Carry on StrongLifts from these weights")).not.toBeChecked();
      expect(bringIn()).toBeEnabled();
    });

    it("never takes a Parent for whom it is because nobody else is there yet", async () => {
      state.members = new Error("Server Error");
      const turn = await show("parent");
      expect(as()).toHaveValue("");
      expect(bringIn()).toBeDisabled();
      turn(members);
      expect(chosen()).toBe("Choose a Member");
      expect(bringIn()).toBeDisabled();
    });

    it("asks again for whom it is once that Member left", async () => {
      const turn = await show("parent");
      fireEvent.change(as(), { target: { value: "m-sam" } });
      turn([...members.slice(0, 1), { _id: "m-robin", name: "Robin", role: "child" }]);
      expect(chosen()).toBe("Choose a Member");
      expect(bringIn()).toBeDisabled();
      // Also when the Parent is the only one left: it was not their history.
      turn(members.slice(0, 1));
      expect(chosen()).toBe("Choose a Member");
      expect(bringIn()).toBeDisabled();
    });

    it("goes on with what is on its way, and does not say that nothing is", async () => {
      const turn = await show("parent");
      fireEvent.change(as(), { target: { value: "m-sam" } });
      let answer = (_: unknown) => {};
      state.answers["imports:workouts"] = new Promise((resolve) => (answer = resolve));
      state.answers["imports:program"] = { leftOut: [] };
      fireEvent.click(bringIn());
      turn(new Error("Server Error"));
      expect(screen.getByRole("status")).toHaveTextContent("Bringing in 2 of 2…");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      answer({ added: 2, untagged: 0, refused: [] });
      expect(await screen.findByText("2 Workouts brought in. StrongLifts carries on from its weights.")).toBeInTheDocument();
      expect(state.calls.map(([name, args]) => [name, (args as { memberId: string }).memberId])).toEqual([
        ["imports:workouts", "m-sam"],
        ["imports:program", "m-sam"],
      ]);
      expect(screen.getByRole("alert")).toHaveTextContent("Nothing is brought in without them.");
    });

    it("needs none of them for a Child, who brings in their own", async () => {
      state.members = new Error("Server Error");
      await show("child");
      expect(chosen()).toBe("Sam");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(bringIn()).toBeEnabled();
    });
  });

  it("says when the file is not an export", async () => {
    render(<TrainingImport viewer={viewer("child")} />, { wrapper: MemoryRouter });
    chooseFile("{}");
    expect(await screen.findByRole("alert")).toHaveTextContent("That file is not a training history export.");
  });
});
