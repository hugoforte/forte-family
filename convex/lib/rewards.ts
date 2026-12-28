// Rewards (glossary): what a Child buys with Points, an Allowance among them.
// Adding, changing and deleting a Reward are kinds of change for
// applyOrPropose: changing a Reward waits as a Proposal for every Agent
// (ALWAYS_PROPOSALS) and every change but buying does for a Child
// (CHILD_MAY_ONLY). Buying is a Child's own part (doOwn): it spends their
// Points at once and makes a Purchase that waits for a Parent.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { levelFor, type Caller } from "./access";
import { recordActivity } from "./activity";
import { notify, parentIds } from "./notify";
import { recordChange } from "./chores";
import { formatMoney, parseAllowance, type Money } from "./money";
import { asObject, parseId, parseTitle, parseVersion } from "./parse";
import { balanceOf, changePoints } from "./points";
import type { ProposalKind } from "./proposals";

export const MAX_REWARDS = 100;
export const MAX_COST = 100_000;
// Purchases waiting for a Parent, per Child, so the Parents' list stays short.
export const MAX_WAITING_PURCHASES = 20;
const MAX_TITLE = 100;

export type RewardFields = { title: string; points: number; allowance?: Money };

export function parseRewardFields(o: Record<string, unknown>): RewardFields {
  const title = parseTitle(o.title, "A Reward", MAX_TITLE);
  const points = o.points;
  if (!Number.isInteger(points) || (points as number) < 1 || (points as number) > MAX_COST) {
    throw new ConvexError(`A Reward costs from 1 to ${MAX_COST} Points`);
  }
  const allowance = o.allowance === undefined || o.allowance === null ? undefined : parseAllowance(o.allowance);
  return { title, points: points as number, ...(allowance ? { allowance } : {}) };
}

// A save that changes nothing makes no Proposal and no Activity.
export function sameReward(fields: RewardFields, reward: RewardFields): boolean {
  return (
    fields.title === reward.title &&
    fields.points === reward.points &&
    fields.allowance?.amount === reward.allowance?.amount &&
    fields.allowance?.currency === reward.allowance?.currency
  );
}

const pointsText = (n: number) => `${n} ${n === 1 ? "Point" : "Points"}`;

// "Movie night (40 Points)", "Allowance (100 Points, $5.00)".
export function describeReward(r: RewardFields): string {
  return `${r.title} (${[pointsText(r.points), ...(r.allowance ? [formatMoney(r.allowance)] : [])].join(", ")})`;
}

export async function rewardFor(ctx: MutationCtx, raw: string, version?: number): Promise<Doc<"rewards">> {
  const id = ctx.db.normalizeId("rewards", raw);
  const reward = id ? await ctx.db.get("rewards", id) : null;
  if (!reward) throw new ConvexError("That Reward is gone");
  if (version !== undefined && reward.version !== version) {
    throw new ConvexError(`The Reward ${reward.title} changed since; look at it again`);
  }
  return reward;
}

type EditArgs = RewardFields & { rewardId: string; version: number };
type DeleteArgs = { rewardId: string; version: number };
// The cost the Child saw, so a Reward made dearer since is not bought blind.
type BuyArgs = { rewardId: string; version: number };

async function checkAdd(ctx: MutationCtx) {
  if ((await ctx.db.query("rewards").take(MAX_REWARDS)).length >= MAX_REWARDS) {
    throw new ConvexError(`A Family has at most ${MAX_REWARDS} Rewards`);
  }
}

const add: ProposalKind<RewardFields> = {
  area: "choresAndRewards",
  // A new Reward changes what Points buy, so it counts as changing a Reward.
  operation: "changeReward",
  parse: (raw) => parseRewardFields(asObject(raw)),
  check: checkAdd,
  summarize: (args) => `Add the Reward ${describeReward(args)}`,
  apply: async (ctx, args, proposer) => {
    await checkAdd(ctx);
    await ctx.db.insert("rewards", { ...args, version: 1 });
    await recordChange(ctx, "reward.added", proposer, undefined, describeReward(args));
  },
};

const edit: ProposalKind<EditArgs> = {
  area: "choresAndRewards",
  operation: "changeReward",
  parse: (raw) => {
    const o = asObject(raw);
    return { ...parseRewardFields(o), rewardId: parseId(o.rewardId, "rewardId"), version: parseVersion(o.version) };
  },
  check: async (ctx, args) => {
    await rewardFor(ctx, args.rewardId, args.version);
  },
  summarize: async (args, ctx) => `Change the Reward ${(await rewardFor(ctx, args.rewardId)).title} to ${describeReward(args)}`,
  apply: async (ctx, args, proposer) => {
    const reward = await rewardFor(ctx, args.rewardId, args.version);
    const { rewardId: _, version: __, ...fields } = args;
    await ctx.db.patch("rewards", reward._id, { ...fields, allowance: fields.allowance, version: reward.version + 1 });
    await recordChange(ctx, "reward.changed", proposer, undefined, describeReward(fields));
  },
};

