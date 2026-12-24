// The Training Area's Programs, for Members in the app: what a Member's
// next Program workout is, and starting, changing and stopping one. Changes
// go through applyOrPropose with the kinds in lib/programs.ts.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller, requireAccess } from "./lib/access";
import { workingWeights } from "./lib/programRules";
import { enrollmentOf, nextWorkout, programState } from "./lib/programs";
import { applyOrPropose } from "./lib/proposals";
import { programIdValidator, weightUnitValidator } from "./schema";

// Sessions shown with the next workout, newest first.
const RECENT = 6;

const outcome = v.union(
  v.object({ status: v.literal("applied") }),
  v.object({ status: v.literal("proposed"), proposalId: v.id("proposals") }),
);

const weightsValidator = v.array(v.object({ exercise: v.string(), weight: v.number() }));

const plannedExercise = v.object({
  key: v.string(),
  name: v.string(),
  exerciseId: v.string(),
  sets: v.number(),
  reps: v.number(),
  weight: v.number(),
  failures: v.number(),
  warmUps: v.array(v.object({ weight: v.number(), reps: v.number() })),
  plates: v.optional(v.string()),
});

export const programEntry = v.object({
  programId: programIdValidator,
  name: v.string(),
  unit: weightUnitValidator,
  equipment: v.string(),
  warmUps: v.boolean(),
  restSeconds: v.number(),
  version: v.number(),
  next: v.object({ workoutKey: v.string(), title: v.string(), exercises: v.array(plannedExercise) }),
  // Every Exercise's working weight, in the Program's order.
  weights: v.array(v.object({ key: v.string(), name: v.string(), weight: v.number() })),
  recent: v.array(
    v.object({
      at: v.number(),
      workoutKey: v.string(),
      exercises: v.array(v.object({ key: v.string(), equipment: v.string(), outcome: v.union(v.literal("success"), v.literal("failure"), v.literal("absent")), from: v.number(), to: v.number() })),
    }),
  ),
});

// The Member's Program and its next workout, or null when they follow none.
export const get = query({
  args: { memberId: v.id("members") },
  returns: v.union(programEntry, v.null()),
  handler: async (ctx, { memberId }) => {
    await requireAccess(ctx, await getCaller(ctx), "training", "read");
    const enrollment = await enrollmentOf(ctx, memberId);
    if (!enrollment) return null;
    const state = await programState(ctx, enrollment);
    return {
      programId: enrollment.programId,
      name: state.program.name,
      unit: enrollment.unit,
      equipment: enrollment.equipment,
      warmUps: enrollment.warmUps,
      restSeconds: state.program.restSeconds,
      version: enrollment.version,
      next: nextWorkout(enrollment, state),
      weights: workingWeights(state.program, enrollment.unit, enrollment.equipment, state.states),
      recent: state.outcomes.slice(-RECENT).reverse(),
    };
  },
});

export const start = mutation({
  args: { memberId: v.id("members"), programId: programIdValidator, unit: weightUnitValidator, warmUps: v.optional(v.boolean()), weights: v.optional(weightsValidator) },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "program.start", args),
});

export const change = mutation({
  args: { memberId: v.id("members"), version: v.number(), weights: v.optional(weightsValidator), warmUps: v.optional(v.boolean()), nextKey: v.optional(v.string()) },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "program.change", args),
});

export const stop = mutation({
  args: { memberId: v.id("members"), version: v.number() },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "program.stop", args),
});
