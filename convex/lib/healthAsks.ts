// A Child takes back what they asked for in Health, of whatever kind, while no
// Parent has answered it: as if it had never been asked. It gives nothing and
// changes no record, so it takes no yes and no more Access than to see.
import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Caller } from "./access";
import { PROPOSAL_ANSWERED } from "./accessRules";
import { dropFileOf } from "./documents";
import { idOf, openProposal, recordHealthChange } from "./observations";
import { asObject } from "./parse";

export type TakeBackAsk = { proposalId: string };

export async function takeBackAsk(ctx: MutationCtx, caller: Caller, raw: unknown): Promise<{ status: "takenBack" }> {
  const proposal = await openProposal(ctx, caller, idOf(asObject(raw).proposalId));
  if (proposal.status !== "pending") throw new ConvexError(PROPOSAL_ANSWERED);
  if (caller.kind !== "member" || caller.member._id !== proposal.proposerId || caller.member.role !== "child") {
    throw new ConvexError("This waits for a Parent. Decide about it in Proposals.");
  }
  await dropFileOf(ctx, proposal);
  await ctx.db.delete("proposals", proposal._id);
  // The Activity says that they asked, so it says this too.
  await recordHealthChange(ctx, caller, caller.member, "took back what they asked for in Health");
  return { status: "takenBack" };
}
