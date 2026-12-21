import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { PAGE } from "./workouts";

const PARENT = "user_parent";
const CHILD = "user_child";
const as = (workosUserId: string, args: Record<string, unknown> = {}) => ({ workosUserId, arguments: JSON.stringify(args) });
const SQUAT = "lib:Barbell_Squat";
const legDay = { at: "2026-12-20T07:30:00+01:00", title: "Leg day", exercises: [{ exerciseId: SQUAT, sets: [{ reps: 5, weightKg: 60 }] }] };

async function setup(level: "off" | "see" | "suggest" | "act" = "act") {
  const t = newTest();
  const f = await familyWithParentAndChild(t);
  for (const memberId of [f.parentId, f.childId]) {
    await f.asParent.mutation(api.access.set, { subject: { kind: "agent", memberId }, area: "training", level });
  }
  return { t, ...f };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-20T12:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the Training tools", () => {
  it("log, list, change and ask to delete the Agent's own Member's Workout", async () => {
    const { t, asParent } = await setup();
    expect(await t.mutation(internal.mcpTraining.logWorkout, as(CHILD, legDay))).toEqual({ status: "done" });
    const { workouts } = await t.query(internal.mcpTraining.listWorkouts, as(CHILD));
    expect(workouts).toEqual([
      {
        workoutId: expect.any(String),
        version: 1,
        member: "Sam",
        at: "2026-12-20T06:30:00.000Z",
        title: "Leg day",
        exercises: [{ exerciseId: SQUAT, name: "Barbell Squat", sets: [{ kind: "normal", reps: 5, weightKg: 60, done: true }] }],
      },
    ]);
    const [w] = workouts;
    expect(await t.mutation(internal.mcpTraining.changeWorkout, as(CHILD, { workoutId: w.workoutId, version: 1, title: "Leg day" }))).toEqual({ status: "unchanged" });
    expect(await t.mutation(internal.mcpTraining.changeWorkout, as(CHILD, { workoutId: w.workoutId, version: 1, title: "Legs" }))).toEqual({ status: "done" });
    expect((await t.mutation(internal.mcpTraining.deleteWorkout, as(CHILD, { workoutId: w.workoutId, version: 2 }))).status).toBe("proposed");
    expect((await asParent.query(api.proposals.pending, {})).entries.map((e) => e.summary)).toEqual(["Delete the Workout Legs (Sam, Dec 20, 1 Exercise, 1 Set)"]);
  });

  it("propose a Workout a Child's Agent logs for someone else, and log one a Parent's Agent does", async () => {
    const { t } = await setup();
    expect((await t.mutation(internal.mcpTraining.logWorkout, as(CHILD, { ...legDay, member: "Pat" }))).status).toBe("proposed");
    expect(await t.mutation(internal.mcpTraining.logWorkout, as(PARENT, { ...legDay, member: "sam" }))).toEqual({ status: "done" });
    expect((await t.query(internal.mcpTraining.listWorkouts, as(PARENT, { member: "Sam" }))).workouts).toHaveLength(1);
    await expect(t.mutation(internal.mcpTraining.logWorkout, as(PARENT, { ...legDay, member: "Robin" }))).rejects.toMatchObject({ data: "No Member is called Robin" });
  });

  it("find Exercises by every word of their name, the Family's own first", async () => {
    const { t, asParent } = await setup();
    await asParent.mutation(api.exercises.add, { name: "Barbell squat pause", type: "weightReps" });
    const { exercises } = await t.query(internal.mcpTraining.findExercises, as(CHILD, { query: "barbell SQUAT" }));
    expect(exercises[0]).toMatchObject({ name: "Barbell squat pause", type: "weightReps" });
    expect(exercises.map((e) => e.exerciseId)).toContain(SQUAT);
    expect(exercises.length).toBeLessThanOrEqual(25);
    await expect(t.query(internal.mcpTraining.findExercises, as(CHILD, { query: " " }))).rejects.toMatchObject({ data: "query is part of an Exercise's name, such as squat" });
  });

  it("propose everything at Suggest, read at See and refuse at Off", async () => {
    for (const [level, expected] of [["suggest", "proposed"], ["see", "refused"], ["off", "refused"]] as const) {
      const { t } = await setup(level);
      const log = t.mutation(internal.mcpTraining.logWorkout, as(PARENT, legDay));
      if (expected === "proposed") expect((await log).status).toBe("proposed");
      else await expect(log).rejects.toThrow();
      const list = t.query(internal.mcpTraining.listWorkouts, as(PARENT));
      if (level === "off") await expect(list).rejects.toThrow();
      else expect((await list).workouts).toEqual([]);
    }
  });

  it("refuse a time without its offset, or one that never was", async () => {
    const { t } = await setup();
    await expect(t.mutation(internal.mcpTraining.logWorkout, as(CHILD, { ...legDay, at: "2026-12-20T07:30:00" }))).rejects.toMatchObject({
      data: "at is an ISO 8601 time with its offset, such as 2026-12-20T07:30:00+01:00",
    });
    await expect(t.mutation(internal.mcpTraining.logWorkout, as(CHILD, { ...legDay, at: "2026-02-30T07:30:00+01:00" }))).rejects.toMatchObject({
      data: "2026-02-30T07:30:00+01:00 is not a real time",
    });
  });

  it("refuse a change without the version it was read at", async () => {
    const { t } = await setup();
    await t.mutation(internal.mcpTraining.logWorkout, as(CHILD, legDay));
    const [w] = (await t.query(internal.mcpTraining.listWorkouts, as(CHILD))).workouts;
    for (const version of [undefined, "1"]) {
      await expect(t.mutation(internal.mcpTraining.changeWorkout, as(CHILD, { workoutId: w.workoutId, version, title: "Legs" }))).rejects.toMatchObject({
        data: "version must be a whole number",
      });
    }
  });

  it("list a page at a time, with a cursor for the next, Workouts in the same minute included", async () => {
    const { t } = await setup();
    for (let i = 0; i < PAGE + 2; i++) await t.mutation(internal.mcpTraining.logWorkout, as(CHILD, { ...legDay, title: `W${i}` }));
    const first = await t.query(internal.mcpTraining.listWorkouts, as(CHILD));
    expect(first.workouts).toHaveLength(PAGE);
    const next = await t.query(internal.mcpTraining.listWorkouts, as(CHILD, { cursor: first.cursor }));
    expect(next.cursor).toBeUndefined();
    expect(new Set([...first.workouts, ...next.workouts].map((w) => w.title)).size).toBe(PAGE + 2);
  });

  it("add an Exercise for the Family", async () => {
    const { t } = await setup();
    expect(await t.mutation(internal.mcpTraining.addExercise, as(PARENT, { name: "Sled push", type: "weightDistance" }))).toEqual({ status: "done" });
    expect((await t.mutation(internal.mcpTraining.addExercise, as(CHILD, { name: "Box jump", type: "reps" }))).status).toBe("proposed");
  });

  it("say a Member's next Program workout in kilograms, and log it as that workout", async () => {
    const { t, asChild, childId } = await setup();
    expect(await t.query(internal.mcpTraining.getProgram, as(CHILD))).toEqual({ following: false });
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb", weights: [{ exercise: "squat", weight: 135 }] });
    const got = await t.query(internal.mcpTraining.getProgram, as(PARENT, { member: "Sam" }));
    expect(got).toMatchObject({ following: true, program: "StrongLifts 5×5", next: { title: "StrongLift A", program: { id: "stronglifts", workoutKey: "A" } } });
    if (!got.following) throw new Error("Sam follows StrongLifts");
    const [squat] = got.next.exercises;
    expect(squat).toMatchObject({ exerciseId: "lib:Barbell_Squat", sets: 5, reps: 5, weightKg: 61.235, missedInARow: 0 });
    expect(squat.warmUps.map((w) => w.weightKg)).toEqual([20.412, 20.412, 40.823]);

    vi.setSystemTime(new Date("2026-12-20T12:01:00Z"));
    const exercises = got.next.exercises.map((e) => ({ exerciseId: e.exerciseId, sets: Array.from({ length: e.sets }, () => ({ reps: e.reps, weightKg: e.weightKg })) }));
    expect(await t.mutation(internal.mcpTraining.logWorkout, as(CHILD, { at: "2026-12-20T13:00:00+01:00", title: got.next.title, program: got.next.program, exercises }))).toEqual({ status: "done" });
    const after = await t.query(internal.mcpTraining.getProgram, as(CHILD));
    expect(after).toMatchObject({ next: { title: "StrongLift B", exercises: [{ name: "Squat", weightKg: 63.503 }, {}, {}] } });
    expect((await t.query(internal.mcpTraining.listWorkouts, as(CHILD))).workouts[0].program).toEqual({ id: "stronglifts", workoutKey: "A" });
  });
});
