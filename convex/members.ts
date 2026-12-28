import { ConvexError, v, type Infer } from "convex/values";
import { action, internalMutation, mutation, query, env } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { getCurrentMember, requireMember, requireParent } from "./lib/access";
import { recordActivity } from "./lib/activity";
import { forgetUseOf } from "./lib/agentUse";
import { normalizeEmail, requireName, requireValidEmail } from "./lib/email";
import { AREAS } from "./lib/accessRules";
import { markDecided, MAX_WAITING_IN_ALL } from "./lib/proposals";
import { themeIdValidator } from "./lib/themes";
import { dropAiWorkOf } from "./aiWork";
import { dropConnectionsOf } from "./connections";
import { dropCalendarsOf } from "./lib/calendarCopy";
import { releaseChoresOf } from "./lib/chores";
import { dropSharesOfMember } from "./lib/healthAccess";
import { releaseMealsOf } from "./lib/meals";
import { releaseMeetingsOf } from "./lib/familyMeeting";
import { forgetMeetingReminderOf } from "./lib/meetingReminders";
import { releaseAgendaOf } from "./lib/meetings";
import { releaseNotesOf } from "./lib/notes";
import { forgetDevicesOf } from "./lib/notify";
import { dropEnrollmentOf } from "./lib/programs";
import { releaseAllOf } from "./lib/projects";
import { forgetSomeTemplateKeys, releaseTemplatesOf } from "./lib/projectTemplates";
import { releaseRecipesOf } from "./lib/recipes";
import { closePurchasesOf } from "./lib/rewards";
import { releaseItemsOf } from "./lib/shopping";
import { forgetImportsOf, forgetSomeImportKeys } from "./lib/taskImports";
import { forgetRemindersOf } from "./lib/taskReminders";
import { forgetSomeTasks } from "./lib/tasks";
import { describeSignInSetup, signInSetupView, startSignInSetup } from "./signInSetup";
import schema, { roleValidator } from "./schema";

// A Family's Member list is small; this caps every read of it.
export const MAX_MEMBERS = 50;

const memberEntry = v.object({
  _id: v.id("members"),
  name: v.string(),
  role: roleValidator,
  // Only a Parent sees these. signedInBefore with signedIn false means the
  // sign-in was reset and the Member has not signed in again.
  email: v.optional(v.string()),
  signedIn: v.optional(v.boolean()),
  signedInBefore: v.optional(v.boolean()),
  signInSetup: v.optional(signInSetupView),
});

