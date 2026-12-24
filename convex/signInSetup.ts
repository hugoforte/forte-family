// Setting up a Member's sign-in: making sure WorkOS has a user with their
// email address (lib/workosUsers.ts), so they can sign in while AuthKit's
// sign-up is off. A mutation cannot call WorkOS, and WorkOS may be down, so
// the Member is added first and an action sets the sign-in up after. How it
// went is kept on the Member, where Parents see it and can try again. Trying
// again is safe at any time: it adds no Member, and no second user.
import { ConvexError, v, type Infer } from "convex/values";
import { internalAction, internalMutation, internalQuery, mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { requireParent } from "./lib/access";
import { ensureWorkosUser, WorkosUserFailure } from "./lib/workosUsers";
import { signInSetupReasonValidator, type SignInSetupReason } from "./schema";

// Longer than every call to WorkOS one try makes may take together.
export const GIVE_UP_AFTER_MS = 2 * 60 * 1000;

// What a Parent sees of it. Nothing for a Member it was never tried for.
export const signInSetupView = v.union(
  v.object({ status: v.literal("running") }),
  v.object({ status: v.literal("done") }),
  v.object({ status: v.literal("failed"), reason: signInSetupReasonValidator }),
);

export async function describeSignInSetup(ctx: QueryCtx, member: Doc<"members">): Promise<Infer<typeof signInSetupView> | undefined> {
  const setup = member.signInSetup;
  if (!setup) return undefined;
  if (setup.status === "done") return { status: "done" };
  if (setup.status === "failed") return { status: "failed", reason: setup.reason };
  // It runs only while the job that ends it waits: a restore brings the row
  // back without its jobs.
  const id = ctx.db.system.normalizeId("_scheduled_functions", setup.giveUpJobId);
  const job = id ? await ctx.db.system.get(id) : null;
  return job?.state.kind === "pending" ? { status: "running" } : { status: "failed", reason: "unavailable" };
}

// Call after adding a Member, and after any change to their email address.
// Each call is a new try, and only the newest one's outcome is kept.
export async function startSignInSetup(ctx: MutationCtx, member: Doc<"members">): Promise<void> {
  const attempt = (member.signInSetup?.attempt ?? 0) + 1;
  const giveUpJobId = await ctx.scheduler.runAfter(GIVE_UP_AFTER_MS, internal.signInSetup.giveUp, { memberId: member._id, attempt });
  await ctx.db.patch("members", member._id, { signInSetup: { status: "running", attempt, giveUpJobId } });
  await ctx.scheduler.runAfter(0, internal.signInSetup.run, { memberId: member._id, attempt });
}

// A Parent sets up the sign-in of a Member who has not signed in: again after
// it failed, or for the first time for one added before the app did this.
export const start = mutation({
  args: { memberId: v.id("members") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    await requireParent(ctx);
    const member = await ctx.db.get("members", memberId);
    if (!member) throw new ConvexError("That Member is no longer in the Family");
    if (member.workosUserId !== undefined) throw new ConvexError(`${member.name} has signed in already`);
    // Tapped twice, or by both Parents: the try under way is enough.
    if ((await describeSignInSetup(ctx, member))?.status === "running") return null;
    await startSignInSetup(ctx, member);
    return null;
  },
});

// The address a try is for, or null when the Member was removed or a newer
// try replaced it.
export const addressFor = internalQuery({
  args: { memberId: v.id("members"), attempt: v.number() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { memberId, attempt }) => {
    const member = await ctx.db.get("members", memberId);
    return member?.signInSetup?.attempt === attempt ? member.email : null;
  },
});

export const run = internalAction({
  args: { memberId: v.id("members"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { memberId, attempt }) => {
    const email: string | null = await ctx.runQuery(internal.signInSetup.addressFor, { memberId, attempt });
    if (email === null) return null;
    let reason: SignInSetupReason | undefined;
    try {
      await ensureWorkosUser(email);
    } catch (err) {
      if (!(err instanceof WorkosUserFailure)) throw err;
      // The id, not the address: logs are no place for an email.
      console.warn(`Setting up the sign-in of Member ${memberId} failed: ${err.message}`);
      reason = err.reason;
    }
    await ctx.runMutation(internal.signInSetup.finish, { memberId, attempt, reason });
    return null;
  },
});

// Keeps how a try went: done without a reason, failed with one.
export const finish = internalMutation({
  args: { memberId: v.id("members"), attempt: v.number(), reason: v.optional(signInSetupReasonValidator) },
  returns: v.null(),
  handler: async (ctx, { memberId, attempt, reason }) => {
    const member = await ctx.db.get("members", memberId);
    if (member?.signInSetup?.attempt !== attempt) return null;
    await ctx.db.patch("members", memberId, {
      signInSetup: reason === undefined ? { status: "done", attempt } : { status: "failed", attempt, reason },
    });
    return null;
  },
});

// Convex runs an action at most once, so one that died says nothing: this
// ends its try, and a Parent can start another.
export const giveUp = internalMutation({
  args: { memberId: v.id("members"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { memberId, attempt }) => {
    const setup = (await ctx.db.get("members", memberId))?.signInSetup;
    if (setup?.status !== "running" || setup.attempt !== attempt) return null;
    await ctx.db.patch("members", memberId, { signInSetup: { status: "failed", attempt, reason: "unavailable" } });
    return null;
  },
});
