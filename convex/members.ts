import { ConvexError, v } from "convex/values";
import { action, internalMutation, mutation, query, env } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { getCurrentMember, requireMember, requireParent } from "./lib/access";
import { recordActivity } from "./lib/activity";
import { normalizeEmail, requireName, requireValidEmail } from "./lib/email";
import schema, { roleValidator } from "./schema";

// A Family's Member list is small; this caps every read of it.
export const MAX_MEMBERS = 50;

const memberEntry = v.object({
  _id: v.id("members"),
  name: v.string(),
  role: roleValidator,
  // Only a Parent sees these two.
  email: v.optional(v.string()),
  signedIn: v.optional(v.boolean()),
});

async function allMembers(ctx: QueryCtx): Promise<Doc<"members">[]> {
  const members = await ctx.db.query("members").take(MAX_MEMBERS);
  return members.sort(
    (a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === "parent" ? -1 : 1),
  );
}

async function findByEmail(ctx: QueryCtx, email: string): Promise<Doc<"members"> | null> {
  return await ctx.db
    .query("members")
    .withIndex("by_email", (q) => q.eq("email", normalizeEmail(email)))
    .unique();
}

// The Member this sign-in is linked to; null means it is linked to none yet.
export const viewer = query({
  args: {},
  returns: v.union(v.null(), schema.tables.members.validator.extend({ _id: v.id("members"), _creationTime: v.number() })),
  handler: async (ctx) => await getCurrentMember(ctx),
});

// Every Member sees who is in the Family; a Parent also sees email addresses
// and who has signed in.
export const list = query({
  args: {},
  returns: v.array(memberEntry),
  handler: async (ctx) => {
    const viewer = await requireMember(ctx);
    const isParent = viewer.role === "parent";
    return (await allMembers(ctx)).map((m) => ({
      _id: m._id,
      name: m.name,
      role: m.role,
      ...(isParent ? { email: m.email, signedIn: m.workosUserId !== undefined } : {}),
    }));
  },
});

export async function insertMember(
  ctx: MutationCtx,
  fields: { name: string; email: string; role: Doc<"members">["role"] },
): Promise<Doc<"members">> {
  const email = requireValidEmail(fields.email);
  if (await findByEmail(ctx, email)) {
    throw new ConvexError("A Member with that email address already exists");
  }
  const count = (await ctx.db.query("members").take(MAX_MEMBERS)).length;
  if (count >= MAX_MEMBERS) throw new ConvexError(`A Family has at most ${MAX_MEMBERS} Members`);
  const id = await ctx.db.insert("members", { name: requireName(fields.name), email, role: fields.role });
  return (await ctx.db.get("members", id))!;
}

// A Parent adds a Member by email address. The person signs in with that
// address to become the Member.
export const add = mutation({
  args: { name: v.string(), email: v.string(), role: roleValidator },
  returns: v.id("members"),
  handler: async (ctx, args) => {
    const parent = await requireParent(ctx);
    const member = await insertMember(ctx, args);
    await recordActivity(ctx, "member.added", parent._id, member);
    return member._id;
  },
});

export const remove = mutation({
  args: { memberId: v.id("members") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    const parent = await requireParent(ctx);
    const member = await ctx.db.get("members", memberId);
    if (!member) throw new ConvexError("That Member is no longer in the Family");
    // So the Family always keeps a Parent: only a Parent removes, never themselves.
    if (member._id === parent._id) throw new ConvexError("A Parent cannot remove themselves");
    await ctx.db.delete("members", memberId);
    await recordActivity(ctx, "member.removed", parent._id, member);
    return null;
  },
});

// Links this sign-in to the Member a Parent added under the same verified
// email address. The app calls it once after sign-in; null means "not a
// Member of this Family" and grants nothing. WorkOS access tokens carry no
// email address, so it is read from the WorkOS user record.
export const linkCurrentMember = action({
  args: {},
  returns: v.union(v.null(), v.id("members")),
  handler: async (ctx): Promise<Doc<"members">["_id"] | null> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not signed in");
    const res = await fetch(`https://api.workos.com/user_management/users/${encodeURIComponent(identity.subject)}`, {
      headers: { Authorization: `Bearer ${env.WORKOS_API_KEY}` },
    });
    if (!res.ok) {
      throw new Error(`Reading the WorkOS user ${identity.subject} failed: ${res.status} ${await res.text()}`);
    }
    const user = (await res.json()) as { email?: string; email_verified?: boolean };
    if (!user.email || user.email_verified !== true) return null;
    return await ctx.runMutation(internal.members.linkSignIn, {
      workosUserId: identity.subject,
      email: user.email,
    });
  },
});

export const linkSignIn = internalMutation({
  args: { workosUserId: v.string(), email: v.string() },
  returns: v.union(v.null(), v.id("members")),
  handler: async (ctx, { workosUserId, email }) => {
    const linked = await ctx.db
      .query("members")
      .withIndex("by_workos_user", (q) => q.eq("workosUserId", workosUserId))
      .unique();
    if (linked) return linked._id;

    const member = await findByEmail(ctx, email);
    if (!member) return null;
    if (member.workosUserId !== undefined) {
      // Linked to another sign-in already. Refused rather than re-linked; when
      // the account really was recreated, members:resetSignIn (CLI only)
      // clears the link. The id, not the address: logs are no place for an email.
      console.warn(`Refusing to link Member ${member._id}: already linked to another sign-in.`);
      return null;
    }
    if (member.firstSignedInAt !== undefined) {
      // Linked again after members:resetSignIn: not a first sign-in.
      await ctx.db.patch("members", member._id, { workosUserId });
      return member._id;
    }
    await ctx.db.patch("members", member._id, { workosUserId, firstSignedInAt: Date.now() });
    await recordActivity(ctx, "member.signedIn", member._id, member);
    return member._id;
  },
});

// CLI only: lets a recreated sign-in link to its Member again. The first
// sign-in's time stays, so linking again records no second first sign-in.
export const resetSignIn = internalMutation({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, { email }) => {
    const member = await findByEmail(ctx, email);
    if (!member) throw new Error("No Member with that email address");
    await ctx.db.patch("members", member._id, { workosUserId: undefined });
    return null;
  },
});
