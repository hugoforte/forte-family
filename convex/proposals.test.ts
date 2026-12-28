import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { familyWithParentAndChild, newTest } from "./test.setup";
import { getCaller, type Caller } from "./lib/access";
import { applyOrPropose, decideProposal, MAX_WAITING_PER_PROPOSER, type ProposalKinds } from "./lib/proposals";
import { MAX_PENDING_SHOWN } from "./proposals";

// A made-up kind of change for these tests: renames the Family. Real kinds
// come with each Area's slice.
const renameFamily = {
  area: "notes",
  operation: "doOwn",
  parse: (args: unknown) => {
    const name = (args as { name?: unknown }).name;
    if (typeof name !== "string") throw new Error("name must be a string");
    return { name };
  },
  summarize: ({ name }: { name: string }) => `Rename the Family to ${name}`,
  apply: async (ctx: MutationCtx, { name }: { name: string }) => {
    if (name === "fail") throw new ConvexError("That name cannot be used");
    const family = (await ctx.db.query("family").first())!;
    await ctx.db.patch("family", family._id, { name });
  },
};
const deleteSomething = { ...renameFamily, operation: "delete" as const, summarize: () => "Delete something" };
const KINDS: ProposalKinds = { "test.renameFamily": renameFamily, "test.delete": deleteSomething } as ProposalKinds;

async function familyName(t: ReturnType<typeof newTest>) {
  return await t.run(async (ctx) => (await ctx.db.query("family").first())!.name);
}

// Proposals straight into the table, oldest first, for tests of the lists.
async function insertProposals(
  t: ReturnType<typeof newTest>,
  memberId: Doc<"members">["_id"],
  proposerKind: "member" | "agent",
  statuses: Doc<"proposals">["status"][],
) {
  await t.run(async (ctx) => {
    for (const [i, status] of statuses.entries()) {
      await ctx.db.insert("proposals", {
        area: "notes",
        kind: "test.renameFamily",
        args: "{}",
        summary: `Proposal ${i}`,
        proposerKind,
        proposerId: memberId,
        proposerName: "Sam",
        status,
      });
    }
  });
}

async function agentOf(t: ReturnType<typeof newTest>, memberId: Doc<"members">["_id"]): Promise<Caller> {
  const member = await t.run(async (ctx) => (await ctx.db.get("members", memberId))!);
  return { kind: "agent", member };
}

