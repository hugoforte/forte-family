import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { changePoints } from "./lib/points";
import { familyWithParentAndChild, newTest } from "./test.setup";

const PARENT = "user_parent";
const CHILD = "user_child";
const as = (workosUserId: string, args: Record<string, unknown> = {}) => ({ workosUserId, arguments: JSON.stringify(args) });

async function setup(level: "off" | "see" | "suggest" | "act" = "act") {
  const t = newTest();
  const f = await familyWithParentAndChild(t);
  for (const memberId of [f.parentId, f.childId]) {
    await f.asParent.mutation(api.access.set, { subject: { kind: "agent", memberId }, area: "choresAndRewards", level });
  }
  return { t, ...f };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function pending(asParent: Setup["asParent"]) {
  return (await asParent.query(api.proposals.pending, {})).entries.map((e) => e.summary.replace(/\s/g, " "));
}

async function choreFor(t: Setup["t"], asParent: Setup["asParent"], assigneeId: Setup["childId"]) {
  await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, repeats: "never", timeZone: "UTC", assigneeId });
  return (await t.run(async (ctx) => ctx.db.query("chores").collect()))[0];
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-01T12:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the Chores tools", () => {
  it("list the Chores with who each is for and when it is due in which time zone", async () => {
    const { t, asParent, childId } = await setup("see");
    await asParent.mutation(api.chores.add, { title: "Dishes", points: 3, dueAt: Date.parse("2026-12-02T23:00:00Z"), repeats: "daily", timeZone: "America/New_York", assigneeId: childId });
    await asParent.mutation(api.chores.add, { title: "Trash", points: 1, repeats: "never", timeZone: "UTC" });
    const { chores } = await t.query(internal.mcpChores.listChores, { workosUserId: CHILD });
    expect(chores).toEqual([
      expect.objectContaining({ title: "Dishes", points: 3, for: "Sam", due: "2026-12-02T23:00:00.000Z", timeZone: "America/New_York", repeats: "daily", status: "to do" }),
      expect.objectContaining({ title: "Trash", for: "any Child", status: "to do" }),
    ]);
  });

  it("let a Parent's Agent at Act add a Chore for any Child, and make giving one to a Child a Proposal", async () => {
    const { t, asParent } = await setup();
    expect(await t.mutation(internal.mcpChores.addChore, as(PARENT, { title: "Trash", points: 1 }))).toEqual({ status: "done" });
    const proposed = await t.mutation(
      internal.mcpChores.addChore,
      as(PARENT, { title: "Dishes", points: 3, for: "sam", due: "2026-12-02T18:00:00-05:00", repeats: "weekly", timeZone: "America/New_York" }),
    );
    expect(proposed).toMatchObject({ status: "proposed" });
    expect(await pending(asParent)).toEqual([expect.stringContaining("Add the Chore Dishes")]);
    const chores = await t.run(async (ctx) => ctx.db.query("chores").collect());
    expect(chores.map((c) => c.title)).toEqual(["Trash"]);
  });

  it("make a Child's Agent's new Chore a Proposal, and let it mark the Child's Chore done", async () => {
    const { t, asParent, childId } = await setup();
    expect(await t.mutation(internal.mcpChores.addChore, as(CHILD, { title: "Bake", points: 50 }))).toMatchObject({ status: "proposed" });
    const chore = await choreFor(t, asParent, childId);
    await expect(t.mutation(internal.mcpChores.markChoreDone, as(PARENT, { choreId: chore._id }))).rejects.toMatchObject({
      data: "Only the Child who does a Chore marks it done; a Parent confirms it",
    });
    expect(await t.mutation(internal.mcpChores.markChoreDone, as(CHILD, { choreId: chore._id }))).toEqual({ status: "done" });
    expect((await t.run(async (ctx) => ctx.db.get("chores", chore._id)))!.status).toBe("done");
  });

  it("refuse to mark another Child's Chore done", async () => {
    const { t, asParent } = await setup();
    const robinId = await asParent.mutation(api.members.add, { name: "Robin", email: "robin@example.org", role: "child" });
    const chore = await choreFor(t, asParent, robinId);
    await expect(t.mutation(internal.mcpChores.markChoreDone, as(CHILD, { choreId: chore._id }))).rejects.toMatchObject({ data: expect.stringContaining("someone else's") });
    expect((await t.run(async (ctx) => ctx.db.get("chores", chore._id)))!.status).toBe("open");
  });

  it("make marking a Chore done a Proposal at Suggest, and refuse every change at See", async () => {
    const suggest = await setup("suggest");
    const chore = await choreFor(suggest.t, suggest.asParent, suggest.childId);
    expect(await suggest.t.mutation(internal.mcpChores.markChoreDone, as(CHILD, { choreId: chore._id }))).toMatchObject({ status: "proposed" });
    expect(await suggest.t.mutation(internal.mcpChores.addChore, as(PARENT, { title: "Trash", points: 1 }))).toMatchObject({ status: "proposed" });

    const see = await setup("see");
    const seen = await choreFor(see.t, see.asParent, see.childId);
    const reward = await see.asParent.mutation(api.rewards.add, { title: "TV", points: 5 });
    expect(reward.status).toBe("applied");
    const [tv] = (await see.t.query(internal.mcpChores.listRewards, { workosUserId: PARENT })).rewards;
    for (const refused of [
      see.t.mutation(internal.mcpChores.markChoreDone, as(CHILD, { choreId: seen._id })),
      see.t.mutation(internal.mcpChores.addChore, as(PARENT, { title: "Trash", points: 1 })),
      see.t.mutation(internal.mcpChores.changeReward, as(PARENT, { rewardId: tv.rewardId, points: 6 })),
      see.t.mutation(internal.mcpChores.buyReward, as(CHILD, { rewardId: tv.rewardId, version: 1 })),
    ]) {
      await expect(refused).rejects.toMatchObject({ data: expect.stringContaining("Chores and Rewards") });
    }
    expect(await pending(see.asParent)).toEqual([]);
  });

  it("refuse arguments that do not make a Chore, saying why", async () => {
    const { t } = await setup();
    const add = (args: Record<string, unknown>) => t.mutation(internal.mcpChores.addChore, as(PARENT, { title: "Dishes", points: 3, ...args }));
    await expect(add({ for: "Robin" })).rejects.toMatchObject({ data: "No Child is called Robin" });
    await expect(add({ for: "Pat" })).rejects.toMatchObject({ data: "No Child is called Pat" });
    await expect(add({ due: "tomorrow" })).rejects.toMatchObject({ data: expect.stringContaining("ISO 8601") });
    await expect(add({ due: "2026-02-30T10:00Z", timeZone: "UTC" })).rejects.toMatchObject({ data: "2026-02-30T10:00Z is not a real time" });
    await expect(add({ due: "2026-12-02T24:30:00Z", timeZone: "UTC" })).rejects.toMatchObject({ data: "2026-12-02T24:30:00Z is not a real time" });
    await expect(add({ due: "2026-12-02T18:00:00Z" })).rejects.toMatchObject({ data: expect.stringContaining("needs timeZone") });
    await expect(add({ repeats: "hourly" })).rejects.toMatchObject({ data: expect.stringContaining("repeats is one of") });
    await expect(add({ points: 0 })).rejects.toMatchObject({ data: "A Chore earns from 1 to 1000 Points" });
    await expect(add({ title: { $evil: 1 } })).rejects.toMatchObject({ data: expect.stringContaining("A Chore") });
    await expect(t.mutation(internal.mcpChores.markChoreDone, as(CHILD, { choreId: "nope" }))).rejects.toMatchObject({ data: "That Chore is gone" });
    await expect(t.mutation(internal.mcpChores.markChoreDone, as(CHILD, { choreId: { $x: 1 } }))).rejects.toMatchObject({ data: expect.stringContaining("choreId") });
  });

  it("show nothing and change nothing for an Agent with Off", async () => {
    const { t } = await setup("off");
    await expect(t.query(internal.mcpChores.listChores, { workosUserId: CHILD })).rejects.toMatchObject({ data: "No Access to Chores and Rewards" });
    await expect(t.mutation(internal.mcpChores.addChore, as(PARENT, { title: "Trash", points: 1 }))).rejects.toMatchObject({ data: "No Access to Chores and Rewards" });
    await expect(t.query(internal.mcpChores.points, as(CHILD))).rejects.toMatchObject({ data: "No Access to Chores and Rewards" });
  });
});

