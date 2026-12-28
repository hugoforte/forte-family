// Push notifications and Reminders (glossary) for Chores and Rewards. A
// mutation decides who hears of what; the Node action pushNode.send does the
// sending after the mutation commits, so a refused change notifies no one.
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { MAX_MEMBERS } from "../members";
import { levelFor } from "./access";
import { vapid, type PushMessage } from "./pushConfig";

// A Member's phone, tablet and a computer or two; the oldest goes first.
export const MAX_DEVICES = 10;
// A bound on the read: syncReminder leaves at most one per Chore.
export const MAX_REMINDERS_PER_CHORE = 10;

// Sends to every device of these Members, whatever their Access, at once or after a while.
export async function sendTo(ctx: MutationCtx, memberIds: Id<"members">[], message: PushMessage, afterMs = 0): Promise<void> {
  if (!vapid() || memberIds.length === 0) return;
  await ctx.scheduler.runAfter(afterMs, internal.pushNode.send, { memberIds: [...new Set(memberIds)], message });
}

// Tells these Members of something in Chores and Rewards: only those who
// may see that Area hear of it.
export async function notify(ctx: MutationCtx, memberIds: Id<"members">[], message: PushMessage): Promise<void> {
  if (!vapid()) return;
  const allowed: Id<"members">[] = [];
  for (const id of new Set(memberIds)) {
    const member = await ctx.db.get("members", id);
    if (member && (await levelFor(ctx, { kind: "member", member }, "choresAndRewards")) !== "off") allowed.push(id);
  }
  await sendTo(ctx, allowed, message);
}

export async function parentIds(ctx: MutationCtx): Promise<Id<"members">[]> {
  return (await ctx.db.query("members").take(MAX_MEMBERS)).filter((m) => m.role === "parent").map((m) => m._id);
}

// Who a Chore's Reminder goes to: its Child, or every Child when it is open
// to any Child.
export async function choreRecipients(ctx: MutationCtx, chore: Doc<"chores">): Promise<Id<"members">[]> {
  if (chore.assigneeId) return [chore.assigneeId];
  return (await ctx.db.query("members").take(MAX_MEMBERS)).filter((m) => m.role === "child").map((m) => m._id);
}

// A Reminder's job while it is still waiting to run. After a restore the row
// is back but its job is not, so the row alone proves nothing.
export async function waitingJob(ctx: MutationCtx, reminder: { jobId?: string }): Promise<Id<"_scheduled_functions"> | null> {
  const id = ctx.db.system.normalizeId("_scheduled_functions", reminder.jobId ?? "");
  const job = id ? await ctx.db.system.get(id) : null;
  return job && job.state.kind === "pending" ? job._id : null;
}

// Keeps a Chore's Reminder at its due time while it is open and due later,
// and cancels it otherwise. Call after any change to a Chore's due time or
// status, its deletion included.
export async function syncReminder(ctx: MutationCtx, choreId: Id<"chores">): Promise<void> {
  const chore = await ctx.db.get("chores", choreId);
  const at = chore && chore.status === "open" && chore.dueAt !== undefined && chore.dueAt > Date.now() ? chore.dueAt : undefined;
  const existing = await ctx.db
    .query("reminders")
    .withIndex("by_chore", (q) => q.eq("choreId", choreId))
    .take(MAX_REMINDERS_PER_CHORE);
  let kept = false;
  for (const reminder of existing) {
    const job = await waitingJob(ctx, reminder);
    if (!kept && job && reminder.at === at) {
      kept = true;
      continue;
    }
    if (job) await ctx.scheduler.cancel(job);
    await ctx.db.delete("reminders", reminder._id);
  }
  if (at !== undefined && !kept) {
    const jobId = await ctx.scheduler.runAt(at, internal.push.remind, { choreId, at });
    await ctx.db.insert("reminders", { kind: "choreDue", choreId, at, jobId });
  }
}

// Whether any device of a Member has notifications on.
export async function hasDevice(ctx: QueryCtx, memberId: Id<"members">): Promise<boolean> {
  const first = await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .first();
  return first !== null;
}

// A removed Member's devices go with them.
export async function forgetDevicesOf(ctx: MutationCtx, memberId: Id<"members">): Promise<void> {
  const rows = await ctx.db
    .query("pushSubscriptions")
    .withIndex("by_member", (q) => q.eq("memberId", memberId))
    .take(MAX_DEVICES);
  for (const row of rows) await ctx.db.delete("pushSubscriptions", row._id);
}