describe("applyOrPropose", () => {
  it("makes the change at once when Access allows it", async () => {
    const t = newTest();
    const { asChild } = await familyWithParentAndChild(t);
    const result = await asChild.run(async (ctx) =>
      applyOrPropose(ctx, await getCaller(ctx), "test.renameFamily", { name: "Child's Family" }, KINDS),
    );
    expect(result).toEqual({ status: "applied" });
    expect(await familyName(t)).toBe("Child's Family");
  });

  it("makes a Proposal at Suggest, and records it", async () => {
    const t = newTest();
    const { asParent, asChild, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "notes", level: "suggest" });
    const result = await asChild.run(async (ctx) =>
      applyOrPropose(ctx, await getCaller(ctx), "test.renameFamily", { name: "Sam's idea" }, KINDS),
    );
    expect(result).toEqual({ status: "proposed", proposalId: expect.any(String) });
    expect(await familyName(t)).toBe("Test Family");
    const proposals = await t.run(async (ctx) => ctx.db.query("proposals").collect());
    expect(proposals).toEqual([
      expect.objectContaining({
        status: "pending",
        area: "notes",
        kind: "test.renameFamily",
        summary: "Rename the Family to Sam's idea",
        proposerKind: "member",
        proposerId: childId,
        proposerName: "Sam",
      }),
    ]);
    const activity = await t.run(async (ctx) => ctx.db.query("activity").order("desc").first());
    expect(activity).toMatchObject({ action: "proposal.made", subjectName: "Sam", summary: "Rename the Family to Sam's idea" });
  });

  it("makes a Proposal for an Agent's change on the fixed list even at Act", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "notes", level: "act" });
    const agent = await agentOf(t, childId);
    const edit = await t.run(async (ctx) => applyOrPropose(ctx, agent, "test.renameFamily", { name: "By the Agent" }, KINDS));
    expect(edit).toEqual({ status: "applied" });
    const del = await t.run(async (ctx) => applyOrPropose(ctx, agent, "test.delete", { name: "x" }, KINDS));
    expect(del.status).toBe("proposed");
    const proposal = await t.run(async (ctx) => ctx.db.query("proposals").first());
    expect(proposal).toMatchObject({ proposerKind: "agent", proposerId: childId, proposerName: "Sam" });
  });

  it("keeps only the arguments the kind parsed", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "notes", level: "suggest" });
    const agent = await agentOf(t, childId);
    await t.run(async (ctx) => applyOrPropose(ctx, agent, "test.renameFamily", { name: "x", extra: "kept?" }, KINDS));
    const proposal = await t.run(async (ctx) => ctx.db.query("proposals").first());
    expect(proposal?.args).toBe('{"name":"x"}');
  });

  it("refuses more waiting Proposals than a Parent can read through", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "notes", level: "suggest" });
    const agent = await agentOf(t, childId);
    for (let i = 0; i < MAX_WAITING_PER_PROPOSER; i++) {
      await t.run(async (ctx) => applyOrPropose(ctx, agent, "test.renameFamily", { name: `n${i}` }, KINDS));
    }
    await expect(
      t.run(async (ctx) => applyOrPropose(ctx, agent, "test.renameFamily", { name: "one more" }, KINDS)),
    ).rejects.toMatchObject({
      data: `${MAX_WAITING_PER_PROPOSER} Proposals of Sam's Agent already wait for a Parent; wait until a Parent decides them`,
    });
  });

  it("lets the Family Agent propose, and a Parent approve it", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "familyAgent" }, area: "notes", level: "suggest" });
    const result = await t.run(async (ctx) =>
      applyOrPropose(ctx, { kind: "familyAgent" }, "test.renameFamily", { name: "The Agent's idea" }, KINDS),
    );
    if (result.status !== "proposed") throw new Error("expected a Proposal");
    const proposal = await t.run(async (ctx) => ctx.db.get("proposals", result.proposalId));
    expect(proposal).toMatchObject({ proposerKind: "familyAgent" });
    expect(proposal?.proposerId).toBeUndefined();
    const made = await t.run(async (ctx) => ctx.db.query("activity").order("desc").first());
    expect(made).toMatchObject({ action: "proposal.made", proposer: "familyAgent" });
    expect(made?.actorId).toBeUndefined();
    expect(await asParent.query(api.proposals.pending, {})).toMatchObject({
      entries: [{ proposer: "The Family Agent" }],
    });
    await asParent.run(async (ctx) => decideProposal(ctx, result.proposalId, true, KINDS));
    expect(await familyName(t)).toBe("The Agent's idea");
  });

  it("refuses when Access does not allow it, and an unknown kind or bad arguments", async () => {
    const t = newTest();
    const { childId } = await familyWithParentAndChild(t);
    const agent = await agentOf(t, childId);
    await expect(
      t.run(async (ctx) => applyOrPropose(ctx, agent, "test.renameFamily", { name: "x" }, KINDS)),
    ).rejects.toMatchObject({ data: "No Access to Notes" });
    await expect(t.run(async (ctx) => applyOrPropose(ctx, agent, "test.nothing", {}, KINDS))).rejects.toThrow(
      "No kind of change test.nothing",
    );
    await expect(t.run(async (ctx) => applyOrPropose(ctx, agent, "test.renameFamily", { name: 1 }, KINDS))).rejects.toThrow(
      "name must be a string",
    );
  });
});

