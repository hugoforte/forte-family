import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { TRAINING_TOOLS } from "./mcpTraining";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { PAGE } from "./workouts";

const PARENT = "user_parent";
const CHILD = "user_child";
const as = (workosUserId: string, args: Record<string, unknown> = {}) => ({ workosUserId, arguments: JSON.stringify(args) });
const SQUAT = "lib:Barbell_Squat";
const legDay = { at: "2026-12-20T07:30:00+01:00", title: "Leg day", exercises: [{ exerciseId: SQUAT, sets: [{ reps: 5, weightKg: 60 }] }] };
// The same one as the app sends it.
const atStart = { ...legDay, at: Date.parse(legDay.at), exercises: [{ exerciseId: SQUAT, sets: [{ kind: "normal" as const, reps: 5, weightKg: 60, done: true }] }] };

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

  describe("a Workout that an Agent logs twice", () => {
    const THERE = { status: "unchanged", note: "There is a Workout of Sam with this start and these Sets already, so nothing was logged, and nothing of it changed. change_workout changes it, with its id from list_workouts." };
    const log = (t: Awaited<ReturnType<typeof setup>>["t"], who: string, over: object = {}) => t.mutation(internal.mcpTraining.logWorkout, as(who, { ...legDay, ...over }));
    const titles = async (t: Awaited<ReturnType<typeof setup>>["t"]) => (await t.query(internal.mcpTraining.listWorkouts, as(CHILD))).workouts.map(({ title }) => title);

    it("is there once, whatever else the second call says, and the Activity says it once", async () => {
      const { t, asParent } = await setup();
      expect(await log(t, CHILD)).toEqual({ status: "done" });
      const lines = async () => (await t.run(async (ctx) => await ctx.db.query("activity").collect())).length;
      const was = await lines();
      expect(await log(t, CHILD)).toEqual(THERE);
      // Another part of the same minute, other words, and the Agent of somebody else.
      expect(await log(t, CHILD, { at: "2026-12-20T06:30:40Z", title: "Squats", notes: "Heavy", durationMin: 40 })).toEqual(THERE);
      expect(await log(t, PARENT, { member: "Sam" })).toEqual(THERE);
      expect(await titles(t)).toEqual(["Leg day"]);
      expect(await lines()).toBe(was);
      expect((await asParent.query(api.proposals.pending, {})).entries).toEqual([]);
    });

    it("moves the Program on once", async () => {
      const { t, asChild, childId } = await setup();
      await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "kg", weights: [] });
      vi.setSystemTime(new Date("2026-12-20T12:01:00Z"));
      const next = async () => {
        const got = await t.query(internal.mcpTraining.getProgram, as(CHILD));
        return got.following && got.next.title;
      };
      const program = { at: "2026-12-20T12:01:00Z", program: { id: "stronglifts", workoutKey: "A" } };
      expect(await log(t, CHILD, program)).toEqual({ status: "done" });
      expect(await next()).toBe("StrongLift B");
      expect(await log(t, CHILD, program)).toEqual(THERE);
      expect(await next()).toBe("StrongLift B");
    });

    it("is a second one with another start, other Sets or somebody else's", async () => {
      const { t } = await setup();
      await log(t, CHILD);
      expect(await log(t, CHILD, { at: "2026-12-20T07:31:00+01:00", title: "Later" })).toEqual({ status: "done" });
      expect(await log(t, CHILD, { exercises: [{ exerciseId: SQUAT, sets: [{ reps: 5, weightKg: 62.5 }] }], title: "Heavier" })).toEqual({ status: "done" });
      expect(await log(t, PARENT, { title: "Pat's" })).toEqual({ status: "done" });
      expect((await titles(t)).sort()).toEqual(["Heavier", "Later", "Leg day", "Pat's"]);
    });

    it("is told by its title while it has no Sets", async () => {
      const { t } = await setup();
      const none = { exercises: [] };
      expect(await log(t, CHILD, { ...none, title: "Yoga" })).toEqual({ status: "done" });
      expect(await log(t, CHILD, { ...none, title: "Stretching" })).toEqual({ status: "done" });
      expect(await log(t, CHILD, { ...none, title: "yoga " })).toEqual(THERE);
      expect(await log(t, CHILD, { exercises: [{ exerciseId: SQUAT, sets: [] }], title: "Yoga" })).toEqual({ status: "done" });
      expect((await titles(t)).sort()).toEqual(["Stretching", "Yoga", "Yoga"]);
      expect(TRAINING_TOOLS.find(({ name }) => name === "log_workout")!.description).toMatch(/without any Set also the same title/);
    });

    it("is told after many others with the same start", async () => {
      const { t, asChild, childId } = await setup();
      for (let i = 0; i < 25; i++) await asChild.mutation(api.workouts.add, { ...atStart, memberId: childId, title: `W${i}`, exercises: [] });
      expect(await log(t, CHILD)).toEqual({ status: "done" });
      expect(await log(t, CHILD)).toEqual(THERE);
      expect((await titles(t)).filter((title) => title === "Leg day")).toHaveLength(1);
    });

    it("waits for a Parent once, and may be asked for again after a no", async () => {
      const { t, asParent } = await setup("suggest");
      const waiting = async () => (await asParent.query(api.proposals.pending, {})).entries;
      expect((await log(t, CHILD)).status).toBe("proposed");
      expect(await log(t, CHILD, { title: "Squats" })).toEqual({ status: "proposed", note: "You asked for a Workout of Sam with this start and these Sets before, and that still waits for a Parent as it was. So nothing of this call was asked for; my_proposals shows what they decide." });
      expect(await waiting()).toHaveLength(1);
      // Another's Agent asks on its own.
      expect((await log(t, PARENT, { member: "Sam" })).status).toBe("proposed");
      expect(await waiting()).toHaveLength(2);
      // The same Sets on the next day are another Workout, and so are those of somebody else.
      const asked = { status: "proposed", note: "This waits for a Parent as a Proposal; my_proposals shows what they decide." };
      expect(await log(t, CHILD, { at: "2026-12-21T07:30:00+01:00" })).toEqual(asked);
      expect(await log(t, CHILD, { member: "Pat" })).toEqual(asked);
      expect(await waiting()).toHaveLength(4);
      for (const { _id } of await waiting()) await asParent.mutation(api.proposals.decide, { proposalId: _id, approve: false });
      expect((await log(t, CHILD)).status).toBe("proposed");
      const [one] = await waiting();
      await asParent.mutation(api.proposals.decide, { proposalId: one._id, approve: true });
      expect(await log(t, CHILD)).toEqual(THERE);
      expect(await waiting()).toEqual([]);
    });

    it("says nothing of it to an Agent that may not log", async () => {
      const { t, asChild, childId } = await setup("see");
      await asChild.mutation(api.workouts.add, { ...atStart, memberId: childId });
      await expect(log(t, CHILD)).rejects.toThrow();
    });

    it("stays possible for a person in the app", async () => {
      const { t, asChild, childId } = await setup();
      await log(t, CHILD);
      for (let i = 0; i < 2; i++) expect(await asChild.mutation(api.workouts.add, { ...atStart, memberId: childId })).toEqual({ status: "applied" });
      expect(await titles(t)).toEqual(["Leg day", "Leg day", "Leg day"]);
      expect(await log(t, CHILD)).toEqual(THERE);
    });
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
    const { t, asChild, childId } = await setup();
    for (let i = 0; i < PAGE + 2; i++) await asChild.mutation(api.workouts.add, { ...atStart, memberId: childId, title: `W${i}` });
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
