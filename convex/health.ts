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
import { healthPeople } from "./lib/healthAccess";
import {
  addObservation as add,
  editObservation as edit,
  latestObservations,
  listObservations,
  proposedChange,
  recentObservations,
  removeObservation as remove,
  trendOf,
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

// Whose Health the caller may open, themselves first; nobody when their Access
// to Health is Off. The app shows Health where this names someone.
export const people = query({
  args: {},
  handler: async (ctx) => {
    const caller = await getCaller(ctx);
    return (await healthPeople(ctx, caller)).map(({ _id, name }, i) => ({ _id, name, isMe: i === 0 }));
  },
});

// One Member's newest Observation of each kind. Here and below, an id is any
// string, so that no id gets another refusal than the rest.
export const latest = query({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => await latestObservations(ctx, await getCaller(ctx), memberId),
});

// What a waiting Health Proposal is about. Its summary names the kind only.
export const proposed = query({
  args: { proposalId: v.string() },
  handler: async (ctx, { proposalId }) => await proposedChange(ctx, await getCaller(ctx), proposalId),
});

// One Member's Observations, newest first, of one kind or of all.
export const observations = query({
  args: { memberId: v.string(), kind: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => await listObservations(ctx, await getCaller(ctx), args),
});

// One Member's Observations of one kind since a time, for a chart: all of them,
// or 1,000 spread evenly over that time.
export const trend = query({
  args: { memberId: v.string(), kind: v.string(), since: v.number() },
  handler: async (ctx, args) => await trendOf(ctx, await getCaller(ctx), args),
});

// The same for every kind at once and with fewer points, for the small charts,
// the Baselines and the Alerts.
export const recent = query({
  args: { memberId: v.string(), since: v.number() },
  handler: async (ctx, args) => await recentObservations(ctx, await getCaller(ctx), args),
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
