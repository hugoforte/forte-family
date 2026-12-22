import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { Caller } from "./lib/access";
import { applyOrPropose } from "./lib/proposals";
import { familyWithParentAndChild, newTest } from "./test.setup";

const NOW = new Date("2026-12-20T12:00:00Z").getTime();
const HOUR = 60 * 60 * 1000;
const SQUAT = "lib:Barbell_Squat";
const BENCH = "lib:Barbell_Bench_Press_-_Medium_Grip";

const set = (reps: number, weightKg: number) => ({ kind: "normal" as const, reps, weightKg, done: true });
const legDay = (memberId: Id<"members">) => ({
  memberId,
  at: NOW - HOUR,
  title: "Leg day",
  notes: "Felt strong",
  exercises: [
    { exerciseId: SQUAT, equipment: "barbell", sets: [set(5, 60), set(5, 60)] },
    { exerciseId: BENCH, equipment: "barbell", sets: [set(8, 40)] },
  ],
});
const feedCat = { title: "Feed the cat", points: 5, repeats: "never" as const, timeZone: "UTC" };

async function setup() {
  const t = newTest();
  const f = await familyWithParentAndChild(t);
  // A Child's Agent at Act in Training, and the Parent's Agent at Act in Chores and Rewards.
  await f.asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: f.childId }, area: "training", level: "act" });
  await f.asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: f.parentId }, area: "choresAndRewards", level: "act" });
  return { t, ...f };
}

type T = Awaited<ReturnType<typeof setup>>["t"];

const asAgent = (t: T, memberId: Id<"members">, kind: string, args: unknown) =>
  t.run(async (ctx) => {
    const agent: Caller = { kind: "agent", member: (await ctx.db.get("members", memberId))! };
    return await applyOrPropose(ctx, agent, kind, args);
  });

