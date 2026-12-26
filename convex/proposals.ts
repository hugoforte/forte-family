import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { levelFor, requireMember, requireParent } from "./lib/access";
import { AREAS, areaValidator, type Area } from "./lib/accessRules";
import { heardBy } from "./lib/calendarWishes";
import { decideProposal, proposalKinds, proposerLabel } from "./lib/proposals";
import { proposalStatusValidator } from "./schema";

// What one read of the lists shows at most.
export const MAX_PENDING_SHOWN = 200;
const MAX_MINE = 50;

const proposalEntry = v.object({
  _id: v.id("proposals"),
  at: v.number(),
  area: areaValidator,
  // A key of the kinds of change (lib/proposals.ts). It says no more than the
  // summary does, and the app needs it to ask for the record it is about.
  kind: v.string(),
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
    kind: p.kind,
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
    const isHeard = await heardBy(ctx, await requireParent(ctx));
    // One that this Parent hears nothing of leaves no gap either: not one entry
    // fewer, and no "more".
    const waiting: Doc<"proposals">[] = [];
    for await (const proposal of ctx.db.query("proposals").withIndex("by_status", (q) => q.eq("status", "pending"))) {
      if (isHeard(proposal)) waiting.push(proposal);
      if (waiting.length > MAX_PENDING_SHOWN) break;
    }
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
    // Member's Agent, and about calendars that they still see.
    const caller = { kind: "member", member } as const;
    const isHeard = await heardBy(ctx, member);
    const visible = new Set<Area>();
    for (const area of AREAS) if ((await levelFor(ctx, caller, area)) !== "off") visible.add(area);
    return byKind
      .flat()
      .filter((p) => visible.has(p.area) && isHeard(p))
      .sort((a, b) => b._creationTime - a._creationTime)
      .slice(0, MAX_MINE)
      .map(entry);
  },
});

// A Parent approves or declines a waiting Proposal. The summary of one about
// Health or the Calendar names no more than the kind, so the app shows its
// record beside "Approve" (health.proposed, calendar.proposed), and says that
// it did: recordSeen. What the Parent saw is what they approve: such a Proposal
// is about one record at one version. One about Health is emptied when that
// record changes (ADR-0012), and one about an Event is refused then (ADR-0013).
export const decide = mutation({
  args: { proposalId: v.id("proposals"), approve: v.boolean(), recordSeen: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { proposalId, approve, recordSeen }) => {
    await decideProposal(ctx, proposalId, approve, proposalKinds(), recordSeen);
    return null;
  },
});
