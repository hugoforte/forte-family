import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { applyOrPropose } from "./lib/proposals";
import { changePoints } from "./lib/points";
import type { Caller } from "./lib/access";

const movie = { title: "Movie night", points: 40 };
const allowance = { title: "Allowance", points: 100, allowance: { amount: 500, currency: "USD" } };

async function setup(startingPoints = 0) {
  const t = newTest();
  const f = await familyWithParentAndChild(t);
  if (startingPoints) await t.run(async (ctx) => changePoints(ctx, f.childId, startingPoints, "Start"));
  return { t, ...f };
}

async function onlyReward(t: ReturnType<typeof newTest>) {
  const rewards = await t.run(async (ctx) => ctx.db.query("rewards").collect());
  expect(rewards).toHaveLength(1);
  return rewards[0];
}

async function pointsOf(t: ReturnType<typeof newTest>, asWho: ReturnType<ReturnType<typeof newTest>["withIdentity"]>, childId: Id<"members">) {
  return (await asWho.query(api.chores.list, {})).points.find((p) => p.memberId === childId)?.points;
}

async function agentOf(t: ReturnType<typeof newTest>, memberId: Id<"members">): Promise<Caller> {
  const member = await t.run(async (ctx) => (await ctx.db.get("members", memberId))!);
  return { kind: "agent", member };
}

describe("a Parent's Rewards", () => {
  it("adds, changes and deletes Rewards, and records each", async () => {
    const { t, asParent } = await setup();
    expect(await asParent.mutation(api.rewards.add, allowance)).toEqual({ status: "applied" });
    const reward = await onlyReward(t);
    await asParent.mutation(api.rewards.edit, { ...allowance, points: 120, rewardId: reward._id, version: 1 });
    expect(await onlyReward(t)).toMatchObject({ points: 120, version: 2, allowance: { amount: 500, currency: "USD" } });
    await asParent.mutation(api.rewards.edit, { title: "Allowance", points: 120, rewardId: reward._id, version: 2 });
    expect((await onlyReward(t)).allowance).toBeUndefined();
    await asParent.mutation(api.rewards.remove, { rewardId: reward._id, version: 3 });
    const activity = await t.run(async (ctx) => ctx.db.query("activity").order("desc").take(3));
    expect(activity.map((a) => [a.action, a.summary])).toEqual([
      ["reward.deleted", "Allowance"],
      ["reward.changed", "Allowance (120 Points)"],
      ["reward.changed", "Allowance (120 Points, $5.00)"],
    ]);
  });

  it("refuses a Reward with a bad cost or Allowance", async () => {
    const { asParent } = await setup();
    await expect(asParent.mutation(api.rewards.add, { ...movie, points: 0 })).rejects.toMatchObject({ data: "A Reward costs from 1 to 100000 Points" });
    await expect(asParent.mutation(api.rewards.add, { ...allowance, allowance: { amount: 5.5, currency: "USD" } })).rejects.toMatchObject({
      data: "An Allowance is more than nothing, in whole cents",
    });
  });
});

