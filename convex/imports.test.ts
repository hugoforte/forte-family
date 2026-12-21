import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { IMPORT_BATCH } from "./imports";
import { familyWithParentAndChild, newTest } from "./test.setup";

const NOW = new Date("2026-12-21T12:00:00Z").getTime();
const DAY = 24 * 60 * 60 * 1000;
const kg = (pounds: number) => Math.round(pounds * 0.45359237 * 1000) / 1000;

// Workouts as scripts/import/planner.mjs writes them.
const strongLift = (externalId: string, at: number) => ({
  externalId,
  at,
  title: "StrongLift A",
  program: { id: "stronglifts", workoutKey: "A" },
  exercises: [
    {
      exercise: { id: "lib:Barbell_Squat", name: "Barbell Squat", type: "weightReps", equipment: "barbell" },
      equipment: "barbell",
      notes: "felt heavy",
      sets: [
        { kind: "warmup", done: true, reps: 5, weightKg: kg(45) },
        ...Array.from({ length: 5 }, () => ({ kind: "normal", done: true, reps: 5, weightKg: kg(300) })),
      ],
    },
  ],
});
const byHand = (externalId: string, at: number) => ({
  externalId,
  at,
  title: "Workout",
  exercises: [
    { exercise: { id: "tonal:mv-curl", name: "Single Arm Curl", type: "weightReps", equipment: "Handle" }, sets: [{ kind: "failure", done: true, reps: 8, weightKg: kg(15) }] },
    { exercise: { id: "custom:9f1c", name: "Farmer walk", type: "weightDistance" }, sets: [{ kind: "normal", done: true, weightKg: kg(100), durationS: 32, distanceM: 40 }] },
  ],
});
const carried = {
  id: "stronglifts",
  warmUps: true,
  lastKey: "A",
  nextKey: "A",
  weights: [
    { exercise: "squat", equipment: "barbell", weightLb: 230, failures: 1 },
    { exercise: "bench", equipment: "barbell", weightLb: 152, failures: 0 },
    { exercise: "squat", equipment: "tonal", weightLb: 120, failures: 0 },
  ],
};