describe("the Rewards tools", () => {
  it("list the Rewards with their Allowance, and make every new or changed Reward a Proposal", async () => {
    const { t, asParent } = await setup();
    await asParent.mutation(api.rewards.add, { title: "Weekly money", points: 50, allowance: { amount: 500, currency: "USD" } });
    const { rewards } = await t.query(internal.mcpChores.listRewards, { workosUserId: PARENT });
    expect(rewards).toEqual([{ rewardId: expect.any(String), version: 1, title: "Weekly money", points: 50, allowance: "$5.00" }]);

    expect(await t.mutation(internal.mcpChores.addReward, as(PARENT, { title: "Movie night", points: 40, allowance: { amount: "2,50", currency: "sek" } }))).toMatchObject({
      status: "proposed",
    });
    expect(await t.mutation(internal.mcpChores.changeReward, as(PARENT, { rewardId: rewards[0].rewardId, points: 60 }))).toMatchObject({ status: "proposed" });
    expect(await t.mutation(internal.mcpChores.changeReward, as(PARENT, { rewardId: rewards[0].rewardId, allowance: null }))).toMatchObject({ status: "proposed" });
    expect((await pending(asParent)).sort()).toEqual([
      "Add the Reward Movie night (40 Points, SEK 2.50)",
      "Change the Reward Weekly money to Weekly money (50 Points)",
      "Change the Reward Weekly money to Weekly money (60 Points, $5.00)",
    ]);
  });

  it("make no Proposal for a change that changes nothing", async () => {
    const { t, asParent } = await setup();
    await asParent.mutation(api.rewards.add, { title: "TV", points: 5, allowance: { amount: 500, currency: "USD" } });
    const [tv] = (await t.query(internal.mcpChores.listRewards, { workosUserId: PARENT })).rewards;
    for (const args of [{}, { title: "TV", points: 5 }, { allowance: { amount: "5", currency: "usd" } }]) {
      expect(await t.mutation(internal.mcpChores.changeReward, as(PARENT, { rewardId: tv.rewardId, ...args }))).toEqual({ status: "unchanged" });
    }
    expect(await pending(asParent)).toEqual([]);
  });

  it("let a Child's Agent buy a Reward with the Child's Points, and no one else's Agent", async () => {
    const { t, asParent, childId } = await setup();
    await asParent.mutation(api.rewards.add, { title: "TV", points: 5 });
    const [tv] = (await t.query(internal.mcpChores.listRewards, { workosUserId: CHILD })).rewards;
    expect(tv.version).toBe(1);
    await expect(t.mutation(internal.mcpChores.buyReward, as(CHILD, { rewardId: tv.rewardId, version: 1 }))).rejects.toMatchObject({ data: "Not enough Points" });
    await t.run(async (ctx) => {
      await changePoints(ctx, childId, 8, "Dishes");
    });
    await expect(t.mutation(internal.mcpChores.buyReward, as(CHILD, { rewardId: tv.rewardId, version: 2 }))).rejects.toMatchObject({ data: expect.stringContaining("changed since") });
    await expect(t.mutation(internal.mcpChores.buyReward, as(PARENT, { rewardId: tv.rewardId, version: 1 }))).rejects.toMatchObject({
      data: "Only a Child buys Rewards, with their own Points",
    });
    expect(await t.mutation(internal.mcpChores.buyReward, as(CHILD, { rewardId: tv.rewardId, version: 1 }))).toEqual({ status: "done" });
    expect(await t.query(internal.mcpChores.points, as(CHILD))).toEqual({ points: [{ child: "Sam", points: 3 }] });
  });

  it("refuse an Allowance that is not money, and a Reward that is gone", async () => {
    const { t } = await setup();
    await expect(t.mutation(internal.mcpChores.addReward, as(PARENT, { title: "Cash", points: 5, allowance: { amount: 5, currency: "USD" } }))).rejects.toMatchObject({
      data: expect.stringContaining("allowance is { amount, currency }"),
    });
    await expect(t.mutation(internal.mcpChores.addReward, as(PARENT, { title: "Cash", points: 5, allowance: { amount: "5", currency: "ZZZ" } }))).rejects.toMatchObject({
      data: "That is not a currency",
    });
    await expect(t.mutation(internal.mcpChores.changeReward, as(PARENT, { rewardId: "gone", points: 5 }))).rejects.toMatchObject({ data: "That Reward is gone" });
  });

  it("tell every Child's Points, and one Child's history", async () => {
    const { t, childId } = await setup("see");
    await t.run(async (ctx) => {
      await changePoints(ctx, childId, 10, "Dishes");
      await changePoints(ctx, childId, -4, "Bought Ice cream");
    });
    expect(await t.query(internal.mcpChores.points, as(CHILD))).toEqual({ points: [{ child: "Sam", points: 6 }] });
    const { history } = await t.query(internal.mcpChores.points, as(CHILD, { child: "Sam" }));
    expect(history!.map((h) => [h.note, h.amount, h.balanceAfter])).toEqual([
      ["Bought Ice cream", -4, 6],
      ["Dishes", 10, 10],
    ]);
    await expect(t.query(internal.mcpChores.points, as(CHILD, { child: 5 }))).rejects.toMatchObject({ data: "child is a Child's name" });
  });
});
