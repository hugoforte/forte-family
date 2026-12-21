// The Training Area's Exercises: the bundled catalogue and the Family's own.
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller, requireAccess } from "./lib/access";
import { customExercises, exerciseTypeValidator, exerciseValidator, LIBRARY } from "./lib/exercises";
import { applyOrPropose } from "./lib/proposals";

// Every Exercise a Workout can hold, the Family's own first, then by name.
export const catalog = query({
  args: {},
  returns: v.object({ exercises: v.array(exerciseValidator) }),
  handler: async (ctx) => {
    await requireAccess(ctx, await getCaller(ctx), "training", "read");
    const own = (await customExercises(ctx)).sort((a, b) => a.name.localeCompare(b.name));
    return { exercises: [...own, ...LIBRARY] };
  },
});

export const add = mutation({
  args: { name: v.string(), type: exerciseTypeValidator, equipment: v.optional(v.string()) },
  returns: v.union(
    v.object({ status: v.literal("applied") }),
    v.object({ status: v.literal("proposed"), proposalId: v.id("proposals") }),
  ),
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "exercise.add", args),
});