async function setup() {
  const t = newTest();
  return { t, ...(await familyWithParentAndChild(t)) };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the old planner's import", () => {
  it("brings a Member's Workouts in once, tagged as they were, its Exercises found as Tonal and the planner named them", async () => {
    const { t, asParent, childId } = await setup();
    const sent = [strongLift("10", NOW - 3 * DAY), byHand("12", NOW - 2 * DAY)];
    expect(await asParent.mutation(api.imports.workouts, { memberId: childId, workouts: sent })).toEqual({ added: 2, untagged: 0, refused: [] });
    expect(await asParent.mutation(api.imports.workouts, { memberId: childId, workouts: sent })).toEqual({ added: 0, untagged: 0, refused: [] });
    const workouts = await t.run(async (ctx) => ctx.db.query("workouts").collect());
    expect(workouts).toHaveLength(2);
    expect(workouts[0]).toMatchObject({ memberId: childId, title: "StrongLift A", program: { id: "stronglifts", workoutKey: "A" }, source: { connectorId: "yuvomi", externalId: "10" } });
    expect(workouts[0].exercises[0]).toMatchObject({ exerciseId: "lib:Barbell_Squat", name: "Barbell Squat", equipment: "barbell", notes: "felt heavy" });
    expect(workouts[1].exercises.map((e) => e.name)).toEqual(["Single Arm Curl", "Farmer walk"]);
    const own = await t.run(async (ctx) => (await ctx.db.query("exercises").collect()).map((e) => [e.name, e.type, e.source]));
    expect(own).toEqual([
      ["Single Arm Curl", "weightReps", { connectorId: "tonal", externalId: "mv-curl" }],
      ["Farmer walk", "weightDistance", { connectorId: "yuvomi", externalId: "custom:9f1c" }],
    ]);
    const activity = await t.run(async (ctx) => (await ctx.db.query("activity").collect()).map((a) => [a.action, a.summary]));
    expect(activity).toEqual([
      ["exercise.broughtIn", "2 Exercises from the old planner: Single Arm Curl, Farmer walk"],
      ["workout.imported", "2 Workouts from the old planner"],
    ]);
  });

  it("names the Workouts it refuses, and brings the rest in", async () => {
    const { t, asParent, childId } = await setup();
    const odd = { ...byHand("13", NOW - DAY), exercises: [{ exercise: { id: "strava:1", name: "Run", type: "distanceDuration" }, sets: [] }] };
    const result = await asParent.mutation(api.imports.workouts, { memberId: childId, workouts: [byHand("future", NOW + 7 * DAY), odd, byHand("12", NOW - DAY)] });
    expect(result.added).toBe(1);
    expect(result.refused).toHaveLength(2);
    expect(result.refused[1]).toBe("Workout: The old planner's Exercise strava:1 is not lib:, tonal: or custom:");
    expect(await t.run(async (ctx) => (await ctx.db.query("workouts").collect()).map((w) => w.source?.externalId))).toEqual(["12"]);
  });

  it("adds no Exercise for a Child's own import: a Workout that needs one waits until a Parent adds it", async () => {
    const { t, asChild, asParent, childId } = await setup();
    const result = await asChild.mutation(api.imports.workouts, { memberId: childId, workouts: [strongLift("10", NOW - 3 * DAY), byHand("12", NOW - 2 * DAY)] });
    expect(result.added).toBe(1);
    expect(result.refused).toEqual([
      "Workout: The Family has no Exercise Single Arm Curl, and adding one waits for a Parent: ask a Parent to add it, then bring the file in again",
    ]);
    expect(await t.run(async (ctx) => (await ctx.db.query("exercises").collect()).length)).toBe(0);
    await asParent.mutation(api.exercises.add, { name: "Single Arm Curl", type: "weightReps" });
    await asParent.mutation(api.exercises.add, { name: "Farmer walk", type: "weightDistance" });
    expect((await asChild.mutation(api.imports.workouts, { memberId: childId, workouts: [byHand("12", NOW - 2 * DAY)] })).added).toBe(1);
  });

  it("lets a Member bring in their own and a Parent anyone's, and no one else", async () => {
    const { t, asChild, asParent, parentId, childId } = await setup();
    await expect(asChild.mutation(api.imports.workouts, { memberId: parentId, workouts: [byHand("1", NOW - DAY)] })).rejects.toMatchObject({ data: "Only a Parent brings in another Member's history" });
    expect((await asParent.mutation(api.imports.workouts, { memberId: childId, workouts: [byHand("1", NOW - DAY)] })).added).toBe(1);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "training", level: "suggest" });
    await expect(asChild.mutation(api.imports.workouts, { memberId: childId, workouts: [byHand("2", NOW - DAY)] })).rejects.toMatchObject({
      data: "Bringing history in logs Workouts as yours, so it needs Act in Training",
    });
    const many = Array.from({ length: IMPORT_BATCH + 1 }, (_, i) => byHand(`m${i}`, NOW - DAY));
    await expect(asParent.mutation(api.imports.workouts, { memberId: parentId, workouts: many })).rejects.toMatchObject({ data: `Send at most ${IMPORT_BATCH} Workouts at a time` });
    expect(await t.run(async (ctx) => (await ctx.db.query("workouts").collect()).length)).toBe(1);
  });

  it("starts StrongLifts where the planner left it, on the barbell, and names the Tonal weights it leaves out", async () => {
    const { t, asParent, childId } = await setup();
    await asParent.mutation(api.imports.workouts, { memberId: childId, workouts: [strongLift("10", NOW - 3 * DAY)] });
    expect(await asParent.mutation(api.imports.program, { memberId: childId, program: carried })).toEqual({ leftOut: ["squat on the tonal at 120 lb"] });
    const program = (await asParent.query(api.programs.get, { memberId: childId }))!;
    expect(program).toMatchObject({ unit: "lb", equipment: "barbell", warmUps: true });
    // Skipped to A, so B was last; the history's heavier A does not move the weights carried over.
    expect(program.next.workoutKey).toBe("A");
    expect(program.next.exercises.map((e) => [e.key, e.weight, e.failures])).toEqual([
      ["squat", 230, 1],
      ["bench", 150, 0],
      ["row", 45, 0],
    ]);
    const enrollment = await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    expect(enrollment.lastKey).toBe("B");
    expect(await t.run(async (ctx) => (await ctx.db.query("activity").collect()).at(-1)?.summary)).toBe("StrongLifts 5×5 (Sam), carried over from the old planner");
    await expect(asParent.mutation(api.imports.program, { memberId: childId, program: carried })).rejects.toMatchObject({ data: "Sam already follows StrongLifts 5×5; stop it first" });
  });

  it("brings sessions in untagged while the Member follows a Program, so it neither counts nor rereads them", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb", weights: [{ exercise: "squat", weight: 100 }] });
    vi.setSystemTime(NOW + 14 * DAY);
    const result = await asChild.mutation(api.imports.workouts, { memberId: childId, workouts: [strongLift("old", NOW - 3 * DAY), strongLift("since", NOW + 2 * DAY)] });
    expect(result).toEqual({ added: 2, untagged: 2, refused: [] });
    expect(await t.run(async (ctx) => (await ctx.db.query("workouts").collect()).map((w) => "program" in w))).toEqual([false, false]);
    const program = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(program.next.workoutKey).toBe("A");
    expect(program.next.exercises.find((e) => e.key === "squat")?.weight).toBe(100);
  });

  it("refuses misses StrongLifts cannot hold, and raises a weight below the bar to it", async () => {
    const { asChild, childId } = await setup();
    const withSquat = (weightLb: number, failures: number) => ({ ...carried, weights: [{ exercise: "squat", equipment: "barbell", weightLb, failures }] });
    await expect(asChild.mutation(api.imports.program, { memberId: childId, program: withSquat(230, 3) })).rejects.toMatchObject({ data: "Misses in a row are a whole number from 0 to 2" });
    expect(await asChild.mutation(api.imports.program, { memberId: childId, program: withSquat(40, 0) })).toEqual({ leftOut: ["squat at 40 lb, raised to the 45 lb bar"] });
    expect((await asChild.query(api.programs.get, { memberId: childId }))!.next.exercises.find((e) => e.key === "squat")?.weight).toBe(45);
    await asChild.mutation(api.programs.stop, { memberId: childId, version: (await asChild.query(api.programs.get, { memberId: childId }))!.version });
    await expect(asChild.mutation(api.imports.program, { memberId: childId, program: { ...carried, nextKey: "C" } })).rejects.toMatchObject({ data: "StrongLifts 5×5 has no workout C" });
    const { nextKey: _, ...withoutNext } = carried;
    await expect(asChild.mutation(api.imports.program, { memberId: childId, program: { ...withoutNext, lastKey: "toString" } })).rejects.toMatchObject({
      data: "StrongLifts 5×5 has no workout toString; its workouts are A, B",
    });
  });
});

