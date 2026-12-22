import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { applyOrPropose } from "./lib/proposals";
import { changePoints } from "./lib/points";
import type { Caller } from "./lib/access";

const NY = "America/New_York";
const feedCat = { title: "Feed the cat", points: 5, repeats: "never" as const, timeZone: NY };

async function setup() {
  const t = newTest();
  const f = await familyWithParentAndChild(t);
  return { t, ...f };
}

async function onlyChore(t: ReturnType<typeof newTest>) {
  const chores = await t.run(async (ctx) => ctx.db.query("chores").collect());
  expect(chores).toHaveLength(1);
  return chores[0];
}

async function agentOf(t: ReturnType<typeof newTest>, memberId: Id<"members">): Promise<Caller> {
  const member = await t.run(async (ctx) => (await ctx.db.get("members", memberId))!);
  return { kind: "agent", member };
}

describe("a Parent's Chores", () => {
  it("adds a Chore for a Child at once, and records it", async () => {
    const { t, asParent, childId } = await setup();
    expect(await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId })).toEqual({ status: "applied" });
    const chore = await onlyChore(t);
    expect(chore).toMatchObject({ title: "Feed the cat", points: 5, assigneeId: childId, status: "open", version: 1 });
    const activity = await t.run(async (ctx) => ctx.db.query("activity").order("desc").first());
    expect(activity).toMatchObject({ action: "chore.added", actorName: "Pat", subjectName: "Sam", summary: "Feed the cat (5 Points, for Sam)" });
  });

  it("refuses a Chore with no title, bad Points, or a repeat with no due time", async () => {
    const { asParent } = await setup();
    await expect(asParent.mutation(api.chores.add, { ...feedCat, title: " " })).rejects.toMatchObject({ data: "A Chore needs a title" });
    await expect(asParent.mutation(api.chores.add, { ...feedCat, points: 1.5 })).rejects.toMatchObject({ data: "A Chore earns from 1 to 1000 Points" });
    await expect(asParent.mutation(api.chores.add, { ...feedCat, repeats: "daily" })).rejects.toMatchObject({
      data: "A repeating Chore needs a due time",
    });
    await expect(asParent.mutation(api.chores.add, { ...feedCat, timeZone: "Mars/Olympus" })).rejects.toMatchObject({
      data: "That is not a time zone",
    });
  });

  it("refuses to give a Chore to a Parent", async () => {
    const { asParent, parentId } = await setup();
    await expect(asParent.mutation(api.chores.add, { ...feedCat, assigneeId: parentId })).rejects.toMatchObject({
      data: "Only a Child does Chores",
    });
  });

  it("edits a Chore only as it was seen", async () => {
    const { t, asParent } = await setup();
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    await asParent.mutation(api.chores.edit, { ...feedCat, points: 7, choreId: chore._id, version: 1 });
    expect(await onlyChore(t)).toMatchObject({ points: 7, version: 2 });
    await expect(asParent.mutation(api.chores.edit, { ...feedCat, points: 9, choreId: chore._id, version: 1 })).rejects.toMatchObject({
      data: "The Chore Feed the cat changed since; look at it again",
    });
  });

  it("keeps a reassignment made while an edit was open, and refuses changing the assignee over it", async () => {
    const { t, asParent, childId } = await setup();
    const robinId = await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    // One Parent opens Edit with the Chore for the Child; another gives it to Robin meanwhile.
    await asParent.mutation(api.chores.edit, { ...feedCat, choreId: chore._id, version: 1, assigneeId: robinId });
    await asParent.mutation(api.chores.edit, { ...feedCat, points: 7, choreId: chore._id, version: 1, assigneeId: childId, openedAssigneeId: childId });
    expect(await onlyChore(t)).toMatchObject({ points: 7, assigneeId: robinId });
    await expect(
      asParent.mutation(api.chores.edit, { ...feedCat, points: 7, choreId: chore._id, version: 2, assigneeId: undefined, openedAssigneeId: childId }),
    ).rejects.toMatchObject({ data: "The Chore Feed the cat changed since; look at it again" });
    expect((await onlyChore(t)).assigneeId).toBe(robinId);
  });

  it("deletes a Chore", async () => {
    const { t, asParent } = await setup();
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    await asParent.mutation(api.chores.remove, { choreId: chore._id, version: 1 });
    expect(await t.run(async (ctx) => ctx.db.query("chores").collect())).toEqual([]);
  });
});

