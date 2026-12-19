import type { QueryCtx, MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

// The Member this sign-in is linked to, or null when it is linked to none.
export async function getCurrentMember(ctx: QueryCtx | MutationCtx): Promise<Doc<"members"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("members")
    .withIndex("by_workos_user", (q) => q.eq("workosUserId", identity.subject))
    .unique();
}

export async function requireMember(ctx: QueryCtx | MutationCtx): Promise<Doc<"members">> {
  const member = await getCurrentMember(ctx);
  if (!member) throw new Error("Not signed in, or not a Member of this Family");
  return member;
}

export async function requireParent(ctx: QueryCtx | MutationCtx): Promise<Doc<"members">> {
  const member = await requireMember(ctx);
  if (member.role !== "parent") throw new Error("Only a Parent can do this");
  return member;
}
