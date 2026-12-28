import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { Caller } from "./lib/access";
import { programWorkoutMoved } from "./lib/programs";
import { applyOrPropose } from "./lib/proposals";
import { KG_PER_LB } from "./lib/trainingRules";
import { familyWithParentAndChild, newTest } from "./test.setup";

const NOW = new Date("2026-12-20T12:00:00Z").getTime();
const MINUTE = 60 * 1000;
const SQUAT = "lib:Barbell_Squat";
const BENCH = "lib:Barbell_Bench_Press_-_Medium_Grip";
const ROW = "lib:Bent_Over_Barbell_Row";
const PRESS = "lib:Standing_Military_Press";
const DEADLIFT = "lib:Barbell_Deadlift";

const lb = (pounds: number) => Math.round(pounds * KG_PER_LB * 1000) / 1000;
const sets = (count: number, reps: number, pounds: number) => Array.from({ length: count }, () => ({ kind: "normal" as const, reps, weightKg: lb(pounds), done: true }));

// A StrongLifts session done in full at the weights given, in pounds.
const session = (memberId: Id<"members">, workoutKey: "A" | "B", weights: Record<string, number>, at: number, reps = 5) => ({
  memberId,
  at,
  title: `StrongLift ${workoutKey}`,
  program: { id: "stronglifts" as const, workoutKey },
  exercises:
    workoutKey === "A"
      ? [
          { exerciseId: SQUAT, sets: sets(5, reps, weights.squat) },
          { exerciseId: BENCH, sets: sets(5, 5, weights.bench) },
          { exerciseId: ROW, sets: sets(5, 5, weights.row) },
        ]
      : [
          { exerciseId: SQUAT, sets: sets(5, reps, weights.squat) },
          { exerciseId: PRESS, sets: sets(5, 5, weights.press) },
          { exerciseId: DEADLIFT, sets: sets(1, 5, weights.deadlift) },
        ],
});

async function setup() {
  const t = newTest();
  return { t, ...(await familyWithParentAndChild(t)) };
}

type T = Awaited<ReturnType<typeof setup>>["t"];
const activity = (t: T) => t.run(async (ctx) => (await ctx.db.query("activity").collect()).map((a) => [a.action, a.summary]));
const weightsOf = (exercises: { key: string; weight: number }[]) => Object.fromEntries(exercises.map((l) => [l.key, l.weight]));

// Each step a minute on, so a Workout is logged after the Enrollment it counts for.
let clock = NOW;
const tick = () => {
  clock += MINUTE;
  vi.setSystemTime(clock);
  return clock;
};