describe("doing a Chore", () => {
  it("is marked done by its Child, confirmed by a Parent, and earns its Points", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    expect(await asChild.mutation(api.chores.markDone, { choreId: chore._id })).toEqual({ status: "applied" });
    expect(await onlyChore(t)).toMatchObject({ status: "done", doneById: childId });

    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    expect(await onlyChore(t)).toMatchObject({ status: "confirmed", confirmedByName: "Pat" });
    const list = await asChild.query(api.chores.list, {});
    expect(list.points).toEqual([{ memberId: childId, name: "Sam", points: 5 }]);
    expect(list.chores).toEqual([]);
    expect(list.confirmed.map((c) => c.title)).toEqual(["Feed the cat"]);
    const history = await asChild.query(api.chores.pointsHistory, { memberId: childId });
    expect(history).toEqual([expect.objectContaining({ amount: 5, balanceAfter: 5, note: "Feed the cat", byName: "Pat" })]);
    const activity = await t.run(async (ctx) => ctx.db.query("activity").order("desc").take(2));
    expect(activity.map((a) => [a.action, a.summary])).toEqual([
      ["chore.confirmed", "Feed the cat: 5 Points"],
      ["chore.done", "Feed the cat"],
    ]);
  });

  it("lets any Child do a Chore open to all, and pays whoever did it", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    expect((await asParent.query(api.chores.list, {})).points).toEqual([{ memberId: childId, name: "Sam", points: 5 }]);
  });

  it("refuses a Child marking someone else's Chore done, and a Parent marking one done", async () => {
    const { t, asParent, asChild } = await setup();
    const robinId = await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: robinId });
    const chore = await onlyChore(t);
    await expect(asChild.mutation(api.chores.markDone, { choreId: chore._id })).rejects.toMatchObject({
      data: "The Chore Feed the cat is someone else's",
    });
    await expect(asParent.mutation(api.chores.markDone, { choreId: chore._id })).rejects.toMatchObject({
      data: "Only the Child who does a Chore marks it done; a Parent confirms it",
    });
  });

  it("lets only a Parent confirm or send back", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await expect(asChild.mutation(api.chores.confirm, { choreId: chore._id })).rejects.toThrow("Only a Parent");
    await asParent.mutation(api.chores.sendBack, { choreId: chore._id });
    const back = await onlyChore(t);
    expect(back.status).toBe("open");
    expect(back.doneById).toBeUndefined();
  });

  it("lets a Parent confirm an assigned Chore its Child forgot to mark, but not one nobody did", async () => {
    const { t, asParent, childId } = await setup();
    await asParent.mutation(api.chores.add, feedCat);
    const open = await onlyChore(t);
    await expect(asParent.mutation(api.chores.confirm, { choreId: open._id })).rejects.toMatchObject({
      data: "No Child has done the Chore Feed the cat yet; give it to one first",
    });
    await asParent.mutation(api.chores.edit, { ...feedCat, choreId: open._id, version: 1, assigneeId: childId });
    await asParent.mutation(api.chores.confirm, { choreId: open._id });
    expect((await asParent.query(api.chores.list, {})).points[0].points).toBe(5);
    await expect(asParent.mutation(api.chores.confirm, { choreId: open._id })).rejects.toMatchObject({
      data: "The Chore Feed the cat is already confirmed",
    });
  });

  it("adds a repeating Chore's next one at the same wall-clock time when confirmed", async () => {
    const { t, asParent, asChild, childId } = await setup();
    const dueAt = Date.now() + 60 * 60 * 1000;
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId, dueAt, repeats: "daily" });
    const chore = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    const list = await asParent.query(api.chores.list, {});
    expect(list.chores).toEqual([expect.objectContaining({ title: "Feed the cat", status: "open", assigneeId: childId, repeats: "daily" })]);
    const next = list.chores[0].dueAt!;
    expect(next - dueAt).toBeGreaterThanOrEqual(23 * 3600 * 1000);
    expect(next - dueAt).toBeLessThanOrEqual(25 * 3600 * 1000);
  });
});

