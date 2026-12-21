// The Training Area's Workouts, for Members in the app. Changes go through
// applyOrPropose with the kinds in lib/workouts.ts.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { getCaller, requireAccess, requireMember } from "./lib/access";
import { applyOrPropose } from "./lib/proposals";
import { parseWorkoutFields, sameWorkout, workoutExerciseInput, workoutExerciseValidator, workoutFor } from "./lib/workouts";
import { MAX_MEMBERS } from "./members";
import { weightUnitValidator } from "./schema";

// Workouts per page of the history.
export const PAGE = 30;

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
  version: v.number(),
});

// The newest Workouts, of one Member or the whole Family, PAGE at a time:
// before is the start time of the last Workout of the page before.
export const list = query({
  args: { memberId: v.optional(v.id("members")), before: v.optional(v.number()) },
  returns: v.object({ workouts: v.array(workoutEntry), more: v.boolean() }),
  handler: async (ctx, { memberId, before }) => {
    await requireAccess(ctx, await getCaller(ctx), "training", "read");
    const names = new Map((await ctx.db.query("members").take(MAX_MEMBERS)).map((m) => [m._id as string, m.name]));
    const end = before ?? Number.MAX_SAFE_INTEGER;
    const page = memberId
      ? await ctx.db
          .query("workouts")
          .withIndex("by_member_at", (q) => q.eq("memberId", memberId).lt("at", end))
          .order("desc")
          .take(PAGE + 1)
      : await ctx.db
          .query("workouts")
          .withIndex("by_at", (q) => q.lt("at", end))
          .order("desc")
          .take(PAGE + 1);
    const entry = (w: Doc<"workouts">) => ({
      _id: w._id,
      memberId: w.memberId,
      memberName: names.get(w.memberId),
      at: w.at,
      durationMin: w.durationMin,
      title: w.title,
      notes: w.notes,
      exercises: w.exercises,
      version: w.version,
    });
    return { workouts: page.slice(0, PAGE).map(entry), more: page.length > PAGE };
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
    const workout = await workoutFor(ctx, args.workoutId, args.version, args.memberId);
    if (sameWorkout(parseWorkoutFields(args), workout)) {
      await requireAccess(ctx, caller, "training", "read");
      return { status: "unchanged" as const };
    }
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
