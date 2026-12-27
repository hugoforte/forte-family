// How much one Agent does in Food: enough for a Family that talks to it all day, and no
// more than a person can look through when it went wrong. Counted for the Agent of each
// Member apart, whatever became of a call.
import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

export const MAX_CALLS_A_MINUTE = 30;
export const MAX_CALLS = 400;
export const MAX_ITEMS_A_DAY = 150;
export const MAX_MEALS_A_DAY = 42;
export const MAX_RECIPES_A_DAY = 20;

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

type Use = Omit<Doc<"agentUse">, "_id" | "_creationTime">;
type Did = Partial<Pick<Use, "calls" | "itemsPut" | "mealsPlanned" | "recipesAdded">>;

function requireNotTooMuch({ callsInMinute, calls, itemsPut, mealsPlanned, recipesAdded }: Use): void {
  if (callsInMinute > MAX_CALLS_A_MINUTE) throw new ConvexError(`An Agent uses the tools for Food at most ${MAX_CALLS_A_MINUTE} times in a minute. Nothing was done. Wait a minute, and send many Items in one call`);
  if (calls > MAX_CALLS) throw new ConvexError(`An Agent uses the tools for Food at most ${MAX_CALLS} times on one day (UTC). Nothing was done. A person can go on in the app`);
  if (itemsPut > MAX_ITEMS_A_DAY) throw new ConvexError(`An Agent puts at most ${MAX_ITEMS_A_DAY} Items on the Shopping List on one day (UTC). Nothing of this call was put there. A person can go on in the app`);
  if (mealsPlanned > MAX_MEALS_A_DAY) throw new ConvexError(`An Agent plans at most ${MAX_MEALS_A_DAY} Meals on one day (UTC). This one is not planned. A person can go on in the app`);
  if (recipesAdded > MAX_RECIPES_A_DAY) throw new ConvexError(`An Agent adds at most ${MAX_RECIPES_A_DAY} Recipes on one day (UTC). This one is not saved. A person can go on in the app`);
}

const useOf = async (ctx: MutationCtx, memberId: Id<"members">) =>
  await ctx.db
    .query("agentUse")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .unique();

const NOTHING_YET: Required<Did> = { calls: 0, itemsPut: 0, mealsPlanned: 0, recipesAdded: 0 };

// Refuses, and with it all that the same mutation did, when that is too much.
export async function countUse(ctx: MutationCtx, memberId: Id<"members">, did: Did): Promise<void> {
  const [minute, day] = [Math.floor(Date.now() / MINUTE_MS), Math.floor(Date.now() / DAY_MS)];
  const row = await useOf(ctx, memberId);
  const today = row?.day === day ? row : NOTHING_YET;
  const more = (what: keyof Did) => today[what] + (did[what] ?? 0);
  const callsInMinute = (row?.minute === minute ? row.callsInMinute : 0) + (did.calls ?? 0);
  const use = { memberId, minute, callsInMinute, day, calls: more("calls"), itemsPut: more("itemsPut"), mealsPlanned: more("mealsPlanned"), recipesAdded: more("recipesAdded") };
  requireNotTooMuch(use);
  if (row) await ctx.db.replace("agentUse", row._id, use);
  else await ctx.db.insert("agentUse", use);
}

export async function forgetUseOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const row = await useOf(ctx, memberId);
  if (row) await ctx.db.delete("agentUse", row._id);
}