describe("a Child's changes", () => {
  it("waits as a Proposal when a Child adds a Chore, and applies on approval", async () => {
    const { t, asParent, asChild } = await setup();
    const result = await asChild.mutation(api.chores.add, { ...feedCat, points: 500 });
    expect(result.status).toBe("proposed");
    expect(await t.run(async (ctx) => ctx.db.query("chores").collect())).toEqual([]);
    const [proposal] = (await asParent.query(api.proposals.pending, {})).entries;
    expect(proposal).toMatchObject({ summary: "Add the Chore Feed the cat (500 Points, for any Child)", proposer: "Sam" });
    await asParent.mutation(api.proposals.decide, { proposalId: proposal._id, approve: true });
    expect(await onlyChore(t)).toMatchObject({ points: 500 });
  });

  it("refuses everything when the Child's Access is Off", async () => {
    const { asParent, asChild, childId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "choresAndRewards", level: "off" });
    await expect(asChild.query(api.chores.list, {})).rejects.toMatchObject({ data: "No Access to Chores and Rewards" });
  });
});

describe("Proposals about a Chore that moved on", () => {
  async function childAt(level: "act" | "suggest") {
    const s = await setup();
    await s.asParent.mutation(api.access.set, { subject: { kind: "member", memberId: s.childId }, area: "choresAndRewards", level });
    return s;
  }

  it("applies a Child's edit after the Child marked the Chore done", async () => {
    const { t, asParent, asChild, childId } = await childAt("act");
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    const result = await asChild.mutation(api.chores.edit, { ...feedCat, title: "Feed the cats", choreId: chore._id, version: 1, assigneeId: childId });
    expect(result).toEqual({ edit: { status: "proposed", proposalId: expect.any(String) } });
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    const [proposal] = (await asParent.query(api.proposals.pending, {})).entries;
    await asParent.mutation(api.proposals.decide, { proposalId: proposal._id, approve: true });
    expect(await onlyChore(t)).toMatchObject({ title: "Feed the cats", status: "done" });
  });

  it("applies an edit and a reassignment in either order", async () => {
    const { t, asParent, asChild, childId } = await childAt("act");
    const robinId = await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    await asChild.mutation(api.chores.edit, { ...feedCat, points: 8, choreId: chore._id, version: 1, assigneeId: robinId });
    const [edit, assign] = (await asParent.query(api.proposals.pending, {})).entries;
    expect([edit.summary, assign.summary]).toEqual(["Change the Chore Feed the cat to Feed the cat (8 Points, for Sam)", "Give the Chore Feed the cat to Robin"]);
    await asParent.mutation(api.proposals.decide, { proposalId: assign._id, approve: true });
    await asParent.mutation(api.proposals.decide, { proposalId: edit._id, approve: true });
    expect(await onlyChore(t)).toMatchObject({ points: 8, assigneeId: robinId });
  });

  it("applies a Child's change to a repeating Chore to its next one once one is confirmed", async () => {
    const { t, asParent, asChild, childId } = await childAt("act");
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId, dueAt: Date.now() + 3600_000, repeats: "daily" });
    const first = await onlyChore(t);
    await asChild.mutation(api.chores.edit, { ...feedCat, points: 8, dueAt: first.dueAt, repeats: "daily", choreId: first._id, version: 1, assigneeId: childId });
    await asParent.mutation(api.chores.confirm, { choreId: first._id });
    const [edit] = (await asParent.query(api.proposals.pending, {})).entries;
    await asParent.mutation(api.proposals.decide, { proposalId: edit._id, approve: true });
    const chores = await t.run(async (ctx) => ctx.db.query("chores").collect());
    expect(chores.map((c) => [c.status, c.points])).toEqual([
      ["confirmed", 5],
      ["open", 8],
    ]);
  });

  it("never deletes a confirmed Chore, the record of Points earned", async () => {
    const { t, asParent, asChild, childId } = await childAt("act");
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    expect((await asChild.mutation(api.chores.remove, { choreId: chore._id, version: 1 })).status).toBe("proposed");
    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    const [remove] = (await asParent.query(api.proposals.pending, {})).entries;
    await expect(asParent.mutation(api.proposals.decide, { proposalId: remove._id, approve: true })).rejects.toMatchObject({
      data: "The Chore Feed the cat is already confirmed",
    });
    expect(await onlyChore(t)).toMatchObject({ status: "confirmed" });
  });

  it("checks Access before saying anything about a Chore", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "choresAndRewards", level: "off" });
    for (const version of [1, 2]) {
      await expect(asChild.mutation(api.chores.edit, { ...feedCat, choreId: chore._id, version, assigneeId: childId })).rejects.toMatchObject({
        data: "No Access to Chores and Rewards",
      });
    }
  });

  it("keeps a due time to the minute, so saving it unchanged is no edit", async () => {
    const { t, asParent, asChild, childId } = await childAt("act");
    const dueAt = Date.parse("2026-12-24T23:00:30Z");
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId, dueAt });
    const chore = await onlyChore(t);
    expect(chore.dueAt).toBe(Date.parse("2026-12-24T23:00:00Z"));
    const result = await asChild.mutation(api.chores.edit, { ...feedCat, dueAt: chore.dueAt, choreId: chore._id, version: 1, assigneeId: childId });
    expect(result).toEqual({});
  });

  it("makes no edit when only the assignee changed", async () => {
    const { t, asParent, asChild, childId } = await childAt("act");
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    const result = await asChild.mutation(api.chores.edit, { ...feedCat, choreId: chore._id, version: 1, assigneeId: childId });
    expect(Object.keys(result)).toEqual(["assign"]);
    expect((await asParent.query(api.proposals.pending, {})).entries.map((p) => p.summary)).toEqual(["Give the Chore Feed the cat to Sam"]);
  });

  it("makes a Child's Done a Proposal at Suggest, done once approved", async () => {
    const { t, asParent, asChild, childId } = await childAt("suggest");
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    expect((await asChild.mutation(api.chores.markDone, { choreId: chore._id })).status).toBe("proposed");
    expect((await onlyChore(t)).status).toBe("open");
    const [proposal] = (await asParent.query(api.proposals.pending, {})).entries;
    expect(proposal.summary).toBe("Mark the Chore Feed the cat done");
    await asParent.mutation(api.proposals.decide, { proposalId: proposal._id, approve: true });
    expect(await onlyChore(t)).toMatchObject({ status: "done", doneById: childId });
  });
});