const onlyWorkout = (t: T) => t.run(async (ctx) => (await ctx.db.query("workouts").collect())[0]);
const onlyChore = (t: T) => t.run(async (ctx) => (await ctx.db.query("chores").collect())[0]);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("putting back an Agent's edit", () => {
  it("brings back a Workout an Agent emptied, and records it", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asChild.mutation(api.workouts.add, legDay(childId));
    const before = await onlyWorkout(t);
    // The Agent's edit applies at once, and empties the Workout.
    expect(await asAgent(t, childId, "workout.edit", { ...legDay(childId), notes: undefined, exercises: [{ exerciseId: SQUAT, sets: [] }], workoutId: before._id, version: 1 })).toEqual({
      status: "applied",
    });
    expect((await onlyWorkout(t)).exercises).toHaveLength(1);

    const entry = (await asParent.query(api.activity.recent, {})).find((e) => e.action === "workout.changed")!;
    expect(entry).toMatchObject({ proposer: "agent", canPutBack: true });
    await asParent.mutation(api.activity.putBack, { activityId: entry._id });

    expect(await onlyWorkout(t)).toMatchObject({ title: "Leg day", notes: "Felt strong", exercises: before.exercises, version: 3 });
    const recent = await asParent.query(api.activity.recent, {});
    expect(recent[0]).toMatchObject({ action: "workout.putBack", actorName: "Pat", subjectName: "Sam", summary: "Leg day (Sam, Dec 20, 2 Exercises, 3 Sets)" });
    expect(recent.find((e) => e._id === entry._id)?.canPutBack).toBeFalsy();
  });

  it("brings back a Chore an Agent changed", async () => {
    const { t, asParent, parentId } = await setup();
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    expect(await asAgent(t, parentId, "chore.edit", { ...feedCat, title: "x", points: 1000, choreId: chore._id, version: 1 })).toEqual({ status: "applied" });
    const entry = (await asParent.query(api.activity.recent, {})).find((e) => e.action === "chore.changed")!;
    expect(entry.canPutBack).toBe(true);
    await asParent.mutation(api.activity.putBack, { activityId: entry._id });
    expect(await onlyChore(t)).toMatchObject({ title: "Feed the cat", points: 5, version: 3 });
    expect((await asParent.query(api.activity.recent, {}))[0]).toMatchObject({ action: "chore.putBack", summary: "Feed the cat (5 Points, for any Child)" });
  });

  it("refuses once the record changed again, and keeps nothing to put back for a Member's own edit", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asChild.mutation(api.workouts.add, legDay(childId));
    const w = await onlyWorkout(t);
    await asAgent(t, childId, "workout.edit", { ...legDay(childId), title: "Legs", workoutId: w._id, version: 1 });
    const agentEntry = (await asParent.query(api.activity.recent, {})).find((e) => e.action === "workout.changed")!;
    await asChild.mutation(api.workouts.edit, { ...legDay(childId), title: "Leg day 2", workoutId: w._id, version: 2 });

    const entries = (await asParent.query(api.activity.recent, {})).filter((e) => e.action === "workout.changed");
    expect(entries.map((e) => [e.proposer, e.canPutBack ?? false])).toEqual([
      ["member", false],
      ["agent", false],
    ]);
    await expect(asParent.mutation(api.activity.putBack, { activityId: agentEntry._id })).rejects.toMatchObject({ data: "That change can no longer be put back" });
    expect(await onlyWorkout(t)).toMatchObject({ title: "Leg day 2", version: 3 });
  });

  it("keeps the Workout as it was before an Agent's first edit through its later ones", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asChild.mutation(api.workouts.add, legDay(childId));
    const before = await onlyWorkout(t);
    const agentChange = (args: Record<string, unknown>) =>
      t.mutation(internal.mcpTraining.changeWorkout, { workosUserId: "user_child", arguments: JSON.stringify({ workoutId: before._id, ...args }) });
    // The Agent empties the Workout, then edits it again.
    await agentChange({ version: 1, exercises: [{ exerciseId: SQUAT, sets: [] }], notes: null });
    await agentChange({ version: 2, title: "Legs." });

    const edits = (await asParent.query(api.activity.recent, {})).filter((e) => e.action === "workout.changed");
    expect(edits.map((e) => e.canPutBack ?? false)).toEqual([true, false]);
    await asParent.mutation(api.activity.putBack, { activityId: edits[0]._id });
    expect(await onlyWorkout(t)).toMatchObject({ title: "Leg day", notes: "Felt strong", exercises: before.exercises, version: 4 });
  });

  it("lists an Agent's edit to put back past the newest 100 changes", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asChild.mutation(api.workouts.add, legDay(childId));
    const w = await onlyWorkout(t);
    await asAgent(t, childId, "workout.edit", { ...legDay(childId), title: "Legs", workoutId: w._id, version: 1 });
    for (let i = 0; i < 100; i++) await asChild.mutation(api.workouts.add, { ...legDay(childId), title: `Run ${i}` });
    const recent = await asParent.query(api.activity.recent, {});
    expect(recent).toHaveLength(101);
    expect(recent[100]).toMatchObject({ action: "workout.changed", canPutBack: true });
  });

  it("lists an older Agent's edit to put back though the newest 100 hold 50 more", async () => {
    const { t, asParent, asChild, childId } = await setup();
    for (let i = 0; i < 51; i++) {
      await asChild.mutation(api.workouts.add, { ...legDay(childId), title: `Run ${i}` });
      const w = await t.run(async (ctx) => (await ctx.db.query("workouts").order("desc").take(1))[0]);
      await asAgent(t, childId, "workout.edit", { ...legDay(childId), title: `Run ${i}.`, workoutId: w._id, version: 1 });
    }
    const recent = await asParent.query(api.activity.recent, {});
    expect(recent.filter((e) => e.canPutBack)).toHaveLength(51);
    expect(recent.at(-1)).toMatchObject({ action: "workout.changed", summary: expect.stringContaining("Run 0.") });
  });

  it("keeps nothing to put back once a Member marks the Chore done, sends it back or gives it to another", async () => {
    const { t, asParent, asChild, parentId, childId } = await setup();
    const robinId = await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    const agentEdit = async (version: number) => {
      await asAgent(t, parentId, "chore.edit", { ...feedCat, points: 7 + version, choreId: chore._id, version });
      return (await asParent.query(api.activity.recent, {})).find((e) => e.action === "chore.changed" && e.canPutBack)!;
    };
    const kept = () => t.run(async (ctx) => ctx.db.query("earlierVersions").collect());

    await agentEdit(1);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    expect(await kept()).toEqual([]);
    await agentEdit(2);
    await asParent.mutation(api.chores.sendBack, { choreId: chore._id });
    expect(await kept()).toEqual([]);
    await agentEdit(3);
    await asParent.mutation(api.chores.edit, { ...feedCat, points: 10, choreId: chore._id, version: 4, assigneeId: robinId });
    expect(await kept()).toEqual([]);
  });

  it("keeps nothing to put back once a Parent confirms the Chore", async () => {
    const { t, asParent, asChild, parentId, childId } = await setup();
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    await asAgent(t, parentId, "chore.edit", { ...feedCat, points: 7, choreId: chore._id, version: 1 });
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    expect(await t.run(async (ctx) => ctx.db.query("earlierVersions").collect())).toEqual([]);
    expect((await asParent.query(api.activity.recent, {})).some((e) => e.canPutBack)).toBe(false);
  });

  it("says a deleted record is gone, and lets only a Parent put back", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asChild.mutation(api.workouts.add, legDay(childId));
    const w = await onlyWorkout(t);
    await asAgent(t, childId, "workout.edit", { ...legDay(childId), title: "Legs", workoutId: w._id, version: 1 });
    const entry = (await asParent.query(api.activity.recent, {})).find((e) => e.action === "workout.changed")!;
    await expect(asChild.mutation(api.activity.putBack, { activityId: entry._id })).rejects.toThrow("Only a Parent can do this");
    await asChild.mutation(api.workouts.remove, { memberId: childId, workoutId: w._id, version: 2 });
    await expect(asParent.mutation(api.activity.putBack, { activityId: entry._id })).rejects.toMatchObject({ data: "That change can no longer be put back" });
    expect(await t.run(async (ctx) => ctx.db.query("earlierVersions").collect())).toEqual([]);
  });
});
