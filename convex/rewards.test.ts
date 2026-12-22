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

  it("makes nothing of a save that changes nothing", async () => {
    const { t, asParent, asChild } = await setup();
    await asParent.mutation(api.rewards.add, allowance);
    const reward = await onlyReward(t);
    const before = await t.run(async (ctx) => ctx.db.query("activity").collect());
    expect(await asParent.mutation(api.rewards.edit, { ...allowance, rewardId: reward._id, version: 1 })).toEqual({ status: "unchanged" });
    expect(await asChild.mutation(api.rewards.edit, { ...allowance, rewardId: reward._id, version: 1 })).toEqual({ status: "unchanged" });
    expect((await onlyReward(t)).version).toBe(1);
    expect(await t.run(async (ctx) => ctx.db.query("activity").collect())).toHaveLength(before.length);
    expect((await asParent.query(api.proposals.pending, {})).entries).toEqual([]);
  });

  it("holds at most 100 Rewards", async () => {
    const { t, asParent } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 100; i++) await ctx.db.insert("rewards", { title: `Reward ${i}`, points: 1, version: 1 });
    });
    await expect(asParent.mutation(api.rewards.add, movie)).rejects.toMatchObject({ data: "A Family has at most 100 Rewards" });
  });

  it("shows Rewards only to a Member with Access", async () => {
    const { asParent, asChild, childId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "choresAndRewards", level: "off" });
    await expect(asChild.query(api.rewards.list, {})).rejects.toThrow("No Access");
  });

  it("tells a Member with no Access nothing of a Reward they edit, whatever its id and version", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await asParent.mutation(api.rewards.edit, { ...movie, points: 50, rewardId: reward._id, version: 1 });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "choresAndRewards", level: "off" });
    const gone = await t.run(async (ctx) => {
      const id = await ctx.db.insert("rewards", { title: "Gone", points: 1, version: 1 });
      await ctx.db.delete("rewards", id);
      return id;
    });
    // Stale, unchanged at the current version, and deleted: each read first would say so.
    for (const [rewardId, version, points] of [
      [reward._id, 1, movie.points],
      [reward._id, 2, 50],
      [gone, 1, movie.points],
    ] as const) {
      await expect(asChild.mutation(api.rewards.edit, { ...movie, points, rewardId, version })).rejects.toMatchObject({ data: "No Access to Chores and Rewards" });
    }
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
    expect(await asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 })).toEqual({ status: "applied" });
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
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 });
    const [purchase] = (await asParent.query(api.rewards.list, {})).waiting;
    await asParent.mutation(api.rewards.refund, { purchaseId: purchase._id });
    expect(await pointsOf(t, asChild, childId)).toBe(50);
    await expect(asParent.mutation(api.rewards.give, { purchaseId: purchase._id })).rejects.toMatchObject({
      data: "The Purchase of Movie night was already decided",
    });
  });

  it("refuses a Child without enough Points, and a Reward that changed since", async () => {
    const { t, asParent, asChild } = await setup(30);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await expect(asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 })).rejects.toMatchObject({ data: "Not enough Points" });
    await asParent.mutation(api.rewards.edit, { ...movie, points: 20, rewardId: reward._id, version: 1 });
    await expect(asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 })).rejects.toMatchObject({
      data: "The Reward Movie night changed since; look at it again",
    });
  });

  it("refuses buying an Allowance whose money changed but not its cost", async () => {
    const { t, asParent, asChild } = await setup(200);
    await asParent.mutation(api.rewards.add, { title: "Allowance", points: 100, allowance: { amount: 500, currency: "USD" } });
    const reward = await onlyReward(t);
    await asParent.mutation(api.rewards.edit, { title: "Allowance", points: 100, allowance: { amount: 100, currency: "USD" }, rewardId: reward._id, version: 1 });
    await expect(asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 })).rejects.toMatchObject({
      data: "The Reward Allowance changed since; look at it again",
    });
    expect(await t.run(async (ctx) => ctx.db.query("purchases").collect())).toEqual([]);
  });

  it("lets only a Child buy, and only a Parent give or refund", async () => {
    const { t, asParent, asChild } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await expect(asParent.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 })).rejects.toMatchObject({
      data: "Only a Child buys Rewards, with their own Points",
    });
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 });
    const [purchase] = (await asParent.query(api.rewards.list, {})).waiting;
    await expect(asChild.mutation(api.rewards.give, { purchaseId: purchase._id })).rejects.toThrow("Only a Parent");
    await expect(asChild.mutation(api.rewards.refund, { purchaseId: purchase._id })).rejects.toThrow("Only a Parent");
  });

  it("keeps a waiting Purchase after its Reward is deleted", async () => {
    const { t, asParent, asChild } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 });
    await asParent.mutation(api.rewards.remove, { rewardId: reward._id, version: 1 });
    const [purchase] = (await asParent.query(api.rewards.list, {})).waiting;
    await asParent.mutation(api.rewards.give, { purchaseId: purchase._id });
    expect((await asParent.query(api.rewards.list, {})).recent).toEqual([expect.objectContaining({ title: "Movie night", status: "given" })]);
  });

  it("refunds a leaving Child's waiting Purchases, in their Points and the Activity", async () => {
    const { t, asParent, asChild, childId } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 });
    await asParent.mutation(api.members.remove, { memberId: childId });
    const { waiting, recent } = await asParent.query(api.rewards.list, {});
    expect(waiting).toEqual([]);
    expect(recent).toEqual([expect.objectContaining({ title: "Movie night", status: "refunded", decidedByName: "Pat" })]);
    const entries = await t.run(async (ctx) => ctx.db.query("pointEntries").collect());
    expect(entries.at(-1)).toMatchObject({ memberId: childId, amount: 40, balanceAfter: 50, note: "Refund for Movie night" });
    const actions = (await t.run(async (ctx) => ctx.db.query("activity").collect())).map((a) => a.action);
    expect(actions).toContain("purchase.refunded");
  });

  it("lists the Purchases decided last first, however old the Purchase", async () => {
    const { t, asParent, childId } = await setup();
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await t.run(async (ctx) => {
      const purchase = (title: string, decidedAt: number) =>
        ctx.db.insert("purchases", { memberId: childId, rewardId: reward._id, title, points: 1, status: "given", decidedAt });
      await purchase("Bought first, given last", 1_000_000);
      for (let i = 0; i < 30; i++) await purchase(`Newer ${i}`, i);
    });
    const { recent } = await asParent.query(api.rewards.list, {});
    expect(recent).toHaveLength(30);
    expect(recent[0].title).toBe("Bought first, given last");
  });

  it("lets at most 20 of a Child's Purchases wait", async () => {
    const { t, asParent, asChild, childId } = await setup(50);
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < 20; i++) await ctx.db.insert("purchases", { memberId: childId, rewardId: reward._id, title: "Old", points: 1, status: "waiting" });
    });
    await expect(asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 })).rejects.toMatchObject({
      data: "20 Purchases already wait for a Parent; wait until a Parent gives them",
    });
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
    expect(await t.run(async (ctx) => applyOrPropose(ctx, agent, "reward.buy", { rewardId: reward._id, version: 1 }))).toEqual({ status: "applied" });
  });

  it("lets no Parent's Agent or Family Agent buy", async () => {
    const { t, asParent, parentId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: parentId }, area: "choresAndRewards", level: "act" });
    await asParent.mutation(api.access.set, { subject: { kind: "familyAgent" }, area: "choresAndRewards", level: "act" });
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    for (const agent of [await agentOf(t, parentId), { kind: "familyAgent" } as const]) {
      await expect(t.run(async (ctx) => applyOrPropose(ctx, agent, "reward.buy", { rewardId: reward._id, version: 1 }))).rejects.toMatchObject({
        data: "Only a Child buys Rewards, with their own Points",
      });
    }
  });

  it("says what a Child's change or deletion of a Reward would do", async () => {
    const { t, asParent, asChild } = await setup();
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    await asChild.mutation(api.rewards.edit, { ...movie, points: 5, rewardId: reward._id, version: 1 });
    await asChild.mutation(api.rewards.remove, { rewardId: reward._id, version: 1 });
    const summaries = (await asParent.query(api.proposals.pending, {})).entries.map((e) => e.summary);
    expect(summaries.sort()).toEqual(["Change the Reward Movie night to Movie night (5 Points)", "Delete the Reward Movie night"]);
    expect((await onlyReward(t)).points).toBe(40);
  });

  it("refuses to approve a Purchase whose Reward is gone or changed since", async () => {
    const { t, asParent, asChild, childId } = await setup(50);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "choresAndRewards", level: "suggest" });
    await asParent.mutation(api.rewards.add, movie);
    await asParent.mutation(api.rewards.add, { title: "Game", points: 10 });
    const rewards = await t.run(async (ctx) => ctx.db.query("rewards").collect());
    const [film, game] = [rewards.find((r) => r.title === "Movie night")!, rewards.find((r) => r.title === "Game")!];
    await asChild.mutation(api.rewards.buy, { rewardId: film._id, version: 1 });
    await asChild.mutation(api.rewards.buy, { rewardId: game._id, version: 1 });
    await asParent.mutation(api.rewards.remove, { rewardId: film._id, version: 1 });
    await asParent.mutation(api.rewards.edit, { title: "Game", points: 15, rewardId: game._id, version: 1 });
    const pending = (await asParent.query(api.proposals.pending, {})).entries;
    const decide = (text: string) => asParent.mutation(api.proposals.decide, { proposalId: pending.find((p) => p.summary.includes(text))!._id, approve: true });
    await expect(decide("Movie night")).rejects.toMatchObject({ data: "That Reward is gone" });
    await expect(decide("Game")).rejects.toMatchObject({ data: "The Reward Game changed since; look at it again" });
    expect(await pointsOf(t, asParent, childId)).toBe(50);
  });

  it("checks the Points again when a Purchase proposed at Suggest is approved", async () => {
    const { t, asParent, asChild, childId } = await setup(50);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "choresAndRewards", level: "suggest" });
    await asParent.mutation(api.rewards.add, movie);
    const reward = await onlyReward(t);
    expect((await asChild.mutation(api.rewards.buy, { rewardId: reward._id, version: 1 })).status).toBe("proposed");
    await t.run(async (ctx) => changePoints(ctx, childId, -20, "Spent elsewhere"));
    const [proposal] = (await asParent.query(api.proposals.pending, {})).entries;
    await expect(asParent.mutation(api.proposals.decide, { proposalId: proposal._id, approve: true })).rejects.toMatchObject({
      data: "Not enough Points",
    });
  });
});