// Parents first, then by name.
export async function allMembers(ctx: QueryCtx): Promise<Doc<"members">[]> {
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

// The signed-in Member's own theme; null takes the choice back, for the
// Family's.
export const setTheme = mutation({
  args: { theme: v.union(themeIdValidator, v.null()) },
  returns: v.null(),
  handler: async (ctx, { theme }) => {
    const member = await requireMember(ctx);
    await ctx.db.patch("members", member._id, { theme: theme ?? undefined });
    return null;
  },
});

// Every Member sees who is in the Family; a Parent also sees email addresses,
// who has signed in and whose sign-in is set up.
export const list = query({
  args: {},
  returns: v.array(memberEntry),
  handler: async (ctx) => {
    const viewer = await requireMember(ctx);
    const isParent = viewer.role === "parent";
    return await Promise.all(
      (await allMembers(ctx)).map(async (m) => ({
        _id: m._id,
        name: m.name,
        role: m.role,
        ...(isParent
          ? {
              email: m.email,
              signedIn: m.workosUserId !== undefined,
              signedInBefore: m.firstSignedInAt !== undefined,
              signInSetup: await describeSignInSetup(ctx, m),
            }
          : {}),
      })),
    );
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

// A Parent adds a Member by email address, and their sign-in is set up right
// after. The person signs in with that address to become the Member.
export const add = mutation({
  args: { name: v.string(), email: v.string(), role: roleValidator },
  returns: v.id("members"),
  handler: async (ctx, args) => {
    const parent = await requireParent(ctx);
    const member = await insertMember(ctx, args);
    await recordActivity(ctx, "member.added", parent._id, member);
    await startSignInSetup(ctx, member);
    return member._id;
  },
});

// The person's WorkOS user stays, and gets them nowhere: every function and the
// MCP endpoint look for the Member of a sign-in, and find none. Their Health
// records stay in the database, and lib/healthAccess.ts opens them for nobody.
// What they shared, and what was shared with them, is shared no more, and their
// own calendars go from the app.
export const remove = mutation({
  args: { memberId: v.id("members") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    const parent = await requireParent(ctx);
    const member = await ctx.db.get("members", memberId);
    if (!member) throw new ConvexError("That Member is no longer in the Family");
    // So the Family always keeps a Parent: only a Parent removes, never themselves.
    if (member._id === parent._id) throw new ConvexError("A Parent cannot remove themselves");
    for (const subjectKind of ["member", "agent"] as const) {
      const rows = await ctx.db
        .query("access")
        .withIndex("by_subject", (q) => q.eq("subjectKind", subjectKind).eq("memberId", memberId))
        .take(AREAS.length);
      for (const row of rows) await ctx.db.delete("access", row._id);
      // A waiting Proposal of someone who left can no longer be applied: the
      // Parent who removes them declines it.
      const waiting = await ctx.db
        .query("proposals")
        .withIndex("by_proposer_status", (q) =>
          q.eq("proposerKind", subjectKind).eq("proposerId", memberId).eq("status", "pending"),
        )
        .take(MAX_WAITING_IN_ALL);
      for (const proposal of waiting) await markDecided(ctx, proposal, false, parent);
    }
    const areas = await ctx.db
      .query("agentAreas")
      .withIndex("by_member_area", (q) => q.eq("memberId", memberId))
      .take(AREAS.length);
    for (const row of areas) await ctx.db.delete("agentAreas", row._id);
    await forgetUseOf(ctx, memberId);
    await dropAiWorkOf(ctx, member);
    await releaseChoresOf(ctx, member._id);
    await dropEnrollmentOf(ctx, member._id);
    await dropConnectionsOf(ctx, member._id);
    await closePurchasesOf(ctx, member, parent);
    await forgetDevicesOf(ctx, member._id);
    await forgetRemindersOf(ctx, member._id);
    await forgetMeetingReminderOf(ctx, member._id);
    await forgetImportsOf(ctx, member._id);
    await dropSharesOfMember(ctx, member._id);
    await dropCalendarsOf(ctx, member._id);
    await releaseItemsOf(ctx, member._id);
    await releaseRecipesOf(ctx, member._id);
    await releaseMealsOf(ctx, member._id);
    await releaseAgendaOf(ctx, member._id);
    await releaseMeetingsOf(ctx, member._id);
    await releaseNotesOf(ctx, member, parent._id);
    await releaseTemplatesOf(ctx, member, parent);
    await releaseAllOf(ctx, member, parent);
    await forgetSomeKeys(ctx, memberId);
    await ctx.db.delete("members", memberId);
    await recordActivity(ctx, "member.removed", parent._id, member);
    return null;
  },
});

// The rest of what a Member who was removed leaves in Tasks, Projects and Notes. The
// Parent who removed them can be gone by now, and then it goes to another one.
export const releaseRest = internalMutation({
  args: { memberId: v.id("members"), role: roleValidator, parentId: v.id("members") },
  returns: v.null(),
  handler: async (ctx, { memberId, role, parentId }) => {
    if (await ctx.db.get("members", memberId)) return null;
    // Parents come first, and the Family always keeps one.
    const parent = (await ctx.db.get("members", parentId)) ?? (await allMembers(ctx))[0];
    await releaseAllOf(ctx, { _id: memberId, role }, parent);
    await releaseNotesOf(ctx, { _id: memberId, role }, parent._id);
    return null;
  },
});

// The rest of the Private Tasks of a Member who was removed.
export const forgetTasks = internalMutation({
  args: { memberId: v.id("members") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    if (!(await ctx.db.get("members", memberId))) await forgetSomeTasks(ctx, memberId);
    return null;
  },
});

// The keys of what a Member who leaves ever brought in, saved or started, some at a
// time: they are kept without a limit while the Member is here, and must not stop the
// Parent who removes them.
async function forgetSomeKeys(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const isMore = [await forgetSomeImportKeys(ctx, memberId), await forgetSomeTemplateKeys(ctx, memberId)];
  if (isMore.includes(true)) await ctx.scheduler.runAfter(0, internal.members.forgetKeys, { memberId });
}

export const forgetKeys = internalMutation({
  args: { memberId: v.id("members") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    if (!(await ctx.db.get("members", memberId))) await forgetSomeKeys(ctx, memberId);
    return null;
  },
});

// What linking a sign-in to its Member came to. Only "linked" grants
// anything. "linkedToAnotherSignIn" tells the person signed in that their own
// verified address is a Member's, so a Parent can reset that sign-in.
const linkResult = v.union(
  v.object({ status: v.literal("linked"), memberId: v.id("members") }),
  v.object({ status: v.literal("notMember") }),
  v.object({ status: v.literal("linkedToAnotherSignIn") }),
);
type LinkResult = Infer<typeof linkResult>;

// Links this sign-in to the Member a Parent added under the same verified
// email address. The app calls it once after sign-in. WorkOS access tokens
// carry no email address, so it is read from the WorkOS user record.
export const linkCurrentMember = action({
  args: {},
  returns: linkResult,
  handler: async (ctx): Promise<LinkResult> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not signed in");
    const res = await fetch(`https://api.workos.com/user_management/users/${encodeURIComponent(identity.subject)}`, {
      headers: { Authorization: `Bearer ${env.WORKOS_API_KEY}` },
    });
    if (!res.ok) {
      throw new Error(`Reading the WorkOS user ${identity.subject} failed: ${res.status} ${await res.text()}`);
    }
    const user = (await res.json()) as { email?: string; email_verified?: boolean };
    if (!user.email || user.email_verified !== true) return { status: "notMember" };
    return await ctx.runMutation(internal.members.linkSignIn, {
      workosUserId: identity.subject,
      email: user.email,
    });
  },
});

export const linkSignIn = internalMutation({
  args: { workosUserId: v.string(), email: v.string() },
  returns: linkResult,
  handler: async (ctx, { workosUserId, email }): Promise<LinkResult> => {
    const linked = await ctx.db
      .query("members")
      .withIndex("by_workos_user", (q) => q.eq("workosUserId", workosUserId))
      .unique();
    if (linked) return { status: "linked", memberId: linked._id };

    const member = await findByEmail(ctx, email);
    if (!member) return { status: "notMember" };
    if (member.workosUserId !== undefined) {
      // Linked to another sign-in already. Refused rather than re-linked;
      // when the account really was recreated, a Parent resets the sign-in
      // (resetSignIn). The id, not the address: logs are no place for an email.
      console.warn(`Refusing to link Member ${member._id}: already linked to another sign-in.`);
      return { status: "linkedToAnotherSignIn" };
    }
    if (member.firstSignedInAt !== undefined) {
      // Linked again after a reset: not a first sign-in, but recorded, so a
      // Parent sees that a sign-in took the link.
      await ctx.db.patch("members", member._id, { workosUserId });
      await recordActivity(ctx, "member.signedInAgain", member._id, member);
      return { status: "linked", memberId: member._id };
    }
    await ctx.db.patch("members", member._id, { workosUserId, firstSignedInAt: Date.now() });
    await recordActivity(ctx, "member.signedIn", member._id, member);
    return { status: "linked", memberId: member._id };
  },
});

// Clears a Member's link to their sign-in, so the next sign-in with their
// email address links instead. It signs no one out: a session of the old
// sign-in that still works can take the link again. The first sign-in's time
// stays, so linking again records no second first sign-in. The sign-in is set
// up again too, in case its WorkOS user is gone.
async function clearSignIn(ctx: MutationCtx, member: Doc<"members">, actorId: Id<"members"> | undefined) {
  if (member.workosUserId === undefined) {
    throw new ConvexError(
      member.firstSignedInAt === undefined
        ? `${member.name} has not signed in yet`
        : `The sign-in of ${member.name} is already reset`,
    );
  }
  await ctx.db.patch("members", member._id, { workosUserId: undefined });
  await recordActivity(ctx, "member.signInReset", actorId, member);
  await startSignInSetup(ctx, member);
}

// A Parent resets the sign-in of a Member whose sign-in was recreated.
export const resetSignIn = mutation({
  args: { memberId: v.id("members") },
  returns: v.null(),
  handler: async (ctx, { memberId }) => {
    const parent = await requireParent(ctx);
    const member = await ctx.db.get("members", memberId);
    if (!member) throw new ConvexError("That Member is no longer in the Family");
    if (member._id === parent._id) throw new ConvexError("A Parent cannot reset their own sign-in");
    await clearSignIn(ctx, member, parent._id);
    return null;
  },
});

// CLI only, for when no Parent can sign in to reset it: a Parent's own
// sign-in, for example.
export const resetSignInByEmail = internalMutation({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, { email }) => {
    const member = await findByEmail(ctx, email);
    if (!member) throw new Error("No Member with that email address");
    await clearSignIn(ctx, member, undefined);
    return null;
  },
});