describe("the old planner's import from the command line", () => {
  it("lists each Member with how many Workouts came in from the planner and the Program they follow", async () => {
    const { t, asParent, parentId, childId } = await setup();
    expect(await t.query(internal.imports.cliMembers, {})).toEqual([
      {
        memberId: parentId,
        name: "Pat",
        role: "parent",
        plannerWorkouts: 0,
        follows: null,
      },
      {
        memberId: childId,
        name: "Sam",
        role: "child",
        plannerWorkouts: 0,
        follows: null,
      },
    ]);
    await asParent.mutation(api.imports.workouts, {
      memberId: childId,
      workouts: [strongLift("10", NOW - 3 * DAY), byHand("12", NOW - 2 * DAY), byHand("14", NOW - DAY)],
    });
    // A Workout from another source is not the planner's.
    await t.run(async (ctx) => {
      const tonal = await ctx.db.query("workouts").order("desc").first();
      await ctx.db.patch("workouts", tonal!._id, {
        source: { connectorId: "tonal", externalId: "t1" },
      });
    });
    await asParent.mutation(api.imports.program, {
      memberId: childId,
      program: carried,
    });
    const sam = (await t.query(internal.imports.cliMembers, {})).find((m) => m.memberId === childId);
    expect(sam).toMatchObject({ plannerWorkouts: 2, follows: "stronglifts" });
  });

  it("brings a Parent's Workouts in as theirs, adding the Exercises the Family lacks, and says it came from the command line", async () => {
    const { t, parentId } = await setup();
    const sent = [strongLift("10", NOW - 3 * DAY), byHand("12", NOW - 2 * DAY)];
    expect(await t.mutation(internal.imports.cliWorkouts, { memberId: parentId, workouts: sent, first: true })).toEqual({ added: 2, untagged: 0, refused: [] });
    const workouts = await t.run(async (ctx) => ctx.db.query("workouts").collect());
    expect(workouts.map((w) => [w.memberId, w.source?.connectorId, w.source?.externalId, w.program?.workoutKey])).toEqual([
      [parentId, "yuvomi", "10", "A"],
      [parentId, "yuvomi", "12", undefined],
    ]);
    expect(await t.run(async (ctx) => (await ctx.db.query("exercises").collect()).map((e) => e.name))).toEqual(["Single Arm Curl", "Farmer walk"]);
    const activity = await t.run(async (ctx) => (await ctx.db.query("activity").collect()).map((a) => [a.action, a.summary]));
    expect(activity).toEqual([
      ["exercise.broughtIn", "2 Exercises from the old planner, from the command line: Single Arm Curl, Farmer walk"],
      ["workout.imported", "2 Workouts from the old planner, from the command line"],
    ]);
  });

  it("adds no Exercise for a Child's history, as the page does: a Workout that needs one is refused and named", async () => {
    const { t, childId } = await setup();
    const result = await t.mutation(internal.imports.cliWorkouts, { memberId: childId, workouts: [strongLift("10", NOW - 3 * DAY), byHand("12", NOW - 2 * DAY)], first: true });
    expect(result.added).toBe(1);
    expect(result.refused).toHaveLength(1);
    expect(await t.run(async (ctx) => (await ctx.db.query("exercises").collect()).length)).toBe(0);
  });

  it("refuses a first batch for a Member whose planner Workouts came in already, so the import runs once", async () => {
    const { t, asParent, childId, parentId } = await setup();
    await t.mutation(internal.imports.cliWorkouts, { memberId: childId, workouts: [strongLift("10", NOW - 3 * DAY)], first: true });
    expect((await t.mutation(internal.imports.cliWorkouts, { memberId: childId, workouts: [strongLift("11", NOW - 2 * DAY)], first: false })).added).toBe(1);
    await expect(t.mutation(internal.imports.cliWorkouts, { memberId: childId, workouts: [strongLift("13", NOW - DAY)], first: true })).rejects.toThrow(
      "Sam has Workouts from the old planner already, so it was brought in before; refusing to run again",
    );
    await asParent.mutation(api.imports.workouts, { memberId: parentId, workouts: [byHand("20", NOW - DAY)] });
    await expect(t.mutation(internal.imports.cliWorkouts, { memberId: parentId, workouts: [], first: true })).rejects.toThrow("Pat has Workouts from the old planner already");
    expect(await t.run(async (ctx) => (await ctx.db.query("workouts").collect()).length)).toBe(3);
  });

  it("names the planner's ids of a Member's Workouts that came in, so a stopped run can be finished", async () => {
    const { t, childId, parentId } = await setup();
    await t.mutation(internal.imports.cliWorkouts, { memberId: childId, workouts: [strongLift("10", NOW - 3 * DAY), strongLift("11", NOW - 2 * DAY)], first: true });
    expect((await t.query(internal.imports.cliPlannerIds, { memberId: childId })).sort()).toEqual(["10", "11"]);
    expect(await t.query(internal.imports.cliPlannerIds, { memberId: parentId })).toEqual([]);
  });

  it("refuses more than a batch, and a Member no longer in the Family", async () => {
    const { t, childId } = await setup();
    const many = Array.from({ length: IMPORT_BATCH + 1 }, (_, i) => byHand(`m${i}`, NOW - DAY));
    await expect(t.mutation(internal.imports.cliWorkouts, { memberId: childId, workouts: many, first: true })).rejects.toThrow(`Send at most ${IMPORT_BATCH} Workouts at a time`);
    await t.run(async (ctx) => ctx.db.delete("members", childId));
    await expect(t.mutation(internal.imports.cliWorkouts, { memberId: childId, workouts: [], first: true })).rejects.toThrow("That Member is no longer in the Family");
  });

  it("starts StrongLifts where the planner left it, as the page does", async () => {
    const { t, asParent, childId } = await setup();
    await t.mutation(internal.imports.cliWorkouts, { memberId: childId, workouts: [strongLift("10", NOW - 3 * DAY)], first: true });
    expect(await t.mutation(internal.imports.cliProgram, { memberId: childId, program: carried })).toEqual({ leftOut: ["squat on the tonal at 120 lb"] });
    const program = (await asParent.query(api.programs.get, { memberId: childId }))!;
    expect(program.next.exercises.map((e) => [e.key, e.weight, e.failures])).toEqual([
      ["squat", 230, 1],
      ["bench", 150, 0],
      ["row", 45, 0],
    ]);
    await expect(t.mutation(internal.imports.cliProgram, { memberId: childId, program: carried })).rejects.toThrow("Sam already follows StrongLifts 5×5; stop it first");
  });

  it("checks what StrongLifts would carry over, and refuses as cliProgram would, without starting it", async () => {
    const { t, asParent, childId } = await setup();
    expect(await t.query(internal.imports.cliCheckProgram, { memberId: childId, program: carried })).toEqual({ leftOut: ["squat on the tonal at 120 lb"] });
    expect(await asParent.query(api.programs.get, { memberId: childId })).toBeNull();
    const deload = { ...carried, weights: [{ exercise: "squat", equipment: "barbell", weightLb: 230, failures: 3 }] };
    await expect(t.query(internal.imports.cliCheckProgram, { memberId: childId, program: deload })).rejects.toThrow("Misses in a row are a whole number from 0 to 2");
    await expect(t.query(internal.imports.cliCheckProgram, { memberId: childId, program: { ...carried, nextKey: "C" } })).rejects.toThrow("StrongLifts 5×5 has no workout C");
    await t.mutation(internal.imports.cliProgram, { memberId: childId, program: carried });
    await expect(t.query(internal.imports.cliCheckProgram, { memberId: childId, program: carried })).rejects.toThrow("Sam already follows StrongLifts 5×5; stop it first");
  });
});
