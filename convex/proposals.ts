import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { levelFor, requireMember, requireParent } from "./lib/access";
import { AREAS, areaValidator, type Area } from "./lib/accessRules";
import { decideProposal, proposerLabel } from "./lib/proposals";
import { proposalStatusValidator } from "./schema";

// What one read of the lists shows at most.
export const MAX_PENDING_SHOWN = 200;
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
  return {
    _id: p._id,
    at: p._creationTime,
    area: p.area,
    summary: p.summary,
    proposer: proposerLabel(p.proposerKind, p.proposerName),
    status: p.status,
    decidedByName: p.decidedByName,
  };
}

// The Proposals waiting for a Parent, oldest first, and whether more wait
// than are shown. Parents only.
export const pending = query({
  args: {},
  returns: v.object({ entries: v.array(proposalEntry), more: v.boolean() }),
  handler: async (ctx) => {
    await requireParent(ctx);
    const waiting = await ctx.db
      .query("proposals")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(MAX_PENDING_SHOWN + 1);
    return { entries: waiting.slice(0, MAX_PENDING_SHOWN).map(entry), more: waiting.length > MAX_PENDING_SHOWN };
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
    // Only in Areas the Member may still see, as the MCP server does for the
    // Member's Agent.
    const caller = { kind: "member", member } as const;
    const visible = new Set<Area>();
    for (const area of AREAS) if ((await levelFor(ctx, caller, area)) !== "off") visible.add(area);
    return byKind
      .flat()
      .filter((p) => visible.has(p.area))
      .sort((a, b) => b._creationTime - a._creationTime)
      .slice(0, MAX_MINE)
      .map(entry);
  },
});

export const NOT_SHOWN = "The app cannot show yet which Health record this is about, so it can only be declined";

// A Parent approves or declines a waiting Proposal. One about Health can only
// be declined: its summary names no more than the kind, so two records read
// alike, and nothing shows the Parent which one they would approve (ADR-0012).
export const decide = mutation({
  args: { proposalId: v.id("proposals"), approve: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { proposalId, approve }) => {
    await requireParent(ctx);
    const proposal = approve ? await ctx.db.get("proposals", proposalId) : null;
    if (proposal?.area === "health" && proposal.status === "pending") throw new ConvexError(NOT_SHOWN);
    await decideProposal(ctx, proposalId, approve);
    return null;
  },
});