const remove: ProposalKind<DeleteArgs> = {
  area: "choresAndRewards",
  operation: "delete",
  parse: (raw) => {
    const o = asObject(raw);
    return { rewardId: parseId(o.rewardId, "rewardId"), version: parseVersion(o.version) };
  },
  check: async (ctx, args) => {
    await rewardFor(ctx, args.rewardId, args.version);
  },
  summarize: async (args, ctx) => `Delete the Reward ${(await rewardFor(ctx, args.rewardId)).title}`,
  apply: async (ctx, args, proposer) => {
    const reward = await rewardFor(ctx, args.rewardId, args.version);
    // Its waiting Purchases keep a copy of it, so a Parent can still give them.
    await ctx.db.delete("rewards", reward._id);
    await recordChange(ctx, "reward.deleted", proposer, undefined, reward.title);
  },
};

async function checkBuy(ctx: MutationCtx, args: BuyArgs, caller: Caller): Promise<{ reward: Doc<"rewards">; child: Doc<"members"> }> {
  if (caller.kind === "familyAgent" || caller.member.role !== "child") {
    throw new ConvexError("Only a Child buys Rewards, with their own Points");
  }
  // As the Child saw it: a changed cost, title or Allowance is a different buy.
  const reward = await rewardFor(ctx, args.rewardId, args.version);
  if ((await balanceOf(ctx, caller.member._id)) < reward.points) throw new ConvexError("Not enough Points");
  const waiting = await ctx.db
    .query("purchases")
    .withIndex("by_member_status", (q) => q.eq("memberId", caller.member._id).eq("status", "waiting"))
    .take(MAX_WAITING_PURCHASES);
  if (waiting.length >= MAX_WAITING_PURCHASES) {
    throw new ConvexError(`${MAX_WAITING_PURCHASES} Purchases already wait for a Parent; wait until a Parent gives them`);
  }
  return { reward, child: caller.member };
}

const buy: ProposalKind<BuyArgs> = {
  area: "choresAndRewards",
  operation: "doOwn",
  parse: (raw) => {
    const o = asObject(raw);
    return { rewardId: parseId(o.rewardId, "rewardId"), version: parseVersion(o.version) };
  },
  check: async (ctx, args, caller) => {
    await checkBuy(ctx, args, caller);
  },
  summarize: async (args, ctx) => `Buy the Reward ${describeReward(await rewardFor(ctx, args.rewardId))}`,
  apply: async (ctx, args, proposer) => {
    const { reward, child } = await checkBuy(ctx, args, proposer);
    const purchaseId = await ctx.db.insert("purchases", {
      memberId: child._id,
      rewardId: reward._id,
      title: reward.title,
      points: reward.points,
      allowance: reward.allowance,
      status: "waiting",
    });
    await changePoints(ctx, child._id, -reward.points, `Bought ${reward.title}`, { purchaseId });
    await recordChange(ctx, "reward.bought", proposer, child._id, describeReward(reward));
    await notify(ctx, await parentIds(ctx), { title: `${child.name} bought ${reward.title}`, body: "Give it when you can.", url: "/chores/rewards" });
  },
};

// Whether some Reward waits for a Parent to give it, for the Family Meeting. As with a Chore
// (waitsToConfirm in chores.ts), not how many, and no while the caller's Access is Off.
export async function waitsToGive(ctx: QueryCtx, caller: Caller): Promise<boolean> {
  if ((await levelFor(ctx, caller, "choresAndRewards")) === "off") return false;
  const one = await ctx.db
    .query("purchases")
    .withIndex("by_status_decided", (q) => q.eq("status", "waiting"))
    .first();
  return one !== null;
}

// A Member leaves: the Parent removing them refunds their waiting
// Purchases, since there is no one left to give them to.
export async function closePurchasesOf(ctx: MutationCtx, member: Doc<"members">, parent: Doc<"members">): Promise<void> {
  const waiting = await ctx.db
    .query("purchases")
    .withIndex("by_member_status", (q) => q.eq("memberId", member._id).eq("status", "waiting"))
    .take(MAX_WAITING_PURCHASES);
  for (const p of waiting) await refundPurchase(ctx, p, member, parent);
}

// The Points go back to the Child, in their history and the Activity.
export async function refundPurchase(ctx: MutationCtx, purchase: Doc<"purchases">, child: Doc<"members"> | null, parent: Doc<"members">): Promise<void> {
  await ctx.db.patch("purchases", purchase._id, { status: "refunded", decidedAt: Date.now(), decidedById: parent._id, decidedByName: parent.name });
  if (child) await changePoints(ctx, child._id, purchase.points, `Refund for ${purchase.title}`, { purchaseId: purchase._id, by: parent });
  await recordActivity(ctx, "purchase.refunded", parent._id, child, {
    area: "choresAndRewards",
    summary: `${purchase.title}: ${pointsText(purchase.points)}`,
  });
}

export const REWARD_KINDS = {
  "reward.add": add,
  "reward.edit": edit,
  "reward.delete": remove,
  "reward.buy": buy,
} satisfies Record<string, ProposalKind<any>>;
