// The one-time import of training history from the old planner
// (yuvomi-modules), from the file scripts/import/export-planner-training.mjs
// writes (docs/guides/training-import.md). The app's /training/import page
// sends its Workouts here in batches, then where StrongLifts stood. A Member
// brings in their own history and a Parent anyone's; Agents cannot, since
// only the app calls these. Each Workout comes in once, however often the
// file is brought in.
import { ConvexError, v } from "convex/values";
import { mutation, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getCaller, requireAccess, type Caller } from "./lib/access";
import { recordChangeIn } from "./lib/activity";
import { ExerciseFinder, type OutsideExercise } from "./lib/exercises";
import { bringInWorkouts, type OutsideService } from "./lib/outsideWorkouts";
import { nextWorkoutKey, PROGRAM_EQUIPMENT, PROGRAMS } from "./lib/programRules";
import { enrollmentOf, startCarriedOver } from "./lib/programs";
import { IMPORT_BATCH } from "./lib/trainingRules";

export { IMPORT_BATCH };
// Where these Workouts come from, as their source, and the service that
// named the planner's own Exercises.
const PLANNER: OutsideService = { id: "yuvomi", name: "Yuvomi" };
const FROM = "the old planner";
// The planner kept Tonal's exercises under Tonal's ids, as the Tonal
// Connector does, so both find the same Exercise.
const TONAL: OutsideService = { id: "tonal", name: "Tonal" };

// The caller, when they may bring in this Member's history.
async function importer(ctx: MutationCtx, memberId: Id<"members">): Promise<{ caller: Caller & { kind: "member" }; member: Doc<"members"> }> {
  const caller = (await getCaller(ctx)) as Caller & { kind: "member" };
  const member = await ctx.db.get("members", memberId);
  if (!member) throw new ConvexError("That Member is no longer in the Family");
  if (caller.member._id === member._id) {
    const decision = await requireAccess(ctx, caller, "training", "doOwn");
    if (decision !== "allow") throw new ConvexError("Bringing history in logs Workouts as yours, so it needs Act in Training");
  } else if (caller.member.role !== "parent") {
    throw new ConvexError("Only a Parent brings in another Member's history");
  }
  return { caller, member };
}

// An Exercise as the planner names it: lib:<id> for the catalog's,
// tonal:<id> for Tonal's, custom:<id> for the household's own.
function exerciseOf(raw: unknown): { service: OutsideService; ref: OutsideExercise } {
  const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const id = typeof e.id === "string" ? e.id : "";
  const named = { name: e.name as string, type: e.type as string, ...(typeof e.equipment === "string" ? { equipment: e.equipment } : {}) };
  if (id.startsWith("lib:")) return { service: PLANNER, ref: { externalId: id, catalogId: id, ...named } };
  if (id.startsWith("tonal:") && id.length > 6) return { service: TONAL, ref: { externalId: id.slice(6), ...named } };
  if (id.startsWith("custom:") && id.length > 7) return { service: PLANNER, ref: { externalId: id, ...named } };
  throw new ConvexError(`The old planner's Exercise ${id.slice(0, 80) || "with no id"} is not lib:, tonal: or custom:`);
}

export const workouts = mutation({
  args: { memberId: v.id("members"), workouts: v.array(v.any()) },
  returns: v.object({ added: v.number(), untagged: v.number(), refused: v.array(v.string()) }),
  handler: async (ctx, args) => {
    const { caller, member } = await importer(ctx, args.memberId);
    if (args.workouts.length > IMPORT_BATCH) throw new ConvexError(`Send at most ${IMPORT_BATCH} Workouts at a time`);
    // The file names any Exercises its maker likes, so it adds them only for
    // a caller who may add Exercises for the Family (not a Child).
    const mayAdd = (await requireAccess(ctx, caller, "training", "add")) === "allow";
    const finder = await ExerciseFinder.load(ctx, member._id, { mayAdd });
    // A Program the Member already follows reads every tagged Workout logged
    // since its baseline, and would count those done from then a second time:
    // the planner's sessions come in untagged while one is followed.
    const programTags = (await enrollmentOf(ctx, member._id)) ? "drop" : "keep";
    const result = await bringInWorkouts(ctx, finder, { member, sourceId: PLANNER.id, from: FROM, exerciseOf, programTags }, args.workouts);
    await finder.recordAdded(caller, FROM);
    if (result.added > 0) {
      await recordChangeIn(ctx, "training", "workout.imported", caller, member._id, `${result.added} Workout${result.added === 1 ? "" : "s"} from ${FROM}`);
    }
    return result;
  },
});

const carriedWeight = v.object({ exercise: v.string(), equipment: v.string(), weightLb: v.number(), failures: v.number() });

// Starts StrongLifts where the planner left it. The barbell's weights carry
// over, none below the empty bar; ForteFamily's StrongLifts keeps no Tonal
// weights yet. What did not carry over as it was is named in leftOut.
export const program = mutation({
  args: {
    memberId: v.id("members"),
    program: v.object({ id: v.string(), warmUps: v.boolean(), lastKey: v.optional(v.string()), nextKey: v.optional(v.string()), weights: v.array(carriedWeight) }),
  },
  returns: v.object({ leftOut: v.array(v.string()) }),
  handler: async (ctx, args) => {
    const { caller, member } = await importer(ctx, args.memberId);
    const given = args.program;
    if (given.id !== "stronglifts") throw new ConvexError(`The old planner's Program ${given.id.slice(0, 40)} is not one ForteFamily has`);
    const program = PROGRAMS.stronglifts;
    const keys = Object.keys(program.workouts);
    // The workout skipped to wins over the last one done: the one before it was last.
    let lastKey = given.lastKey;
    if (given.nextKey !== undefined) {
      if (!keys.includes(given.nextKey)) throw new ConvexError(`${program.name} has no workout ${given.nextKey.slice(0, 20)}`);
      lastKey = keys.find((k) => nextWorkoutKey(program, k) === given.nextKey);
    }
    const tracked = new Set<string>(PROGRAM_EQUIPMENT);
    const carried = given.weights.filter((w) => tracked.has(w.equipment));
    const leftOut = given.weights.filter((w) => !tracked.has(w.equipment)).map((w) => `${w.exercise} on the ${w.equipment} at ${w.weightLb} lb`);
    // The planner let a deload go below the empty bar; StrongLifts here starts there.
    const bar = program.units.lb.barbell.bar;
    for (const w of carried) if (w.weightLb < bar) leftOut.push(`${w.exercise} at ${w.weightLb} lb, raised to the ${bar} lb bar`);
    await startCarriedOver(ctx, caller, member, {
      warmUps: given.warmUps,
      ...(lastKey !== undefined ? { lastKey } : {}),
      weights: carried.map((w) => ({ exercise: w.exercise, weight: Math.max(w.weightLb, bar), failures: w.failures })),
    });
    return { leftOut };
  },
});
