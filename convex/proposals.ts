import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireMember, requireParent } from "./lib/access";
import { areaValidator } from "./lib/accessRules";
import { decideProposal } from "./lib/proposals";
import { proposalStatusValidator } from "./schema";

// A Family's Proposals are few; these cap every read of them.
const MAX_PENDING = 200;
const MAX_MINE = 50;

const proposalEntry = v.object({
  _id: v.id("proposals"),
  at: v.number(),
  area: areaValidator,
  summary: v.string(),
  // Who asked: "Sam", "Sam's Agent" or "The Family Agent".
  proposer: v.string(),
  status: proposalStatusValidator,
  decidedByName: v.optional(v.string()),
});

function entry(p: Doc<"proposals">) {
  const name = p.proposerName ?? "A removed Member";
  return {
    _id: p._id,
    at: p._creationTime,
    area: p.area,
    summary: p.summary,
    proposer: p.proposerKind === "familyAgent" ? "The Family Agent" : p.proposerKind === "agent" ? `${name}'s Agent` : name,
    status: p.status,
    decidedByName: p.decidedByName,
  };
}

// Every Proposal waiting for a Parent, oldest first. Parents only.
export const pending = query({
  args: {},
  returns: v.array(proposalEntry),
  handler: async (ctx) => {
    await requireParent(ctx);
    const waiting = await ctx.db
      .query("proposals")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(MAX_PENDING);
    return waiting.map(entry);
  },
});

// The signed-in Member's own Proposals and their Agent's, newest first.
export const mine = query({
  args: {},
  returns: v.array(proposalEntry),
  handler: async (ctx) => {
    const member = await requireMember(ctx);
    const byKind = await Promise.all(
      (["member", "agent"] as const).map((proposerKind) =>
        ctx.db
          .query("proposals")
          .withIndex("by_proposer", (q) => q.eq("proposerKind", proposerKind).eq("proposerId", member._id))
          .order("desc")
          .take(MAX_MINE),
      ),
    );
    return byKind
      .flat()
      .sort((a, b) => b._creationTime - a._creationTime)
      .slice(0, MAX_MINE)
      .map(entry);
  },
});

// A Parent approves or declines a waiting Proposal.
export const decide = mutation({
  args: { proposalId: v.id("proposals"), approve: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { proposalId, approve }) => {
    await decideProposal(ctx, proposalId, approve);
    return null;
  },
});