describe("giving a Chore to a Child", () => {
  it("keeps a Chore done by the Child it is given to, and reopens one done by another", async () => {
    const { t, asParent, asChild, childId } = await setup();
    const robinId = await t.run(async (ctx) => ctx.db.insert("members", { name: "Robin", email: "robin@example.org", role: "child" }));
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await asParent.mutation(api.chores.edit, { ...feedCat, choreId: chore._id, version: 1, assigneeId: childId });
    expect(await onlyChore(t)).toMatchObject({ status: "done", assigneeId: childId, doneById: childId });
    await asParent.mutation(api.chores.edit, { ...feedCat, choreId: chore._id, version: 1, assigneeId: robinId });
    const after = await onlyChore(t);
    expect([after.status, after.assigneeId, after.doneById]).toEqual(["open", robinId, undefined]);
  });

  it("keeps the next one of a repeating Chore open to any Child", async () => {
    const { t, asParent, asChild } = await setup();
    await asParent.mutation(api.chores.add, { ...feedCat, dueAt: Date.now() + 3600_000, repeats: "weekly" });
    const chore = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await asParent.mutation(api.chores.confirm, { choreId: chore._id });
    const [next] = (await asParent.query(api.chores.list, {})).chores;
    expect(next.assigneeId).toBeUndefined();
  });
});