beforeEach(() => {
  clock = NOW;
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Programs", () => {
  it("start at the empty bar, and move up with each session done in full", async () => {
    const { t, asChild, childId } = await setup();
    expect(await asChild.query(api.programs.get, { memberId: childId })).toBeNull();
    expect(await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" })).toEqual({ status: "applied" });

    const first = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(first.next.title).toBe("StrongLift A");
    expect(weightsOf(first.next.exercises)).toEqual({ squat: 45, bench: 45, row: 45 });
    expect(first.next.exercises[0]).toMatchObject({ sets: 5, reps: 5, plates: "the empty bar", warmUps: [] });

    tick();
    await asChild.mutation(api.workouts.add, session(childId, "A", { squat: 45, bench: 45, row: 45 }, tick()));
    const second = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(second.next.title).toBe("StrongLift B");
    expect(weightsOf(second.next.exercises)).toEqual({ squat: 50, press: 45, deadlift: 95 });
    expect(second.recent).toEqual([
      expect.objectContaining({
        workoutKey: "A",
        exercises: [
          { key: "squat", equipment: "barbell", outcome: "success", from: 45, to: 50 },
          { key: "bench", equipment: "barbell", outcome: "success", from: 45, to: 50 },
          { key: "row", equipment: "barbell", outcome: "success", from: 45, to: 50 },
        ],
      }),
    ]);
    expect((await activity(t))[0]).toEqual(["program.started", "StrongLifts 5×5 (Sam)"]);
  });

  it("hold a missed weight, take 10% off on the third miss, and follow an edited or deleted Workout", async () => {
    const { asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb", weights: [{ exercise: "squat", weight: 200 }] });
    tick();
    const missed = (key: "A" | "B") => session(childId, key, { squat: 200, bench: 45, row: 45, press: 45, deadlift: 95 }, tick(), 4);
    await asChild.mutation(api.workouts.add, missed("A"));
    await asChild.mutation(api.workouts.add, missed("B"));
    const squat = async () => (await asChild.query(api.programs.get, { memberId: childId }))!.next.exercises.find((l) => l.key === "squat")!;
    expect(await squat()).toMatchObject({ weight: 200, failures: 2 });
    await asChild.mutation(api.workouts.add, missed("A"));
    expect(await squat()).toMatchObject({ weight: 180, failures: 0 });

    // The third miss was in fact done in full.
    const page = await asChild.query(api.workouts.list, { memberId: childId, paginationOpts: { numItems: 30, cursor: null } });
    const third = page.page[0];
    const { _id, memberName: _, version, ...fields } = third;
    await asChild.mutation(api.workouts.edit, {
      ...fields,
      exercises: session(childId, "A", { squat: 200, bench: 45, row: 45 }, third.at).exercises,
      workoutId: _id,
      version,
    });
    expect(await squat()).toMatchObject({ weight: 205, failures: 0 });

    await asChild.mutation(api.workouts.remove, { memberId: childId, workoutId: _id, version: version + 1 });
    expect(await squat()).toMatchObject({ weight: 200, failures: 2 });
    expect((await asChild.query(api.programs.get, { memberId: childId }))!.next.title).toBe("StrongLift A");
  });

  it("carry the state forward when weights, warm-ups or the next workout change", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "kg", warmUps: false });
    tick();
    await asChild.mutation(api.workouts.add, {
      memberId: childId,
      at: tick(),
      title: "StrongLift A",
      program: { id: "stronglifts", workoutKey: "A" },
      exercises: [{ exerciseId: SQUAT, sets: Array.from({ length: 5 }, () => ({ kind: "normal" as const, reps: 5, weightKg: 20, done: true })) }],
    });
    const before = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(before.next.title).toBe("StrongLift B");
    const v = before.version;

    expect(await asChild.mutation(api.programs.change, { memberId: childId, version: v, weights: [{ exercise: "deadlift", weight: 61 }], warmUps: true, nextKey: "A" })).toEqual({ status: "applied" });
    tick();
    const after = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(after).toMatchObject({ version: v + 1, warmUps: true, next: { title: "StrongLift A" } });
    // The squat's step carried forward; the deadlift rounds to the Program's 2.5 kg.
    expect(weightsOf(after.next.exercises)).toEqual({ squat: 22.5, bench: 20, row: 20 });
    // Every Exercise's, those of the other workout too.
    expect(after.weights).toEqual([
      { key: "squat", name: "Squat", weight: 22.5 },
      { key: "bench", name: "Bench press", weight: 20 },
      { key: "row", name: "Barbell row", weight: 20 },
      { key: "press", name: "Overhead press", weight: 20 },
      { key: "deadlift", name: "Deadlift", weight: 60 },
    ]);
    await asChild.mutation(api.programs.change, { memberId: childId, version: v + 1, nextKey: "B" });
    expect(weightsOf((await asChild.query(api.programs.get, { memberId: childId }))!.next.exercises)).toEqual({ squat: 22.5, press: 20, deadlift: 60 });

    await expect(asChild.mutation(api.programs.change, { memberId: childId, version: v, nextKey: "A" })).rejects.toMatchObject({ data: "The StrongLifts 5×5 changed since; look at it again" });
    await expect(asChild.mutation(api.programs.change, { memberId: childId, version: v + 2 })).rejects.toMatchObject({ data: "Say what to change" });
    await expect(asChild.mutation(api.programs.change, { memberId: childId, version: v + 2, weights: [{ exercise: "curl", weight: 10 }] })).rejects.toMatchObject({
      data: "StrongLifts 5×5 has no curl; its Exercises are squat, bench, row, press, deadlift",
    });
    expect((await activity(t)).filter(([a]) => a === "program.changed")).toEqual([
      ["program.changed", "StrongLifts 5×5 (Sam): Deadlift at 60 kg, next is StrongLift A, warm-ups on"],
      ["program.changed", "StrongLifts 5×5 (Sam): next is StrongLift B"],
    ]);
  });

  it("plan warm-ups and plates for a barbell", async () => {
    const { asParent, parentId } = await setup();
    await asParent.mutation(api.programs.start, { memberId: parentId, programId: "stronglifts", unit: "lb", weights: [{ exercise: "squat", weight: 135 }] });
    const squat = (await asParent.query(api.programs.get, { memberId: parentId }))!.next.exercises[0];
    expect(squat).toMatchObject({ weight: 135, plates: "45 lb a side", warmUps: [{ weight: 45, reps: 5 }, { weight: 45, reps: 5 }, { weight: 90, reps: 2 }] });
  });

  it("are one at a time, and stop without touching the Workouts", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    await expect(asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" })).rejects.toMatchObject({
      data: "That Member already follows StrongLifts 5×5; stop it first",
    });
    tick();
    await asChild.mutation(api.workouts.add, session(childId, "A", { squat: 45, bench: 45, row: 45 }, tick()));
    const { version } = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(await asChild.mutation(api.programs.stop, { memberId: childId, version })).toEqual({ status: "applied" });
    expect(await asChild.query(api.programs.get, { memberId: childId })).toBeNull();
    expect(await t.run(async (ctx) => (await ctx.db.query("workouts").collect()).length)).toBe(1);
    expect((await activity(t)).at(-1)).toEqual(["program.stopped", "StrongLifts 5×5 (Sam)"]);
  });

  it("wait as a Proposal when a Child starts, changes or stops someone else's", async () => {
    const { asParent, asChild, parentId } = await setup();
    expect((await asChild.mutation(api.programs.start, { memberId: parentId, programId: "stronglifts", unit: "lb" })).status).toBe("proposed");
    await asParent.mutation(api.programs.start, { memberId: parentId, programId: "stronglifts", unit: "lb" });
    // Shown as the Program will load it.
    const { version } = (await asChild.query(api.programs.get, { memberId: parentId }))!;
    expect((await asChild.mutation(api.programs.change, { memberId: parentId, version, weights: [{ exercise: "squat", weight: 101 }] })).status).toBe("proposed");
    expect((await asChild.mutation(api.programs.stop, { memberId: parentId, version })).status).toBe("proposed");
    expect((await asParent.query(api.proposals.pending, {})).entries.map((e) => e.summary)).toEqual([
      "Start StrongLifts 5×5 for Pat",
      "Change StrongLifts 5×5 for Pat: Squat at 100 lb",
      "Stop StrongLifts 5×5 for Pat",
    ]);
  });

  it("never apply a request made for a Program since stopped to the one started after it", async () => {
    const { asParent, asChild, parentId } = await setup();
    await asParent.mutation(api.programs.start, { memberId: parentId, programId: "stronglifts", unit: "lb" });
    const first = (await asParent.query(api.programs.get, { memberId: parentId }))!.version;
    expect((await asChild.mutation(api.programs.stop, { memberId: parentId, version: first })).status).toBe("proposed");
    await asParent.mutation(api.programs.stop, { memberId: parentId, version: first });
    tick();
    await asParent.mutation(api.programs.start, { memberId: parentId, programId: "stronglifts", unit: "lb", weights: [{ exercise: "squat", weight: 135 }] });
    await expect(asParent.mutation(api.programs.change, { memberId: parentId, version: first, nextKey: "B" })).rejects.toMatchObject({ data: "The StrongLifts 5×5 changed since; look at it again" });
    const [stop] = (await asParent.query(api.proposals.pending, {})).entries;
    await expect(asParent.mutation(api.proposals.decide, { proposalId: stop._id, approve: true })).rejects.toMatchObject({ data: "The StrongLifts 5×5 changed since; look at it again" });
    expect(await asParent.query(api.programs.get, { memberId: parentId })).not.toBeNull();
  });

  it("leave out a Workout done days before the weights were set, though logged after", async () => {
    const { asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    const saturday = NOW - 2 * 24 * 60 * MINUTE;
    tick();
    const { version } = (await asChild.query(api.programs.get, { memberId: childId }))!;
    await asChild.mutation(api.programs.change, { memberId: childId, version, weights: [{ exercise: "squat", weight: 220 }] });
    tick();
    // Saturday's session, logged after the change.
    await asChild.mutation(api.workouts.add, session(childId, "A", { squat: 180, bench: 45, row: 45 }, saturday));
    const program = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(program.next.title).toBe("StrongLift A");
    expect(weightsOf(program.next.exercises)).toEqual({ squat: 220, bench: 45, row: 45 });
  });

  it("keep counting the Workouts since when only warm-ups change", async () => {
    const { asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    tick();
    await asChild.mutation(api.workouts.add, session(childId, "A", { squat: 45, bench: 45, row: 45 }, tick(), 4));
    const started = (await asChild.query(api.programs.get, { memberId: childId }))!.version;
    await asChild.mutation(api.programs.change, { memberId: childId, version: started, warmUps: false });
    tick();
    const page = await asChild.query(api.workouts.list, { memberId: childId, paginationOpts: { numItems: 30, cursor: null } });
    const { _id, memberName: _, version, ...fields } = page.page[0];
    // The miss was in fact done in full.
    await asChild.mutation(api.workouts.edit, { ...fields, exercises: session(childId, "A", { squat: 45, bench: 45, row: 45 }, fields.at).exercises, workoutId: _id, version });
    const program = (await asChild.query(api.programs.get, { memberId: childId }))!;
    // One for the warm-ups, one for the edited Program Workout.
    expect(program).toMatchObject({ warmUps: false, version: started + 2, next: { title: "StrongLift B" } });
    expect(program.next.exercises[0]).toMatchObject({ key: "squat", weight: 50, failures: 0 });
    expect(program.recent).toHaveLength(1);
  });

  it("refuse a weight below the empty bar", async () => {
    const { asChild, childId } = await setup();
    await expect(asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "kg", weights: [{ exercise: "squat", weight: 5 }] })).rejects.toMatchObject({
      data: "The weight for Squat is from 20 to 1000 kg",
    });
  });

  it("end when the Member leaves the Family", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    await asParent.mutation(api.members.remove, { memberId: childId });
    expect(await t.run(async (ctx) => (await ctx.db.query("enrollments").collect()).length)).toBe(0);
  });

  it("refuse a change proposed before a Program Workout was logged, changed or deleted", async () => {
    const { asParent, asChild, parentId } = await setup();
    await asParent.mutation(api.programs.start, { memberId: parentId, programId: "stronglifts", unit: "lb" });
    const { version } = (await asChild.query(api.programs.get, { memberId: parentId }))!;
    // The Child proposes B next while A is next.
    expect((await asChild.mutation(api.programs.change, { memberId: parentId, version, nextKey: "B" })).status).toBe("proposed");
    tick();
    // Before deciding, the Parent logs A, so B is next on its own.
    await asParent.mutation(api.workouts.add, session(parentId, "A", { squat: 45, bench: 45, row: 45 }, tick()));
    const moved = (await asParent.query(api.programs.get, { memberId: parentId }))!;
    expect(moved).toMatchObject({ version: version + 1, next: { title: "StrongLift B" } });
    const [proposal] = (await asParent.query(api.proposals.pending, {})).entries;
    await expect(asParent.mutation(api.proposals.decide, { proposalId: proposal._id, approve: true })).rejects.toMatchObject({
      data: "The StrongLifts 5×5 changed since; look at it again",
    });
    expect((await asParent.query(api.programs.get, { memberId: parentId }))!.next.title).toBe("StrongLift B");

    // Changing or deleting a Program Workout moves it too; a Workout outside the Program does not.
    const [logged] = (await asParent.query(api.workouts.list, { memberId: parentId, paginationOpts: { numItems: 30, cursor: null } })).page;
    const { _id, memberName: _, version: workoutVersion, ...fields } = logged;
    const exercises = fields.exercises.map(({ name: __, ...e }) => e);
    await asParent.mutation(api.workouts.edit, { ...fields, exercises, title: "StrongLift A, heavy", workoutId: _id, version: workoutVersion });
    expect((await asParent.query(api.programs.get, { memberId: parentId }))!.version).toBe(version + 2);
    await asParent.mutation(api.workouts.add, { memberId: parentId, at: tick(), title: "Run", exercises: [] });
    expect((await asParent.query(api.programs.get, { memberId: parentId }))!.version).toBe(version + 2);
    await asParent.mutation(api.workouts.remove, { memberId: parentId, workoutId: _id, version: workoutVersion + 1 });
    expect((await asParent.query(api.programs.get, { memberId: parentId }))!.version).toBe(version + 3);
  });

  it("carry older Workouts into the baseline as they pile up, so the Program stays readable", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    tick();
    // Years of sessions, missed so the weights stay put, written straight in.
    await t.run(async (ctx) => {
      for (let i = 0; i < 1000; i++) {
        const key = i % 2 === 0 ? "A" : "B";
        const s = session(childId, key, { squat: 45, bench: 45, row: 45, press: 45, deadlift: 95 }, NOW + (i + 1) * MINUTE, 4);
        await ctx.db.insert("workouts", { ...s, exercises: s.exercises.map((e) => ({ ...e, name: e.exerciseId })), version: 1 });
      }
    });
    clock = NOW + 2000 * MINUTE;
    vi.setSystemTime(clock);
    const before = (await asChild.query(api.programs.get, { memberId: childId }))!;
    // A Program Workout that moves nothing: none of its Exercises is A's.
    await asChild.mutation(api.workouts.add, { memberId: childId, at: tick(), title: "StrongLift A", program: { id: "stronglifts", workoutKey: "A" }, exercises: [{ exerciseId: DEADLIFT, sets: sets(1, 5, 95) }] });
    const after = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(after.next).toEqual(before.next);
    expect(after.recent).toEqual(before.recent);
    // The Workouts replayed since the baseline are back under the limit.
    const enrollment = await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    const since = await t.run(async (ctx) =>
      ctx.db
        .query("workouts")
        .withIndex("by_member_program", (q) => q.eq("memberId", childId).eq("program.id", "stronglifts").gt("_creationTime", enrollment.since))
        .collect(),
    );
    expect(since.length).toBeLessThanOrEqual(1000);
    expect(since.length).toBeGreaterThanOrEqual(20);
  });

  it("read no other Workout when one that was in the Program changes or goes, and carry forward when one more is in it", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    await t.run(async (ctx) => {
      for (let i = 0; i < 101; i++) {
        const s = session(childId, i % 2 === 0 ? "A" : "B", { squat: 45, bench: 45, row: 65, press: 45, deadlift: 95 }, NOW + (i + 1) * MINUTE, 4);
        await ctx.db.insert("workouts", { ...s, exercises: s.exercises.map((e) => ({ ...e, name: e.exerciseId })), version: 1 });
      }
    });
    clock = NOW + 200 * MINUTE;
    vi.setSystemTime(clock);
    await asChild.mutation(api.workouts.add, { memberId: childId, at: tick(), title: "Run", exercises: [] });
    const PROGRAM = "stronglifts";
    const read = async (was: string | undefined, is: string | undefined) =>
      await t.run(async (ctx) => {
        await programWorkoutMoved(ctx, childId, was, is);
        return (await ctx.meta.getTransactionMetrics()).bytesRead.used;
      });
    const enrollment = async () => await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    const { since, version } = await enrollment();
    expect(await read(PROGRAM, PROGRAM)).toBeLessThan(5_000);
    expect(await read(PROGRAM, undefined)).toBeLessThan(5_000);
    expect(await enrollment()).toMatchObject({ since, version: version + 2 });
    // The run becomes one of the Program: one more.
    const [run] = await t.run(async (ctx) => (await ctx.db.query("workouts").collect()).filter(({ title }) => title === "Run"));
    await asChild.mutation(api.workouts.edit, { memberId: childId, workoutId: run._id, version: run.version, at: run.at, title: "Run", exercises: [], program: { id: PROGRAM, workoutKey: "A" } });
    const carried = await enrollment();
    expect(carried.since).toBeGreaterThan(since);
    expect(carried.version).toBe(version + 3);
  });

  it("carry forward to the same weights and next workout as replaying every Workout, past one that does not count", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    const started = await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    // Sessions that progress, written straight in; the 86th was done before the Program started, so it does not count.
    const lifted: Record<string, number> = { squat: 45, bench: 45, row: 65, press: 45, deadlift: 95 };
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i++) {
        const key = i % 2 === 0 ? "A" : "B";
        const names = key === "A" ? ["squat", "bench", "row"] : ["squat", "press", "deadlift"];
        const at = i === 85 ? NOW - 30 * 24 * 60 * MINUTE : NOW + (i + 1) * 60 * MINUTE;
        const s = session(childId, key, Object.fromEntries(names.map((n) => [n, lifted[n]])), at, i % 7 === 3 ? 4 : 5);
        if (i !== 85) for (const n of names) lifted[n] += n === "deadlift" ? 10 : 5;
        await ctx.db.insert("workouts", { ...s, exercises: s.exercises.map((e) => ({ ...e, name: e.exerciseId })), version: 1 });
      }
    });
    clock = NOW + 200 * 60 * MINUTE;
    vi.setSystemTime(clock);
    await asChild.mutation(api.workouts.add, { ...session(childId, "A", { squat: lifted.squat, bench: lifted.bench, row: lifted.row }, tick()) });
    const carried = (await asChild.query(api.programs.get, { memberId: childId }))!;
    const enrollment = await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    expect(enrollment.countsFrom).toBe(NOW + 80 * 60 * MINUTE + 1);

    // The same Enrollment replayed over all of them, from the start.
    await t.run(async (ctx) => {
      await ctx.db.patch("enrollments", enrollment._id, { baseline: started.baseline, lastKey: started.lastKey, since: started.since, countsFrom: undefined });
    });
    const replayed = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(carried.next).toEqual(replayed.next);
  });

  it("keep counting a Workout logged late past the 1000 a carry reads, though it was done among those carried", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    const started = await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    const late = await t.run(async (ctx) => {
      const insert = async (s: ReturnType<typeof session>) =>
        await ctx.db.insert("workouts", { ...s, exercises: s.exercises.map((e) => ({ ...e, name: e.exerciseId })), version: 1 });
      for (let i = 0; i < 1001; i++) await insert(session(childId, i % 2 === 0 ? "A" : "B", { squat: 45, bench: 45, row: 65, press: 45, deadlift: 95 }, NOW + (i + 1) * MINUTE));
      // Logged after them all, done in the middle of them.
      return await ctx.db.get("workouts", await insert(session(childId, "A", { squat: 45, bench: 45, row: 65 }, NOW + 500 * MINUTE)));
    });
    clock = NOW + 2000 * MINUTE;
    tick();
    await asChild.mutation(api.workouts.add, session(childId, "A", { squat: 45, bench: 45, row: 65 }, clock));
    const enrollment = await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    expect(late!._creationTime).toBeGreaterThan(enrollment.since);
    expect(late!.at).toBeGreaterThanOrEqual(enrollment.countsFrom!);
    expect(enrollment.countsFrom).toBe(started.since - 6 * 60 * MINUTE);
    await expect(asChild.query(api.programs.get, { memberId: childId })).resolves.toBeTruthy();
  });

  it("stop offering to put back an Agent's edit once its Workout goes into the baseline", async () => {
    const { t, asChild, asParent, childId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "training", level: "act" });
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    await asChild.mutation(api.workouts.add, session(childId, "A", { squat: 45, bench: 45, row: 65 }, tick()));
    const first = await t.run(async (ctx) => (await ctx.db.query("workouts").collect())[0]);
    await t.run(async (ctx) => {
      const agent: Caller = { kind: "agent", member: (await ctx.db.get("members", childId))! };
      const { _id, _creationTime, exercises, source: _s, version, ...rest } = first;
      await applyOrPropose(ctx, agent, "workout.edit", { ...rest, exercises: exercises.map(({ name: _n, ...e }) => e), title: "Heavier", workoutId: _id, version });
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i++) {
        const s = session(childId, i % 2 === 0 ? "B" : "A", { squat: 45, bench: 45, row: 65, press: 45, deadlift: 95 }, NOW + (i + 10) * 60 * MINUTE);
        await ctx.db.insert("workouts", { ...s, exercises: s.exercises.map((e) => ({ ...e, name: e.exerciseId })), version: 1 });
      }
    });
    clock = NOW + 200 * 60 * MINUTE;
    await asChild.mutation(api.workouts.add, session(childId, "B", { squat: 45, press: 45, deadlift: 95 }, tick()));
    expect((await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0])).countsFrom).toBeDefined();
    expect(await t.run(async (ctx) => ctx.db.query("earlierVersions").collect())).toEqual([]);
    expect((await asParent.query(api.activity.recent, {})).some((e) => e.canPutBack)).toBe(false);
  });

  it("carry forward Workouts done long before the Program without making them count", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.programs.start, { memberId: childId, programId: "stronglifts", unit: "lb" });
    const started = await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    const before = (await asChild.query(api.programs.get, { memberId: childId }))!;
    // A year of old sessions, logged after the start, heavy enough to move it if they counted.
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i++) {
        const s = session(childId, i % 2 === 0 ? "A" : "B", { squat: 300, bench: 200, row: 200, press: 150, deadlift: 400 }, NOW - (400 - i) * 24 * 60 * MINUTE);
        await ctx.db.insert("workouts", { ...s, exercises: s.exercises.map((e) => ({ ...e, name: e.exerciseId })), version: 1 });
      }
    });
    tick();
    await asChild.mutation(api.workouts.add, { ...session(childId, "A", { squat: 45, bench: 45, row: 65 }, NOW - 380 * 24 * 60 * MINUTE) });
    const after = (await asChild.query(api.programs.get, { memberId: childId }))!;
    expect(after.next).toEqual(before.next);
    const enrollment = await t.run(async (ctx) => (await ctx.db.query("enrollments").collect())[0]);
    expect(enrollment.countsFrom).toBe(started.since - 6 * 60 * MINUTE);
  });

  it("refuse a Workout tagged with a workout the Program lacks", async () => {
    const { asChild, childId } = await setup();
    await expect(
      asChild.mutation(api.workouts.add, { ...session(childId, "A", { squat: 45, bench: 45, row: 45 }, NOW - MINUTE), program: { id: "stronglifts", workoutKey: "C" } }),
    ).rejects.toMatchObject({ data: "A StrongLifts 5×5 workout is one of A, B" });
  });
});
