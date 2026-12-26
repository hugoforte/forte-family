// The Health Area's public functions, for Members in the app. Whose Health a
// caller may open is decided in lib/healthAccess.ts, and health.test.ts calls
// every function here as every kind of caller.
//
// Convex logs the whole value when a validator refuses it (ADR-0012), so no
// validator here ever gets a health value: a change takes its arguments
// unchecked and lib/observations.ts parses them, with refusals that never
// repeat what was sent; a read declares no `returns`.
import { paginationOptsValidator } from "convex/server";
import { v, type Validator } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCaller } from "./lib/access";
import {
  addObservation as add,
  editObservation as edit,
  listObservations,
  removeObservation as remove,
  type AddObservation,
  type EditObservation,
  type RemoveObservation,
} from "./lib/observations";

// Arguments that the app's code sees as T and Convex does not check. A handler
// takes them as unknown, so the compiler lets it do nothing but parse them.
const unchecked = <T>() => v.any() as unknown as Validator<T, "required", string>;

const outcome = v.union(
  v.object({ status: v.literal("applied") }),
  v.object({ status: v.literal("proposed"), proposalId: v.id("proposals") }),
);

// One Member's Observations, newest first, of one kind or of all. memberId is
// any string, so that no id gets another refusal than the rest.
export const observations = query({
  args: { memberId: v.string(), kind: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => await listObservations(ctx, await getCaller(ctx), args),
});

export const addObservation = mutation({
  args: unchecked<AddObservation>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await add(ctx, await getCaller(ctx), args),
});

export const editObservation = mutation({
  args: unchecked<EditObservation>(),
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args: unknown) => await edit(ctx, await getCaller(ctx), args),
});

// A Child's waits as a Proposal, for a Parent to see what goes.
export const removeObservation = mutation({
  args: unchecked<RemoveObservation>(),
  returns: outcome,
  handler: async (ctx, args: unknown) => await remove(ctx, await getCaller(ctx), args),
});