async function pendingProposal(t: ReturnType<typeof newTest>, name = "Proposed name") {
  const fixture = await familyWithParentAndChild(t);
  await fixture.asParent.mutation(api.access.set, {
    subject: { kind: "member", memberId: fixture.childId },
    area: "notes",
    level: "suggest",
  });
  const result = await fixture.asChild.run(async (ctx) =>
    applyOrPropose(ctx, await getCaller(ctx), "test.renameFamily", { name }, KINDS),
  );
  if (result.status !== "proposed") throw new Error("expected a Proposal");
  return { ...fixture, proposalId: result.proposalId };
}

describe("decideProposal", () => {
  it("applies an approved Proposal and records who approved it", async () => {
    const t = newTest();
    const { asParent, parentId, proposalId } = await pendingProposal(t);
    await asParent.run(async (ctx) => decideProposal(ctx, proposalId, true, KINDS));
    expect(await familyName(t)).toBe("Proposed name");
    const proposal = await t.run(async (ctx) => ctx.db.get("proposals", proposalId));
    expect(proposal).toMatchObject({ status: "approved", decidedById: parentId, decidedByName: "Pat" });
    const activity = await t.run(async (ctx) => ctx.db.query("activity").order("desc").first());
    expect(activity).toMatchObject({ action: "proposal.approved", actorId: parentId, subjectName: "Sam" });
  });

  it("declines without applying", async () => {
    const t = newTest();
    const { asParent, proposalId } = await pendingProposal(t);
    await asParent.mutation(api.proposals.decide, { proposalId, approve: false });
    expect(await familyName(t)).toBe("Test Family");
    const proposal = await t.run(async (ctx) => ctx.db.get("proposals", proposalId));
    expect(proposal?.status).toBe("declined");
  });

  it("refuses a Child, and a Proposal already decided", async () => {
    const t = newTest();
    const { asParent, asChild, proposalId } = await pendingProposal(t);
    await expect(asChild.mutation(api.proposals.decide, { proposalId, approve: false })).rejects.toThrow("Only a Parent");
    await asParent.mutation(api.proposals.decide, { proposalId, approve: false });
    await expect(asParent.mutation(api.proposals.decide, { proposalId, approve: true })).rejects.toMatchObject({
      data: "That Proposal was already decided",
    });
  });

  it("keeps the Proposal waiting when applying it fails", async () => {
    const t = newTest();
    const { asParent, proposalId } = await pendingProposal(t, "fail");
    await expect(asParent.run(async (ctx) => decideProposal(ctx, proposalId, true, KINDS))).rejects.toMatchObject({
      data: "That name cannot be used",
    });
    const proposal = await t.run(async (ctx) => ctx.db.get("proposals", proposalId));
    expect(proposal?.status).toBe("pending");
  });

  it("cannot approve once the proposer may no longer suggest in that Area, but can decline", async () => {
    const t = newTest();
    const { asParent, childId, proposalId } = await pendingProposal(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "notes", level: "see" });
    await expect(asParent.run(async (ctx) => decideProposal(ctx, proposalId, true, KINDS))).rejects.toMatchObject({
      data: "Sam now has See in Notes; decline it instead",
    });
    expect(await familyName(t)).toBe("Test Family");
    await asParent.run(async (ctx) => decideProposal(ctx, proposalId, false, KINDS));
  });

  it("cannot approve an Agent's Proposal once its Member may no longer suggest in that Area", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "notes", level: "suggest" });
    const agent = await agentOf(t, childId);
    const made = await t.run(async (ctx) => applyOrPropose(ctx, agent, "test.renameFamily", { name: "Agent's idea" }, KINDS));
    if (made.status !== "proposed") throw new Error("expected a Proposal");
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "notes", level: "see" });
    await expect(asParent.run(async (ctx) => decideProposal(ctx, made.proposalId, true, KINDS))).rejects.toMatchObject({
      data: "Sam's Agent now has See in Notes; decline it instead",
    });
    expect(await familyName(t)).toBe("Test Family");
  });

  it("cannot approve a kind of change this deployment no longer has, but can decline it", async () => {
    const t = newTest();
    const { asParent, proposalId } = await pendingProposal(t);
    await expect(asParent.mutation(api.proposals.decide, { proposalId, approve: true })).rejects.toMatchObject({
      data: "This kind of change can no longer be applied; decline it instead",
    });
    await asParent.mutation(api.proposals.decide, { proposalId, approve: false });
  });
});

