import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { libraryType, LIBRARY } from "./lib/exercises";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { PAGE } from "./workouts";

const NOW = new Date("2026-12-20T12:00:00Z").getTime();
const HOUR = 60 * 60 * 1000;
const SQUAT = "lib:Barbell_Squat";
const BENCH = "lib:Barbell_Bench_Press_-_Medium_Grip";
const FIRST = { paginationOpts: { numItems: PAGE, cursor: null } };

const set = (reps: number, weightKg: number) => ({ kind: "normal" as const, reps, weightKg, done: true });
const workout = (memberId: Id<"members">, over: Record<string, unknown> = {}) => ({
  memberId,
  at: NOW - HOUR,
  title: "Leg day",
  exercises: [{ exerciseId: SQUAT, equipment: "barbell", sets: [set(5, 60), set(5, 60)] }],
  ...over,
});

async function setup() {
  const t = newTest();
  return { t, ...(await familyWithParentAndChild(t)) };
}

type T = Awaited<ReturnType<typeof setup>>["t"];

const rows = (t: T) => t.run(async (ctx) => ctx.db.query("workouts").collect());
const activity = (t: T) => t.run(async (ctx) => (await ctx.db.query("activity").collect()).map((a) => [a.action, a.summary]));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Workouts", () => {
  it("are logged, read, changed and deleted by their Member, with the Exercises' names from the catalog", async () => {
    const { t, asChild, childId } = await setup();
    expect(await asChild.mutation(api.workouts.add, workout(childId))).toEqual({ status: "applied" });
    const [w] = (await asChild.query(api.workouts.list, FIRST)).page;
    expect(w).toMatchObject({ memberName: "Sam", title: "Leg day", version: 1, exercises: [{ exerciseId: SQUAT, name: "Barbell Squat", equipment: "barbell", sets: [set(5, 60), set(5, 60)] }] });

    const changed = { ...workout(childId), title: "Legs", exercises: [...workout(childId).exercises, { exerciseId: BENCH, sets: [set(8, 40)] }] };
    expect(await asChild.mutation(api.workouts.edit, { ...changed, workoutId: w._id, version: 1 })).toEqual({ status: "applied" });
    expect(await asChild.mutation(api.workouts.edit, { ...changed, workoutId: w._id, version: 2 })).toEqual({ status: "unchanged" });
    await expect(asChild.mutation(api.workouts.edit, { ...changed, title: "Old", workoutId: w._id, version: 1 })).rejects.toMatchObject({ data: "The Workout Legs changed since; look at it again" });
    expect((await rows(t))[0]).toMatchObject({ title: "Legs", version: 2 });

    expect(await asChild.mutation(api.workouts.remove, { memberId: childId, workoutId: w._id, version: 2 })).toEqual({ status: "applied" });
    expect(await rows(t)).toEqual([]);
    expect(await activity(t)).toEqual([
      ["workout.added", "Leg day (Sam, Dec 20, 1 Exercise, 2 Sets)"],
      ["workout.changed", "Legs (Sam, Dec 20, 2 Exercises, 3 Sets)"],
      ["workout.deleted", "Legs (Sam, Dec 20, 2 Exercises, 3 Sets)"],
    ]);
  });

  it("wait as a Proposal when a Child logs, changes or deletes someone else's", async () => {
    const { t, asParent, asChild, parentId } = await setup();
    expect((await asChild.mutation(api.workouts.add, workout(parentId))).status).toBe("proposed");
    expect(await rows(t)).toEqual([]);
    await asParent.mutation(api.workouts.add, workout(parentId));
    const [w] = await rows(t);
    expect((await asChild.mutation(api.workouts.edit, { ...workout(parentId), title: "Mine now", workoutId: w._id, version: 1 })).status).toBe("proposed");
    expect((await asChild.mutation(api.workouts.remove, { memberId: parentId, workoutId: w._id, version: 1 })).status).toBe("proposed");
    expect((await asParent.query(api.proposals.pending, {})).entries.map((e) => e.summary)).toEqual([
      "Log the Workout Leg day (Pat, Dec 20, 1 Exercise, 2 Sets)",
      "Change the Workout Mine now (Pat, Dec 20, 1 Exercise, 2 Sets)",
      "Delete the Workout Leg day (Pat, Dec 20, 1 Exercise, 2 Sets)",
    ]);
  });

  it("apply when a Parent approves the Proposal, as asked and checked again", async () => {
    const { t, asParent, asChild, parentId, childId } = await setup();
    const approve = async (text: string) => {
      const { entries } = await asParent.query(api.proposals.pending, {});
      await asParent.mutation(api.proposals.decide, { proposalId: entries.find((e) => e.summary.includes(text))!._id, approve: true });
    };
    await asChild.mutation(api.workouts.add, workout(parentId, { title: "For Pat" }));
    await approve("For Pat");
    const [w] = await rows(t);
    expect(w).toMatchObject({ memberId: parentId, title: "For Pat", version: 1, exercises: [{ name: "Barbell Squat" }] });
    await asChild.mutation(api.workouts.edit, { ...workout(parentId), title: "Pat's legs", workoutId: w._id, version: 1 });
    await approve("Pat's legs");
    expect((await rows(t))[0]).toMatchObject({ title: "Pat's legs", version: 2 });
    // Changed since it was proposed: the approval fails and the Proposal waits.
    await asChild.mutation(api.workouts.remove, { memberId: parentId, workoutId: w._id, version: 2 });
    await asParent.mutation(api.workouts.edit, { ...workout(parentId), title: "Mine", workoutId: w._id, version: 2 });
    await expect(approve("Delete the Workout")).rejects.toMatchObject({ data: "The Workout Mine changed since; look at it again" });
    await asChild.mutation(api.exercises.add, { name: "Box jump", type: "reps" });
    await approve("Box jump");
    const own = await t.run(async (ctx) => ctx.db.query("exercises").collect());
    expect(own).toMatchObject([{ name: "Box jump", type: "reps", createdById: childId }]);
    expect((await activity(t)).map(([action]) => action)).toEqual(expect.arrayContaining(["workout.added", "workout.changed", "exercise.added"]));
  });

  it("let a Parent log and change a Child's", async () => {
    const { t, asParent, childId } = await setup();
    expect(await asParent.mutation(api.workouts.add, workout(childId))).toEqual({ status: "applied" });
    const [w] = await rows(t);
    expect(await asParent.mutation(api.workouts.edit, { ...workout(childId), title: "Legs", workoutId: w._id, version: 1 })).toEqual({ status: "applied" });
  });

  it("refuse to move a Workout to another Member", async () => {
    const { t, asParent, childId, parentId } = await setup();
    await asParent.mutation(api.workouts.add, workout(childId));
    const [w] = await rows(t);
    await expect(asParent.mutation(api.workouts.edit, { ...workout(parentId), workoutId: w._id, version: 1 })).rejects.toMatchObject({ data: "The Workout Leg day is someone else's" });
    await expect(asParent.mutation(api.workouts.remove, { memberId: parentId, workoutId: w._id, version: 1 })).rejects.toMatchObject({ data: "The Workout Leg day is someone else's" });
  });

  it("refuse Exercises that are not in the catalog, and fields out of range", async () => {
    const { asChild, childId } = await setup();
    const refused = async (over: Record<string, unknown>, message: string) => {
      await expect(asChild.mutation(api.workouts.add, workout(childId, over))).rejects.toMatchObject({ data: message });
    };
    await refused({ exercises: [{ exerciseId: "lib:Nope", sets: [] }] }, "There is no Exercise lib:Nope");
    await refused({ exercises: [{ exerciseId: "custom:nope", sets: [] }] }, "There is no Exercise custom:nope");
    await refused({ title: " " }, "A Workout needs a title");
    await refused({ at: NOW + 2 * 24 * HOUR }, "That is not when the Workout was");
    await refused({ durationMin: 0 }, "A Workout's length in minutes is a whole number from 1 to 1440");
    await refused({ exercises: [{ exerciseId: SQUAT, sets: [{ ...set(5, 60), reps: 2.5 }] }] }, "A Set's reps is a whole number from 0 to 1000");
    await refused({ exercises: [{ exerciseId: SQUAT, sets: [{ ...set(5, 60), weightKg: -1 }] }] }, "A Set's weight in kg is from 0 to 1000");
    await refused({ exercises: Array.from({ length: 31 }, () => ({ exerciseId: SQUAT, sets: [] })) }, "A Workout has at most 30 Exercises");
    await refused({ exercises: [{ exerciseId: SQUAT, sets: Array.from({ length: 31 }, () => set(1, 1)) }] }, "An Exercise has at most 30 Sets");
    await refused({ timeZone: "Mars/Olympus" }, "That is not a time zone");
    // Three bytes a character: 31 notes of 1000 make about 93 KB.
    const long = "€".repeat(1000);
    await refused(
      { notes: long, exercises: Array.from({ length: 30 }, () => ({ exerciseId: SQUAT, notes: long, sets: [set(5, 60)] })) },
      "A Workout is at most 64 KB; split it in two or shorten its notes",
    );
  });

  it("say the day where they were done", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.workouts.add, workout(childId, { at: new Date("2026-12-19T23:30:00Z").getTime(), timeZone: "Europe/Stockholm" }));
    await asChild.mutation(api.workouts.add, workout(childId, { at: new Date("2026-12-19T23:30:00Z").getTime() }));
    expect((await activity(t)).map(([, summary]) => summary)).toEqual(['Leg day (Sam, Dec 20, 1 Exercise, 2 Sets)', 'Leg day (Sam, Dec 19, 1 Exercise, 2 Sets)']);
  });

  it("are read a page at a time, newest first, for one Member or everyone", async () => {
    const { asParent, childId, parentId } = await setup();
    for (let i = 0; i < PAGE + 2; i++) await asParent.mutation(api.workouts.add, workout(childId, { at: NOW - (i + 1) * HOUR, title: `W${i}` }));
    await asParent.mutation(api.workouts.add, workout(parentId, { at: NOW - 30 * 60_000, title: "Pat's" }));
    const first = await asParent.query(api.workouts.list, { memberId: childId, ...FIRST });
    expect(first.page.map((w) => w.title)).toEqual(Array.from({ length: PAGE }, (_, i) => `W${i}`));
    expect(first.isDone).toBe(false);
    const next = await asParent.query(api.workouts.list, { memberId: childId, paginationOpts: { numItems: PAGE, cursor: first.continueCursor } });
    expect(next).toMatchObject({ page: [{ title: `W${PAGE}` }, { title: `W${PAGE + 1}` }], isDone: true });
    expect((await asParent.query(api.workouts.list, FIRST)).page[0].title).toBe("Pat's");
  });

  it("that start in the same minute are neither skipped nor repeated at a page's edge", async () => {
    const { asParent, childId } = await setup();
    for (let i = 0; i < PAGE + 2; i++) await asParent.mutation(api.workouts.add, workout(childId, { title: `W${i}` }));
    const first = await asParent.query(api.workouts.list, FIRST);
    const next = await asParent.query(api.workouts.list, { paginationOpts: { numItems: PAGE, cursor: first.continueCursor } });
    expect(new Set([...first.page, ...next.page].map((w) => w.title)).size).toBe(PAGE + 2);
    // Asking for more than a page gets a page.
    expect((await asParent.query(api.workouts.list, { paginationOpts: { numItems: 500, cursor: null } })).page).toHaveLength(PAGE);
  });

  it("are hidden from a Member whose Access to Training is Off", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.workouts.add, workout(childId, { title: "Secret squats" }));
    const [w] = await rows(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "training", level: "off" });
    await expect(asChild.query(api.workouts.list, FIRST)).rejects.toThrow();
    await expect(asChild.mutation(api.workouts.add, workout(childId))).rejects.toThrow();
    // Not even a stale version gives the Workout's title away.
    const stale = asChild.mutation(api.workouts.edit, { ...workout(childId), workoutId: w._id, version: 9 });
    await expect(stale).rejects.toThrow();
    await expect(stale).rejects.not.toMatchObject({ data: expect.stringContaining("Secret squats") });
  });

  it("keep a Member's own weight unit", async () => {
    const { t, asChild, childId } = await setup();
    await asChild.mutation(api.workouts.setWeightUnit, { unit: "lb" });
    expect((await t.run(async (ctx) => ctx.db.get("members", childId)))?.weightUnit).toBe("lb");
  });
});

