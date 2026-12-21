// Points: what a Child earns from Chores and spends on Rewards. Every change
// is a pointEntries row carrying the balance after it, so a balance is one
// indexed read and a mutation that changes it sees it exactly.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

export async function balanceOf(ctx: QueryCtx | MutationCtx, memberId: Id<"members">): Promise<number> {
  const last = await ctx.db
    .query("pointEntries")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .order("desc")
    .first();
  return last?.balanceAfter ?? 0;
}

// Adds (or, with a negative amount, takes) Points. Refuses to go below 0.
export async function changePoints(
  ctx: MutationCtx,
  memberId: Id<"members">,
  amount: number,
  note: string,
  refs: { choreId?: Id<"chores">; purchaseId?: Id<"purchases">; by?: Doc<"members"> } = {},
): Promise<number> {
  if (!Number.isInteger(amount) || amount === 0) throw new Error(`Points change by a whole number, not ${amount}`);
  const balanceAfter = (await balanceOf(ctx, memberId)) + amount;
  if (balanceAfter < 0) throw new ConvexError("Not enough Points");
  await ctx.db.insert("pointEntries", {
    memberId,
    amount,
    balanceAfter,
    note,
    choreId: refs.choreId,
    purchaseId: refs.purchaseId,
    byId: refs.by?._id,
    byName: refs.by?.name,
  });
  return balanceAfter;
}
