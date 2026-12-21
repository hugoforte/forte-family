// The Training Area's Workouts, for Members in the app. Changes go through
// applyOrPropose with the kinds in lib/workouts.ts.
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { mutation, query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getCaller, requireAccess, requireMember } from "./lib/access";
import { applyOrPropose } from "./lib/proposals";
import { WORKOUTS_PAGE } from "./lib/trainingRules";
import { parseWorkoutFields, sameWorkout, workoutExerciseInput, workoutExerciseValidator, workoutFor, workoutProgramValidator } from "./lib/workouts";
import { MAX_MEMBERS } from "./members";
import { weightUnitValidator } from "./schema";

export const PAGE = WORKOUTS_PAGE;

const outcome = v.union(
  v.object({ status: v.literal("applied") }),
  v.object({ status: v.literal("proposed"), proposalId: v.id("proposals") }),
);

const fields = {
  at: v.number(),
  durationMin: v.optional(v.number()),
  title: v.string(),
  notes: v.optional(v.string()),
  exercises: v.array(workoutExerciseInput),
  timeZone: v.optional(v.string()),
  program: v.optional(workoutProgramValidator),
};

export const workoutEntry = v.object({
  _id: v.id("workouts"),
  memberId: v.id("members"),
  memberName: v.optional(v.string()),
  at: v.number(),
  durationMin: v.optional(v.number()),
  title: v.string(),
  notes: v.optional(v.string()),
  exercises: v.array(workoutExerciseValidator),
  program: v.optional(workoutProgramValidator),
  version: v.number(),
});

// The Workouts of one Member or the whole Family, newest first. Paged by
// Convex's cursors, so Workouts that start in the same minute are neither
// skipped nor repeated at a page's edge.
export function workoutsNewestFirst(ctx: QueryCtx, memberId: Id<"members"> | undefined) {
  return (memberId ? ctx.db.query("workouts").withIndex("by_member_at", (q) => q.eq("memberId", memberId)) : ctx.db.query("workouts").withIndex("by_at")).order("desc");
}

// The newest Workouts, at most PAGE at a time.
export const list = query({
  args: { memberId: v.optional(v.id("members")), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(workoutEntry),
  handler: async (ctx, { memberId, paginationOpts }) => {
    await requireAccess(ctx, await getCaller(ctx), "training", "read");
    const names = new Map((await ctx.db.query("members").take(MAX_MEMBERS)).map((m) => [m._id as string, m.name]));
    const result = await workoutsNewestFirst(ctx, memberId).paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, PAGE) });
    const entry = (w: Doc<"workouts">) => ({
      _id: w._id,
      memberId: w.memberId,
      memberName: names.get(w.memberId),
      at: w.at,
      durationMin: w.durationMin,
      title: w.title,
      notes: w.notes,
      exercises: w.exercises,
      program: w.program,
      version: w.version,
    });
    return { ...result, page: result.page.map(entry) };
  },
});

export const add = mutation({
  args: { ...fields, memberId: v.id("members") },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "workout.add", args),
});

// A save that changes nothing makes no Proposal and no Activity.
export const edit = mutation({
  args: { ...fields, memberId: v.id("members"), workoutId: v.id("workouts"), version: v.number() },
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args) => {
    const caller = await getCaller(ctx);
    // Read Access first, so a Member without it learns nothing of the Workout.
    await requireAccess(ctx, caller, "training", "read");
    const workout = await workoutFor(ctx, args.workoutId, args.version, args.memberId);
    if (sameWorkout(parseWorkoutFields(args), workout)) return { status: "unchanged" as const };
    return await applyOrPropose(ctx, caller, "workout.edit", args);
  },
});

export const remove = mutation({
  args: { memberId: v.id("members"), workoutId: v.id("workouts"), version: v.number() },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "workout.delete", args),
});

// The signed-in Member's own unit for weights.
export const setWeightUnit = mutation({
  args: { unit: weightUnitValidator },
  returns: v.null(),
  handler: async (ctx, { unit }) => {
    const member = await requireMember(ctx);
    if (member.weightUnit !== unit) await ctx.db.patch("members", member._id, { weightUnit: unit });
    return null;
  },
});