describe("Exercises", () => {
  it("are the bundled catalog and the Family's own, which a Parent adds and a Child proposes", async () => {
    const { t, asParent, asChild, childId } = await setup();
    const catalog = (await asChild.query(api.exercises.catalog, {})).exercises;
    expect(catalog).toHaveLength(LIBRARY.length);
    expect(catalog.find((e) => e.id === SQUAT)).toMatchObject({ name: "Barbell Squat", type: "weightReps", equipment: "barbell" });
    expect((await asChild.mutation(api.exercises.add, { name: "Box jump", type: "reps" })).status).toBe("proposed");
    expect(await asParent.mutation(api.exercises.add, { name: "Sled push", type: "weightDistance", equipment: "sled" })).toEqual({ status: "applied" });
    await expect(asParent.mutation(api.exercises.add, { name: "sled  PUSH", type: "weightDistance", equipment: "sled" })).rejects.toMatchObject({ data: "The Family already has the Exercise sled  PUSH" });
    const [own] = (await asChild.query(api.exercises.catalog, {})).exercises;
    expect(own).toMatchObject({ name: "Sled push", type: "weightDistance", equipment: "sled" });
    await asChild.mutation(api.workouts.add, workout(childId, { exercises: [{ exerciseId: own.id, sets: [{ kind: "normal", weightKg: 80, distanceM: 20, done: true }] }] }));
    expect((await rows(t))[0].exercises[0].name).toBe("Sled push");
  });

  it("are one of a name, in any script, whatever their equipment", async () => {
    const { asParent } = await setup();
    await asParent.mutation(api.exercises.add, { name: "Приседания", type: "weightReps" });
    expect((await asParent.mutation(api.exercises.add, { name: "Отжимания", type: "reps" })).status).toBe("applied");
    await asParent.mutation(api.exercises.add, { name: "Bänk", type: "weightReps" });
    expect((await asParent.mutation(api.exercises.add, { name: "Bönk", type: "weightReps" })).status).toBe("applied");
    await asParent.mutation(api.exercises.add, { name: "Row", type: "weightReps", equipment: "machine" });
    await expect(asParent.mutation(api.exercises.add, { name: "row", type: "weightReps", equipment: "dumbbell" })).rejects.toMatchObject({ data: "The Family already has the Exercise row" });
  });

  it("know what a Set of each records", () => {
    const entry = (id: string, name: string, category: string, equipment: string | null) => libraryType({ id, name, category, equipment });
    expect(entry("Running_Treadmill", "Running, Treadmill", "cardio", "machine")).toBe("distanceDuration");
    expect(entry("Rope_Jumping", "Rope Jumping", "cardio", null)).toBe("duration");
    expect(entry("Plank", "Plank", "strength", "body only")).toBe("duration");
    expect(entry("Farmers_Walk", "Farmer's Walk", "strongman", "other")).toBe("weightDistance");
    expect(entry("Pushups", "Pushups", "strength", "body only")).toBe("reps");
    expect(entry("Barbell_Squat", "Barbell Squat", "strength", "barbell")).toBe("weightReps");
    expect(entry("Sled_Push", "Sled Push", "strongman", "other")).toBe("weightDistance");
    expect(entry("Bear_Crawl_Sled_Drags", "Bear Crawl Sled Drags", "strongman", "other")).toBe("weightDistance");
    expect(entry("Decline_Push-Up", "Decline Push-Up", "strength", null)).toBe("reps");
    expect(entry("Side_Bridge", "Side Bridge", "strength", "body only")).toBe("duration");
    expect(entry("Isometric_Wipers", "Isometric Wipers", "strength", "body only")).toBe("duration");
    expect(entry("Single_Leg_Glute_Bridge", "Single Leg Glute Bridge", "strength", "body only")).toBe("reps");
  });
});
