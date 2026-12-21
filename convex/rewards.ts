// The Chores and Rewards Area's Rewards and Purchases, for Members in the
// app. Changes go through applyOrPropose with the kinds in lib/rewards.ts;
// only a Parent's giving or refunding a Purchase is made here directly.
import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getCaller, requireAccess, requireParent } from "./lib/access";
import { recordActivity } from "./lib/activity";
import { applyOrPropose } from "./lib/proposals";
import { MAX_REWARDS, MAX_WAITING_PURCHASES, parseRewardFields, refundPurchase, rewardFor } from "./lib/rewards";
import { MAX_MEMBERS } from "./members";
import { allowanceValidator } from "./schema";

const RECENT_PURCHASES = 30;

const outcome = v.union(
  v.object({ status: v.literal("applied") }),
  v.object({ status: v.literal("proposed"), proposalId: v.id("proposals") }),
);

const purchaseEntry = v.object({
  _id: v.id("purchases"),
  at: v.number(),
  memberId: v.id("members"),
  memberName: v.optional(v.string()),
  title: v.string(),
  points: v.number(),
  allowance: v.optional(allowanceValidator),
  status: v.union(v.literal("waiting"), v.literal("given"), v.literal("refunded")),
  decidedByName: v.optional(v.string()),
});

const fields = { title: v.string(), points: v.number(), allowance: v.optional(allowanceValidator) };

// Every Reward, cheapest first; the Purchases waiting for a Parent, oldest
// first; and the newest Purchases given or refunded.
export const list = query({
  args: {},
  returns: v.object({
    rewards: v.array(v.object({ _id: v.id("rewards"), title: v.string(), points: v.number(), allowance: v.optional(allowanceValidator), version: v.number() })),
    waiting: v.array(purchaseEntry),
    recent: v.array(purchaseEntry),
  }),
  handler: async (ctx) => {
    await requireAccess(ctx, await getCaller(ctx), "choresAndRewards", "read");
    const names = new Map((await ctx.db.query("members").take(MAX_MEMBERS)).map((m) => [m._id as string, m.name]));
    const entry = (p: Doc<"purchases">) => ({
      _id: p._id,
      at: p._creationTime,
      memberId: p.memberId,
      memberName: names.get(p.memberId),
      title: p.title,
      points: p.points,
      allowance: p.allowance,
      status: p.status,
      decidedByName: p.decidedByName,
    });
    const rewards = (await ctx.db.query("rewards").take(MAX_REWARDS)).sort((a, b) => a.points - b.points || a.title.localeCompare(b.title));
    const waiting = await ctx.db
      .query("purchases")
      .withIndex("by_status_decided", (q) => q.eq("status", "waiting"))
      .take(MAX_WAITING_PURCHASES * MAX_MEMBERS);
    const decided = await Promise.all(
      (["given", "refunded"] as const).map((status) =>
        ctx.db
          .query("purchases")
          .withIndex("by_status_decided", (q) => q.eq("status", status))
          .order("desc")
          .take(RECENT_PURCHASES),
      ),
    );
    return {
      rewards: rewards.map((r) => ({ _id: r._id, title: r.title, points: r.points, allowance: r.allowance, version: r.version })),
      waiting: waiting.map(entry),
      recent: decided
        .flat()
        .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))
        .slice(0, RECENT_PURCHASES)
        .map(entry),
    };
  },
});

export const add = mutation({
  args: fields,
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "reward.add", args),
});

// A save that changes nothing makes no Proposal and no Activity.
export const edit = mutation({
  args: { ...fields, rewardId: v.id("rewards"), version: v.number() },
  returns: v.union(outcome, v.object({ status: v.literal("unchanged") })),
  handler: async (ctx, args) => {
    const caller = await getCaller(ctx);
    const reward = await rewardFor(ctx, args.rewardId, args.version);
    const details = parseRewardFields(args);
    const same =
      details.title === reward.title &&
      details.points === reward.points &&
      details.allowance?.amount === reward.allowance?.amount &&
      details.allowance?.currency === reward.allowance?.currency;
    if (same) {
      await requireAccess(ctx, caller, "choresAndRewards", "read");
      return { status: "unchanged" as const };
    }
    return await applyOrPropose(ctx, caller, "reward.edit", args);
  },
});

export const remove = mutation({
  args: { rewardId: v.id("rewards"), version: v.number() },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "reward.delete", args),
});

// A Child buys a Reward at the cost they saw.
export const buy = mutation({
  args: { rewardId: v.id("rewards"), points: v.number() },
  returns: outcome,
  handler: async (ctx, args) => await applyOrPropose(ctx, await getCaller(ctx), "reward.buy", args),
});

async function waitingPurchase(ctx: MutationCtx, purchaseId: Id<"purchases">) {
  const parent = await requireParent(ctx);
  const purchase = await ctx.db.get("purchases", purchaseId);
  if (!purchase) throw new ConvexError("That Purchase is gone");
  if (purchase.status !== "waiting") throw new ConvexError(`The Purchase of ${purchase.title} was already decided`);
  return { parent, purchase, child: await ctx.db.get("members", purchase.memberId) };
}

// A Parent gave the Child the Reward they bought.
export const give = mutation({
  args: { purchaseId: v.id("purchases") },
  returns: v.null(),
  handler: async (ctx, { purchaseId }) => {
    const { parent, purchase, child } = await waitingPurchase(ctx, purchaseId);
    await ctx.db.patch("purchases", purchase._id, { status: "given", decidedAt: Date.now(), decidedById: parent._id, decidedByName: parent.name });
    await recordActivity(ctx, "purchase.given", parent._id, child, { area: "choresAndRewards", summary: purchase.title });
    return null;
  },
});

// A Parent gives the Child back the Points instead of the Reward.
export const refund = mutation({
  args: { purchaseId: v.id("purchases") },
  returns: v.null(),
  handler: async (ctx, { purchaseId }) => {
    const { parent, purchase, child } = await waitingPurchase(ctx, purchaseId);
    await refundPurchase(ctx, purchase, child, parent);
    return null;
  },
});