describe("buying a Reward", () => {
  it("spends the Child's Points at once, and waits for a Parent to give it", async () => {
    const { t, asParent, asChild, childId } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    expect(await asChild.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 })).toEqual({ status: "applied" });
    expect(await pointsOf(t, asChild, childId)).toBe(10);
    const { waiting } = await asParent.query(api.rewards.list, {});
    expect(waiting).toEqual([expect.objectContaining({ title: "Movie night", points: 40, memberName: "Sam", status: "waiting" })]);

    await asParent.mutation(api.rewards.give, { purchaseId: waiting[0]._id });
    const after = await asChild.query(api.rewards.list, {});
    expect(after.waiting).toEqual([]);
    expect(after.recent).toEqual([expect.objectContaining({ title: "Movie night", status: "given", decidedByName: "Pat" })]);
    const history = await asChild.query(api.chores.pointsHistory, { memberId: childId });
    expect(history[0]).toMatchObject({ amount: -40, balanceAfter: 10, note: "Bought Movie night" });
  });

  it("gives the Points back when a Parent refunds the Purchase", async () => {
    const { t, asParent, asChild, childId } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 });
    const [purchase] = (await asParent.query(api.rewards.list, {})).waiting;
    await asParent.mutation(api.rewards.refund, { purchaseId: purchase._id });
    expect(await pointsOf(t, asChild, childId)).toBe(50);
    await expect(asParent.mutation(api.rewards.give, { purchaseId: purchase._id })).rejects.toMatchObject({
      data: "The Purchase of Movie night was already decided",
    });
  });

  it("refuses a Child without enough Points, and a cost that changed since", async () => {
    const { t, asParent, asChild } = await setup(30);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await expect(asChild.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 })).rejects.toMatchObject({ data: "Not enough Points" });
    await asParent.mutation(api.rewards.edit, { ...movie, points: 20, rewardId: reward._id, version: 1 });
    await expect(asChild.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 })).rejects.toMatchObject({
      data: "The Reward Movie night now costs 20 Points; look at it again",
    });
  });

  it("lets only a Child buy, and only a Parent give or refund", async () => {
    const { t, asParent, asChild } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await expect(asParent.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 })).rejects.toMatchObject({
      data: "Only a Child buys Rewards, with their own Points",
    });
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 });
    const [purchase] = (await asParent.query(api.rewards.list, {})).waiting;
    await expect(asChild.mutation(api.rewards.give, { purchaseId: purchase._id })).rejects.toThrow("Only a Parent");
    await expect(asChild.mutation(api.rewards.refund, { purchaseId: purchase._id })).rejects.toThrow("Only a Parent");
  });

  it("keeps a waiting Purchase after its Reward is deleted", async () => {
    const { t, asParent, asChild } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 });
    await asParent.mutation(api.rewards.remove, { rewardId: reward._id, version: 1 });
    const [purchase] = (await asParent.query(api.rewards.list, {})).waiting;
    await asParent.mutation(api.rewards.give, { purchaseId: purchase._id });
  });

  it("closes a leaving Child's waiting Purchases", async () => {
    const { t, asParent, asChild, childId } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 });
    await asParent.mutation(api.members.remove, { memberId: childId });
    expect((await asParent.query(api.rewards.list, {})).waiting).toEqual([]);
  });
});

describe("Proposals about Rewards", () => {
  it("makes a Child's new Reward a Proposal", async () => {
    const { t, asParent, asChild } = await setup();
    expect((await asChild.mutation(api.rewards.add, { ...movie, points: 1 })).status).toBe("proposed");
    expect(await t.run(async (ctx) => ctx.db.query("rewards").collect())).toEqual([]);
    const [proposal] = (await asParent.query(api.proposals.pending, {})).entries;
    expect(proposal.summary).toBe("Add the Reward Movie night (1 Point)");
  });

  it("makes a Parent's Agent's new or changed Reward a Proposal even at Act", async () => {
    const { t, asParent, parentId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: parentId }, area: "choresAndRewards", level: "act" });
    const agent = await agentOf(t, parentId);
    expect((await t.run(async (ctx) => applyOrPropose(ctx, agent, "reward.add", movie))).status).toBe("proposed");
  });

  it("lets a Child's Agent buy for the Child at Act", async () => {
    const { t, asParent, childId } = await setup(50);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "choresAndRewards", level: "act" });
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    const agent = await agentOf(t, childId);
    expect(await t.run(async (ctx) => applyOrPropose(ctx, agent, "reward.buy", { rewardId: reward._id, points: 40 }))).toEqual({ status: "applied" });
  });

  it("checks the Points again when a Purchase proposed at Suggest is approved", async () => {
    const { t, asParent, asChild, childId } = await setup(50);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "choresAndRewards", level: "suggest" });
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    expect((await asChild.mutation(api.rewards.buy, { rewardId: reward._id, points: 40 })).status).toBe("proposed");
    await t.run(async (ctx) => changePoints(ctx, childId, -20, "Spent elsewhere"));
    const [proposal] = (await asParent.query(api.proposals.pending, {})).entries;
    await expect(asParent.mutation(api.proposals.decide, { proposalId: proposal._id, approve: true })).rejects.toMatchObject({
      data: "Not enough Points",
    });
  });
});
