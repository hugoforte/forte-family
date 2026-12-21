// Proposals (ADR-0005): a change the caller's Access does not let them make
// directly waits until a Parent approves or declines it. Area functions make
// changes through applyOrPropose, which checks Access and either applies the
// change or records it as a Proposal; decideProposal applies it on approval.
import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { requireAccess, requireParent, type Caller } from "./access";
import type { Area, Change } from "./accessRules";
import { recordActivity } from "./activity";

// One kind of change: the Area it belongs to, the operation Access judges it
// as, how to check its arguments, how to say it in words, and how to apply it.
export type ProposalKind<Args = never> = {
  area: Area;
  operation: Change;
  parse: (args: unknown) => Args;
  summarize: (args: Args) => string;
  apply: (ctx: MutationCtx, args: Args, proposer: Caller) => Promise<void>;
};

// Every kind of change by key. Each Area's slice adds its own kinds here;
// slice 2 has none, since no Area holds records yet. Each kind has its own
// argument type, which only its parse knows, hence any.
export type ProposalKinds = Record<string, ProposalKind<any>>;
export const PROPOSAL_KINDS: ProposalKinds = {};

function kindOf(kinds: ProposalKinds, kind: string) {
  const found = Object.hasOwn(kinds, kind) ? kinds[kind] : undefined;
  if (!found) throw new Error(`No kind of change ${kind}`);
  return found;
}

function proposerFields(caller: Caller): Pick<Doc<"proposals">, "proposerKind" | "proposerId" | "proposerName"> {
  if (caller.kind === "familyAgent") return { proposerKind: "familyAgent" };
  return { proposerKind: caller.kind, proposerId: caller.member._id, proposerName: caller.member.name };
}

// The caller a Proposal was made by, as it is now. Null when that Member has
// left the Family.
async function proposerOf(ctx: MutationCtx, proposal: Doc<"proposals">): Promise<Caller | null> {
  if (proposal.proposerKind === "familyAgent") return { kind: "familyAgent" };
  const member = proposal.proposerId ? await ctx.db.get("members", proposal.proposerId) : null;
  return member ? { kind: proposal.proposerKind, member } : null;
}

export async function applyOrPropose(
  ctx: MutationCtx,
  caller: Caller,
  kind: string,
  args: unknown,
  kinds: ProposalKinds = PROPOSAL_KINDS,
): Promise<{ status: "applied" } | { status: "proposed"; proposalId: Id<"proposals"> }> {
  const k = kindOf(kinds, kind);
  const parsed = k.parse(args);
  const decision = await requireAccess(ctx, caller, k.area, k.operation);
  if (decision === "allow") {
    await k.apply(ctx, parsed, caller);
    return { status: "applied" };
  }
  const summary = k.summarize(parsed);
  const proposalId = await ctx.db.insert("proposals", {
    area: k.area,
    kind,
    args: JSON.stringify(args),
    summary,
    ...proposerFields(caller),
    status: "pending",
  });
  const actorId = caller.kind === "member" ? caller.member._id : undefined;
  const subject = caller.kind === "familyAgent" ? null : caller.member;
  await recordActivity(ctx, "proposal.made", actorId, subject, { proposer: caller.kind, area: k.area, summary });
  return { status: "proposed", proposalId };
}

// A Parent approves (applying the change) or declines a waiting Proposal. A
// change that fails to apply throws, which leaves the Proposal waiting.
export async function decideProposal(
  ctx: MutationCtx,
  proposalId: Id<"proposals">,
  approve: boolean,
  kinds: ProposalKinds = PROPOSAL_KINDS,
): Promise<void> {
  const parent = await requireParent(ctx);
  const proposal = await ctx.db.get("proposals", proposalId);
  if (!proposal) throw new ConvexError("That Proposal is gone");
  if (proposal.status !== "pending") throw new ConvexError("That Proposal was already decided");
  if (approve) {
    if (!Object.hasOwn(kinds, proposal.kind)) {
      throw new ConvexError("This kind of change can no longer be applied; decline it instead");
    }
    const proposer = await proposerOf(ctx, proposal);
    if (!proposer) throw new ConvexError("Whoever asked for this has left the Family; decline it instead");
    const k = kinds[proposal.kind];
    await k.apply(ctx, k.parse(JSON.parse(proposal.args)), proposer);
  }
  await ctx.db.patch("proposals", proposal._id, {
    status: approve ? "approved" : "declined",
    decidedById: parent._id,
    decidedByName: parent.name,
    decidedAt: Date.now(),
  });
  const subject = proposal.proposerId ? await ctx.db.get("members", proposal.proposerId) : null;
  await recordActivity(ctx, approve ? "proposal.approved" : "proposal.declined", parent._id, subject, {
    proposer: proposal.proposerKind,
    area: proposal.area,
    summary: proposal.summary,
  });
}