describe("what is refused", () => {
  it("refuses sending back a Chore that is not done", async () => {
    const { t, asParent } = await setup();
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    await expect(asParent.mutation(api.chores.sendBack, { choreId: chore._id })).rejects.toMatchObject({
      data: "The Chore Feed the cat is not waiting for a Parent",
    });
  });

  it("refuses marking done for a Parent's Agent and for the Family Agent", async () => {
    const { t, asParent, parentId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: parentId }, area: "choresAndRewards", level: "act" });
    await asParent.mutation(api.access.set, { subject: { kind: "familyAgent" }, area: "choresAndRewards", level: "act" });
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    for (const agent of [await agentOf(t, parentId), { kind: "familyAgent" } as const]) {
      await expect(t.run(async (ctx) => applyOrPropose(ctx, agent, "chore.markDone", { choreId: chore._id }))).rejects.toMatchObject({
        data: "Only the Child who does a Chore marks it done; a Parent confirms it",
      });
    }
  });

  it("refuses a new Chore once 200 are open or waiting", async () => {
    const { t, asParent } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 200; i++) {
        await ctx.db.insert("chores", { ...feedCat, status: i % 2 ? "open" : "done", version: 1 });
      }
    });
    await expect(asParent.mutation(api.chores.add, feedCat)).rejects.toMatchObject({ data: "A Family has at most 200 Chores to do at once" });
  });
});

describe("an Agent's changes", () => {
  it("adds a Chore for anyone at Act, but assigning and deleting wait as Proposals", async () => {
    const { t, asParent, parentId, childId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: parentId }, area: "choresAndRewards", level: "act" });
    const agent = await agentOf(t, parentId);
    expect(await t.run(async (ctx) => applyOrPropose(ctx, agent, "chore.add", feedCat))).toEqual({ status: "applied" });
    const chore = await onlyChore(t);
    const assigned = await t.run(async (ctx) => applyOrPropose(ctx, agent, "chore.add", { ...feedCat, assigneeId: childId }));
    expect(assigned.status).toBe("proposed");
    const deleted = await t.run(async (ctx) => applyOrPropose(ctx, agent, "chore.delete", { choreId: chore._id, version: 1 }));
    expect(deleted.status).toBe("proposed");
  });

  it("lets a Child's Agent mark the Child's Chore done", async () => {
    const { t, asParent, childId } = await setup();
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "choresAndRewards", level: "act" });
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    const agent = await agentOf(t, childId);
    expect(await t.run(async (ctx) => applyOrPropose(ctx, agent, "chore.markDone", { choreId: chore._id }))).toEqual({ status: "applied" });
    const activity = await t.run(async (ctx) => ctx.db.query("activity").order("desc").first());
    expect(activity).toMatchObject({ action: "chore.done", proposer: "agent", actorName: "Sam" });
  });
});

describe("a Member leaving", () => {
  it("opens their Chores to any Child again", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.chores.add, { ...feedCat, assigneeId: childId });
    const chore = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await asParent.mutation(api.members.remove, { memberId: childId });
    const left = await onlyChore(t);
    expect([left.status, left.assigneeId, left.doneById]).toEqual(["open", undefined, undefined]);
  });

  it("opens again a Chore open to any Child that they marked done", async () => {
    const { t, asParent, asChild, childId } = await setup();
    await asParent.mutation(api.chores.add, feedCat);
    const chore = await onlyChore(t);
    await asChild.mutation(api.chores.markDone, { choreId: chore._id });
    await asParent.mutation(api.members.remove, { memberId: childId });
    const left = await onlyChore(t);
    expect([left.status, left.doneById]).toEqual(["open", undefined]);
  });
});

describe("changePoints", () => {
  it("never takes a balance below 0", async () => {
    const { t, childId } = await setup();
    await t.run(async (ctx) => changePoints(ctx, childId, 3, "Start"));
    await expect(t.run(async (ctx) => changePoints(ctx, childId, -4, "Too much"))).rejects.toMatchObject({ data: "Not enough Points" });
    expect(await t.run(async (ctx) => changePoints(ctx, childId, -3, "All of it"))).toBe(0);
  });
});