describe("proposals.pending and proposals.mine", () => {
  it("shows Parents every waiting Proposal, and refuses a Child", async () => {
    const t = newTest();
    const { asParent, asChild } = await pendingProposal(t);
    const pending = await asParent.query(api.proposals.pending, {});
    expect(pending).toEqual({
      entries: [expect.objectContaining({ summary: "Rename the Family to Proposed name", proposer: "Sam", area: "notes" })],
      more: false,
    });
    await expect(asChild.query(api.proposals.pending, {})).rejects.toThrow("Only a Parent");
  });

  it("says when more Proposals wait than the list shows", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await insertProposals(t, childId, "agent", Array(MAX_PENDING_SHOWN + 1).fill("pending"));
    const pending = await asParent.query(api.proposals.pending, {});
    expect(pending.entries).toHaveLength(MAX_PENDING_SHOWN);
    expect(pending.more).toBe(true);
  });

  it("shows a Member their newest Proposals, whatever was decided", async () => {
    const t = newTest();
    const { asChild, childId } = await familyWithParentAndChild(t);
    await insertProposals(t, childId, "member", [...Array(40).fill("declined"), ...Array(20).fill("approved")]);
    const mine = await asChild.query(api.proposals.mine, {});
    expect(mine).toHaveLength(50);
    expect(mine.slice(0, 20).every((p) => p.status === "approved")).toBe(true);
  });

  it("shows a Member their own Proposals and their Agent's, with how they were decided", async () => {
    const t = newTest();
    const { asParent, asChild, childId, proposalId } = await pendingProposal(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "notes", level: "suggest" });
    const agent = await agentOf(t, childId);
    await t.run(async (ctx) => applyOrPropose(ctx, agent, "test.renameFamily", { name: "Agent's idea" }, KINDS));
    await asParent.mutation(api.proposals.decide, { proposalId, approve: false });
    const mine = await asChild.query(api.proposals.mine, {});
    expect(mine.map((p) => [p.summary, p.proposer, p.status])).toEqual([
      ["Rename the Family to Agent's idea", "Sam's Agent", "pending"],
      ["Rename the Family to Proposed name", "Sam", "declined"],
    ]);
    expect(await asParent.query(api.proposals.mine, {})).toEqual([]);
  });

  it("shows a Member no Proposals in an Area they can no longer see", async () => {
    const t = newTest();
    const { asParent, asChild, childId } = await pendingProposal(t);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "notes", level: "off" });
    expect(await asChild.query(api.proposals.mine, {})).toEqual([]);
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "notes", level: "see" });
    expect(await asChild.query(api.proposals.mine, {})).toHaveLength(1);
  });
});

describe("members.remove", () => {
  it("declines the removed Member's waiting Proposals and their Agent's, and keeps the decided ones", async () => {
    const t = newTest();
    const { asParent, childId, proposalId } = await pendingProposal(t);
    await insertProposals(t, childId, "agent", ["pending", "approved"]);
    await asParent.mutation(api.members.remove, { memberId: childId });
    const left = await t.run(async (ctx) => ctx.db.query("proposals").collect());
    expect(left.map((p) => [p.proposerKind, p.status, p.decidedByName])).toEqual([
      ["member", "declined", "Pat"],
      ["agent", "declined", "Pat"],
      ["agent", "approved", undefined],
    ]);
    expect(left[0]._id).toBe(proposalId);
    const declined = await t.run(async (ctx) =>
      (await ctx.db.query("activity").collect()).filter((a) => a.action === "proposal.declined"),
    );
    expect(declined.map((a) => [a.proposer, a.subjectName, a.summary])).toEqual([
      ["member", "Sam", "Rename the Family to Proposed name"],
      ["agent", "Sam", "Proposal 0"],
    ]);
  });
});
