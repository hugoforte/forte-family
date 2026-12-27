// What the doors of Food (shopping.ts, recipes.ts) need to know of whoever asks, and
// what they write down about them.
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { allMembers } from "../members";
import { levelFor, type Caller } from "./access";
import { recordChangeIn } from "./activity";
import type { Asker, Viewer } from "./shoppingRules";

export const viewerOf = async (ctx: QueryCtx, caller: Caller): Promise<Viewer> => ({
  kind: caller.kind,
  level: await levelFor(ctx, caller, "food"),
  ...(caller.kind !== "familyAgent" && { memberId: caller.member._id, role: caller.member.role }),
});

export const askerOf = (caller: Caller): Asker => ({ kind: caller.kind, ...(caller.kind !== "familyAgent" && { memberId: caller.member._id }) });

export type AddedBy = { addedBy?: Id<"members">; byAgent?: boolean };
export const addedBy = (caller: Caller): AddedBy => ({
  ...(caller.kind !== "familyAgent" && { addedBy: caller.member._id }),
  ...(caller.kind !== "member" && { byAgent: true }),
});

// Who that was, for whoever looks: nobody once they left the Family.
export async function membersByName(ctx: QueryCtx) {
  const names = new Map((await allMembers(ctx)).map(({ _id, name }) => [_id, name]));
  return (id: Id<"members"> | undefined) => {
    const name = id && names.get(id);
    return id && name !== undefined ? { _id: id, name } : undefined;
  };
}

// A line in the Activity: of what went, and of all that an Agent did. An approved
// Proposal has its own line.
export async function record(ctx: MutationCtx, caller: Caller, summary: string, proposalId?: Id<"proposals">): Promise<void> {
  if (proposalId === undefined) await recordChangeIn(ctx, "food", "food.changed", caller, undefined, summary);
}
